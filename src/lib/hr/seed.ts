import { addDays } from "@/lib/domain/dates";
import "server-only";
import { encryptSecret, encryptionAvailable } from "../crypto";
import { patchSettings } from "../data/settings-store";
import type { Query, Sql } from "../data/sql";
import { todayISO } from "../domain/dates";
import { lastDayOf, leaveDays, normDays, saturdayPlan, shiftDay, shiftMonth } from "./calendar";
import type { ContractKind } from "./contract";
import { freezeContract, loadTemplates, nextNumber, viewContract } from "./contract-data";
import type { LeaveType } from "./domain";
import { buildPayroll, payrollSales, refreshDraft, writePayroll } from "./payroll-data";
import { hrInsert, loadCalendar, loadEmployees } from "./repo";
import { fillSaturdays, recountLeaves, saveSaturdayRow } from "./schedule-data";

const bank = (no: string) => (encryptionAvailable() ? { bankAccountEnc: encryptSecret(no) } : { bankAccount: no });
const idCard = (no: string) => (encryptionAvailable() ? { idNumberEnc: encryptSecret(no) } : {});

/** Hợp đồng mẫu: không thời hạn nhưng lương đã đổi (cần phụ lục), ký 2 lần xác định thời hạn sắp hết hạn, có phụ lục hoa hồng, nháp có chỗ sửa riêng, thử việc còn thiếu thông tin */
async function seedContracts(q: Query, p: { staff: string[]; trial: string; ending: string; today: string; year: number }) {
  await patchSettings(q, () => ({ contract: { legalName: "CÔNG TY TNHH MẪU", companyTaxCode: "0000000000", legalAddress: "Số 1 đường Mẫu, Hà Nội", legalPhone: "024 0000 0000", rep: "Nguyễn Văn Mẫu", repTitle: "Giám đốc", signPlace: "Hà Nội", workFrom: "08:30", workTo: "17:30", lunchFrom: "12:00", lunchTo: "13:00", leaveNotice: 3 } }));
  const templates = await loadTemplates(q);
  const make = async (employeeId: string, kind: ContractKind, docDate: string, o: Record<string, unknown> = {}, sign = true) => {
    const id = await hrInsert(q, "hr_contract", { employeeId, kind, docDate, templateId: templates.find((t) => t.kind === kind)!.id, number: await nextNumber(q, kind, docDate.slice(0, 4)), ...o });
    if (sign) await freezeContract(q, (await viewContract(q, id))!, docDate);
    return id;
  };
  const [first, second, third, fourth] = p.staff, ends = shiftDay(p.today, 20);
  await q("UPDATE app.hr_employee SET manager_id = $1 WHERE id = ANY($2::uuid[])", [first, p.staff.slice(1)]);
  await make(first, "LABOR", `${p.year - 1}-02-01`, { startDate: `${p.year - 1}-02-01`, termMonths: 0 });
  const from = shiftDay(ends, -364), before = shiftDay(from, -365);
  await make(second, "LABOR", before, { startDate: before, endDate: shiftDay(from, -1) });
  await make(second, "LABOR", from, { startDate: from, endDate: ends });
  const main = await make(third, "LABOR", `${p.year}-01-02`, { startDate: `${p.year}-01-02`, termMonths: 24 });
  await make(third, "COMMISSION", `${p.year}-01-02`, { parentId: main });
  const labor = templates.find((t) => t.kind === "LABOR")!, term = labor.sections.find((s) => s.body.includes("{{term}}"))!;
  await make(fourth, "LABOR", p.today, { startDate: p.today, termMonths: 12, vars: JSON.stringify({ title: "Trưởng nhóm" }), edits: JSON.stringify({ [term.id]: { title: term.title, body: `${term.body} Hai bên đánh giá lại sau 6 tháng.`, base: { title: term.title, body: term.body } } }) }, false);
  await make(p.ending, "PROBATION", (await loadEmployees(q)).find((e) => e.id === p.ending)!.startDate!);
  await make(p.trial, "PROBATION", p.today, {}, false);
}

/**
 * Dữ liệu HR GIẢ cho demo / chạy local: hồ sơ từ tài khoản sẵn có + vài hồ sơ không có tài khoản cho ca khó
 * (vào làm giữa tháng, hết thử việc giữa tháng, nghỉ việc giữa tháng, nghỉ không lương dài), lương hư cấu.
 * Bảng lương tháng trước (đã trả) và tháng này (nháp) tính bằng đúng hàm của app.
 */
