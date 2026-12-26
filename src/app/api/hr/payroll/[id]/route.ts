import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { audit } from "@/lib/data/repo";
import { fmtMonth } from "@/lib/domain/dates";
import { canPayPayroll } from "@/lib/hr/access";
import { DEPARTMENT_LABEL, type Department } from "@/lib/hr/domain";
import { bankAccounts } from "@/lib/hr/private";
import { hrData } from "@/lib/hr/repo";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Xuất bảng lương: sheet Bảng lương (có dòng tổng) + sheet Chuyển khoản để nhập vào ngân hàng */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || !canPayPayroll(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const { id } = await params;
  const { payrolls, payslips, employees } = await hrData();
  const pr = payrolls.find((p) => p.id === id);
  if (!pr) return NextResponse.json({ error: "Không tìm thấy" }, { status: 404 });
  const rows = payslips.filter((s) => s.payrollId === pr.id).sort((a, b) => a.department.localeCompare(b.department) || a.fullName.localeCompare(b.fullName));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Bảng lương", { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  const M = "#,##0", D = "0.##";
  const cols: [string, string, number, string?][] = [
    ["Họ tên", "fullName", 26], ["Phòng ban", "dept", 14], ["Chức danh", "title", 20], ["Lương cơ bản", "baseSalary", 14, M], ["Công định mức", "normDays", 10, D], ["Công thực tế", "actualDays", 10, D],
    ["Công thử việc", "probationDays", 10, D], ["Mức thử việc %", "probationRate", 10, D], ["Nghỉ trừ lương", "unpaidDays", 10, D], ["Ngày lễ", "holidayDays", 10, D], ["Thứ 7 đi làm", "saturdayDays", 10, D], ["Phép năm dùng", "annualLeaveUsed", 10, D], ["Việc riêng có lương", "personalLeaveDays", 10, D], ["Phép còn", "annualLeaveBalance", 10, D],
    ["Lương thực tế", "actualPay", 14, M], ["Phụ cấp", "allowance", 13, M], ["Trong đó miễn thuế", "allowanceNontax", 13, M], ["Thưởng KPI", "kpiBonus", 13, M], ["Hoa hồng", "commission", 13, M], ["Làm ngày lễ", "holidayPay", 13, M], ["Bù trừ công", "leaveAdjust", 13, M],
    ["Phép chưa nghỉ", "leavePayout", 13, M], ["Review MXH", "socialReview", 13, M], ["Thưởng cuối năm", "yearEndBonus", 14, M], ["Khác chịu thuế", "otherTaxable", 13, M], ["Khác không chịu thuế", "otherNontaxable", 13, M],
    ["Gross", "gross", 14, M], ["Lương đóng BH", "insuranceBase", 14, M], ["Bảo hiểm", "insurance", 13, M], ["Thuế TNCN", "pit", 13, M], ["Người phụ thuộc", "dependents", 10, D], ["Tổng khấu trừ", "totalDeductions", 13, M], ["Thực lĩnh", "net", 14, M],
    ["BH công ty đóng", "employerInsurance", 14, M], ["Ghi chú", "note", 30],
  ];
  ws.columns = cols.map(([header, key, width, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
  for (const s of rows) ws.addRow({ ...s, dept: DEPARTMENT_LABEL[s.department as Department] ?? s.department });
  const skip = new Set(["baseSalary", "normDays", "probationRate", "insuranceBase", "dependents", "annualLeaveBalance"]);
  const total = ws.addRow({ fullName: "Tổng", ...Object.fromEntries(cols.filter((c) => c[3] && !skip.has(c[1])).map(([, k]) => [k, rows.reduce((t, s) => t + Number(s[k as keyof typeof s] ?? 0), 0)])) });
  for (const r of [ws.getRow(1), total]) r.font = { bold: true };

  const bank = wb.addWorksheet("Chuyển khoản", { views: [{ state: "frozen", ySplit: 1 }] });
  bank.columns = [
    { header: "Họ tên", key: "name", width: 26 }, { header: "Ngân hàng", key: "bank", width: 22 }, { header: "Số tài khoản", key: "account", width: 22, style: { numFmt: "@" } },
    { header: "Chủ tài khoản", key: "holder", width: 26 }, { header: "Số tiền", key: "amount", width: 16, style: { numFmt: M } }, { header: "Nội dung", key: "text", width: 22 },
  ];
  const emp = new Map(employees.map((e) => [e.id, e]));
  const pay = rows.filter((s) => s.net > 0), accounts = await bankAccounts(pay.map((s) => s.employeeId));
  for (const s of pay) {
    const e = emp.get(s.employeeId);
    // Số tài khoản để dạng chữ: Excel không cắt số 0 đầu, không đổi sang 1,2E+12
    bank.addRow({ name: s.fullName, bank: e?.bankName ?? "", account: accounts.get(s.employeeId) ?? "", holder: e?.bankHolder ?? s.fullName, amount: s.net, text: `Luong ${fmtMonth(pr.month).replace("/", "-")}` });
  }
  bank.addRow({ name: "Tổng", amount: pay.reduce((t, s) => t + s.net, 0) });
  for (const r of [bank.getRow(1), bank.lastRow!]) r.font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  await audit(user.id, "export", undefined, "payroll", { month: pr.month, rows: rows.length });
  return new NextResponse(new Blob([new Uint8Array(buf as ArrayBuffer)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="luong-${pr.month}${pr.status === "DRAFT" ? "-nhap" : ""}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