export async function seedHr(s: Sql) {
  const n = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.hr_employee");
  if (n[0].n > 0) return;
  const users = await s.query<{ id: string; name: string; email: string; role: string }>("SELECT id, name, email, role FROM app.app_user WHERE active ORDER BY created_at");
  const dept: Record<string, string> = { SALES: "SALES", SALES_MANAGER: "SALES", MARKETING: "MARKETING", OPERATOR: "OPERATIONS", OPS_MANAGER: "OPERATIONS", ACCOUNTANT: "ACCOUNTING", MANAGER: "MANAGEMENT", ADMIN: "MANAGEMENT" };
  const title: Record<string, string> = { SALES: "Nhân viên Sales", SALES_MANAGER: "Sales Manager", OPERATOR: "Điều hành tour", OPS_MANAGER: "Ops Manager", MARKETING: "Marketing", ACCOUNTANT: "Kế toán" };
  const today = todayISO(), cur = today.slice(0, 7), year = Number(cur.slice(0, 4));
  const prev = new Date(Date.UTC(year, Number(cur.slice(5)) - 2, 1)).toISOString().slice(0, 7);
  const soon = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  // Hoa hồng đọc từ booking mẫu; lấy trước khi mở transaction
  const sales = await payrollSales(today);

  await s.tx(async (q) => {
    // Tính phép từ đầu năm trước để có phép năm cũ, phép hết hạn
    await q("UPDATE app.setting SET value = value || jsonb_build_object('hr', jsonb_build_object('leaveStart', $1::text)) WHERE id = 1", [`${year - 1}-01`]);
    const cal = await loadCalendar(q);
    const employee = async (e: Record<string, unknown>, pay: Record<string, unknown>, from = `${year - 1}-01`) => {
      const id = await hrInsert(q, "hr_employee", { dependents: 0, ...e });
      await hrInsert(q, "hr_salary", { employeeId: id, fromMonth: from, ...pay });
      return id;
    };
    const leave = async (employeeId: string, type: LeaveType, startDate: string, endDate: string, status: string, reason: string, o: { startHalf?: boolean; endHalf?: boolean; handover?: string } = {}) => {
      const range = { startDate, endDate, startHalf: !!o.startHalf, endHalf: !!o.endHalf }, days = leaveDays(cal, { id: employeeId }, range);
      if (days > 0) await hrInsert(q, "hr_leave", { employeeId, type, ...range, days, reason, handover: o.handover, status });
    };

    const staff: string[] = [];
    let i = 0;
    for (const u of users) {
      if (u.email.endsWith("@example.com")) continue; // đối tác, không phải nhân viên
      i++;
      const name = u.name.replace(/\s*\(.*?\)\s*/g, " ").trim();
      const base = 9_000_000 + (i % 5) * 1_500_000;
      const id = await employee(
        {
          userId: u.id, fullName: name, email: u.email, department: dept[u.role] ?? "OTHER", title: title[u.role] ?? "Quản lý",
          startDate: `${year - 1 - (i % 3 === 0 ? 5 : 0)}-${String((i % 8) + 1).padStart(2, "0")}-01`, dependents: i % 3 === 1 ? 1 : 0, kpiEligible: u.role === "SALES" || u.role === "SALES_MANAGER",
          // Một người thiếu tài khoản ngân hàng để thấy cảnh báo khi chốt lương
          ...(i === 4 ? {} : { bankName: "Ngân hàng mẫu", ...bank(`000${1_000_000 + i}`), bankHolder: name }),
          // Hồ sơ cá nhân: vài người đủ để lập hợp đồng, còn lại thiếu
          ...(i <= 4 ? { birthDate: `199${i}-0${i}-15`, gender: i % 2 ? "F" : "M", phone: `09000000${10 + i}`, address: `Số ${i} đường Mẫu, Hà Nội`, taxCode: `800000000${i}`, idIssuedOn: `2022-0${i}-10`, ...idCard(`00000000000${i}`) } : {}),
        },
        { baseSalary: base, insuranceBase: 5_700_000, allowance: 1_200_000, allowanceNontax: 730_000, allowanceNote: "tiền ăn giữa ca, điện thoại", note: "Lúc vào làm" },
      );
      if (i <= 4) staff.push(id);
      if (i === 1) await hrInsert(q, "hr_salary", { employeeId: id, fromMonth: cur, baseSalary: 28_000_000, insuranceBase: 8_000_000, allowance: 1_500_000, allowanceNontax: 1_200_000, note: "Điều chỉnh hằng năm" });
      // Đơn nghỉ: chờ duyệt (tuần tới), bị từ chối, đã huỷ, đã duyệt
      if (i === 2) await leave(id, "ANNUAL", soon(9), soon(11), "PENDING", "Nghỉ phép năm", { handover: "Đồng nghiệp cùng team trực thay" });
      if (i === 5) await leave(id, "ANNUAL", soon(12), soon(13), "PENDING", "Đưa con đi khám", { endHalf: true, handover: "Đồng nghiệp cùng team trực thay" });
      if (i === 4) await leave(id, "ANNUAL", soon(-20), soon(-20), "REJECTED", "Việc riêng", { startHalf: true });
      if (i === 6) await leave(id, "UNPAID", soon(3), soon(3), "CANCELLED", "Đổi lịch");
      if (i === 3) await leave(id, "WEDDING", `${prev}-08`, `${prev}-10`, "APPROVED", "Cưới");
      if (i % 2 === 1) await leave(id, i % 4 === 1 ? "ANNUAL" : "UNPAID", `${prev}-${10 + i}`, `${prev}-${10 + i}`, "APPROVED", "Việc gia đình", { handover: "Bàn giao khách cho đồng nghiệp" });
    }
    const pay = { baseSalary: 9_000_000, insuranceBase: 5_700_000, allowance: 730_000, allowanceNontax: 730_000 };
    const trial = await employee({ fullName: "Nhân viên mẫu A", department: "OPERATIONS", title: "Điều hành tour", startDate: `${cur}-15`, probationEnd: addDays(`${cur}-15`, 59), taxMethod: "FLAT10" }, { ...pay, insuranceBase: null }, cur);
    const ending = await employee({ fullName: "Nhân viên mẫu B", department: "SALES", title: "Nhân viên Sales", startDate: `${prev}-01`, probationEnd: `${cur}-10` }, { ...pay, insuranceBase: null }, prev);
    await employee({ fullName: "Nhân viên mẫu C", department: "MARKETING", title: "Marketing", startDate: `${year - 2}-05-01`, endDate: `${cur}-20` }, pay);
    const longLeave = await employee({ fullName: "Nhân viên mẫu D", department: "OPERATIONS", title: "Điều hành tour", startDate: `${year - 6}-05-01` }, pay);
    await leave(longLeave, "UNPAID", `${prev}-03`, `${prev}-22`, "APPROVED", "Chăm người thân ốm");

    // Thứ 7 đi làm: tháng trước, tháng này xếp đủ; tháng tới vài người đã đăng ký, còn lại chờ
    await fillSaturdays(q, prev, today);
    await fillSaturdays(q, cur, today);
    const next = shiftMonth(cur, 1);
    for (const [k, e] of (await loadEmployees(q)).filter((x) => x.userId).entries()) {
      const p = saturdayPlan(cal, e, next);
      if (k % 3 === 0 && p.need) await saveSaturdayRow(q, e.id, next, Array.from({ length: p.need }, (_, j) => p.dates[(j + k) % p.dates.length]).sort(), "SELF", e.userId);
    }
    await recountLeaves(q, `${prev}-01`, lastDayOf(next));
    // Tháng trước có ngày lễ thì một người đi làm ngày lễ (trả thêm %)
    const fest = [...cal.holidays].filter((d) => d.startsWith(prev)).sort()[0];
    if (fest) await hrInsert(q, "hr_holiday_work", { employeeId: longLeave, date: fest, days: 1, note: "Trực điều hành" });

    await seedContracts(q, { staff, trial, ending, today, year });

    // Tháng trước đã trả (có lịch sử), tháng này còn nháp để thử sửa / tính lại / chốt
    const work = await loadCalendar(q);
    for (const [month, status] of [[prev, "PAID"], [cur, "DRAFT"]] as const) {
      const closed = status === "PAID" ? { finalizedAt: `${cur}-01T03:00:00Z`, paidAt: `${cur}-01T09:00:00Z` } : {};
      const id = await hrInsert(q, "hr_payroll", { month, normDays: normDays(work, month), status, ...closed });
      if (status === "PAID") { await writePayroll(q, id, await buildPayroll(q, month, sales)); continue; }
      // Kỳ rà soát: lập nháp lúc hoa hồng một tour còn thấp hơn, tính lại thấy số đổi; một tour đã điều chỉnh có lý do
      const done = sales.commissions.filter((c) => c.state === "FINAL" && c.month === month && c.main.amount > 0);
      const before = { ...sales, commissions: sales.commissions.map((c) => (c === done[0] ? { ...c, main: { ...c.main, amount: c.main.amount - 150_000 } } : c)) };
      await writePayroll(q, id, await buildPayroll(q, month, before));
      const [l] = await q<{ employee_id: string; booking_id: string; amount: number }>(
        "SELECT l.employee_id, l.booking_id, l.amount FROM app.hr_payslip_line l JOIN app.hr_payslip s ON s.id = l.payslip_id WHERE s.payroll_id = $1 AND l.kind = 'COMMISSION' AND l.amount > 0 ORDER BY l.booking_id = $2, l.booking_id LIMIT 1", [id, done[0]?.bookingId ?? null]);
      if (l) await hrInsert(q, "hr_commission_adjust", { payrollId: id, employeeId: l.employee_id, bookingId: l.booking_id, kind: "COMMISSION", amount: Math.round((Number(l.amount) * 0.8) / 1000) * 1000, reason: "Đồng nghiệp hỗ trợ chăm khách trong tour" });
      await refreshDraft(q, { id, month }, sales, today);
    }
  });
}
