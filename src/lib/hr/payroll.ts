/**
 * Tính bảng lương (hàm thuần): dựng phiếu từ hồ sơ + đơn nghỉ + hoa hồng + KPI, ghép với ô sửa tay, tính thuế và bảo hiểm.
 * Mỗi khoản hoa hồng / KPI / ngày nghỉ ghi thành dòng thành phần (`hr_payslip_line`): đã tính ở kỳ khác thì chỉ lấy phần chênh,
 * nên không trả hai lần và số đổi sau khi trả tự bù trừ ở kỳ sau.
 */
import { employedDays, lastDayOf, leaveDaysBetween, monthRange, normDays, ruleAt, type HolidayWork, type WorkCalendar } from "./calendar";
import { UNPAID_TYPES, inProbation, type Employee, type ISODate, type Leave, type LeaveAdjustment, type SalaryLevel } from "./domain";
import { bookOf, leaveLeft } from "./leave";
import { incomeTax, insuranceOf, type Statutory, type TaxMethod } from "./statutory";

export interface Payroll {
  id: string;
  /** YYYY-MM */
  month: string;
  normDays: number;
  status: "DRAFT" | "FINAL" | "PAID";
  note?: string;
  finalizedAt?: string;
  paidAt?: string;
}

/** Số app tự tính; ô trên phiếu khác số này là đã sửa tay */
export interface PayslipAuto {
  unpaidDays: number;
  probationDays: number;
  /** Phụ cấp cố định đủ tháng trong hồ sơ, trước khi nhân công thực tế */
  fixedAllowance: number;
  fixedNontax: number;
  allowance: number;
  kpiBonus: number;
  commission: number;
  holidayPay: number;
  leaveAdjust: number;
  leavePayout: number;
  insurance: number;
  pit: number;
}
export const AUTO_KEYS = ["unpaidDays", "allowance", "kpiBonus", "commission", "holidayPay", "leaveAdjust", "leavePayout", "insurance", "pit"] as const;
export type AutoKey = (typeof AUTO_KEYS)[number];
/** Khoản chỉ nhập tay */
export const MANUAL_KEYS = ["socialReview", "yearEndBonus", "otherTaxable", "otherNontaxable"] as const;
export type ManualKey = (typeof MANUAL_KEYS)[number];

export interface Payslip {
  id: string;
  payrollId: string;
  employeeId: string;
  fullName: string;
  department: string;
  title?: string;
  grade?: string;
  baseSalary: number;
  normDays: number;
  /** Công chưa vào làm / đã nghỉ việc trong tháng */
  notEmployedDays: number;
  unpaidDays: number;
  actualDays: number;
  /** Phần công thực tế hưởng theo mức thử việc `probationRate` % */
  probationDays: number;
  probationRate: number;
  annualLeaveUsed: number;
  annualLeaveBalance: number;
  actualPay: number;
  allowance: number;
  /** Phần phụ cấp không chịu thuế */
  allowanceNontax: number;
  kpiBonus: number;
  commission: number;
  /** Làm ngày lễ: phần trả thêm ngoài lương ngày lễ */
  holidayPay: number;
  leaveAdjust: number;
  leavePayout: number;
  socialReview: number;
  yearEndBonus: number;
  otherTaxable: number;
  otherNontaxable: number;
  gross: number;
  insuranceBase?: number;
  insurance: number;
  /** BH + kinh phí công đoàn công ty đóng (chi phí công ty, không trừ lương) */
  employerInsurance: number;
  taxMethod: TaxMethod;
  dependents: number;
  pit: number;
  totalDeductions: number;
  net: number;
  note?: string;
  auto: Partial<PayslipAuto>;
}

export interface PayslipLine {
  payslipId: string;
  employeeId: string;
  kind: "COMMISSION" | "COMMISSION_SUPPORT" | "KPI" | "LEAVE" | "HOLIDAY";
  bookingId?: string;
  leaveId?: string;
  month?: string;
  days: number;
  amount: number;
}
export type NewLine = Omit<PayslipLine, "payslipId" | "employeeId">;

/** Phần của phiếu lấy từ hồ sơ và số tự tính (chưa ghép ô sửa tay) */
export type PayslipBase = Pick<Payslip, "fullName" | "department" | "title" | "grade" | "baseSalary" | "normDays" | "notEmployedDays" | "probationRate" | "annualLeaveUsed" | "annualLeaveBalance" | "insuranceBase" | "taxMethod" | "dependents"> & {
  auto: Omit<PayslipAuto, "allowance" | "insurance" | "pit">;
};
export type PayslipRow = Omit<Payslip, "id" | "payrollId" | "employeeId" | "auto"> & { auto: PayslipAuto };

/** Ô đã sửa tay (khác số tự tính) */
export const isEdited = (p: Pick<Payslip, AutoKey | "auto">, k: AutoKey) => p.auto[k] !== undefined && p[k] !== p.auto[k];
export const editsOf = (p: Pick<Payslip, AutoKey | "auto">): Partial<Record<AutoKey, number>> => Object.fromEntries(AUTO_KEYS.filter((k) => isEdited(p, k)).map((k) => [k, p[k]]));

/**
 * Lương thực tế = Lương cơ bản × công thực tế / công định mức (phần công thử việc × mức thử việc);
 * phụ cấp cố định theo cùng tỷ lệ công. `edits` = ô người lập lương sửa tay, thắng số tự tính.
 */
export function settlePayslip(b: PayslipBase, manual: Partial<Record<ManualKey, number>>, edits: Partial<Record<AutoKey, number>>, st: Statutory): PayslipRow {
  const n = (v?: number) => Math.round(v ?? 0);
  const unpaidDays = edits.unpaidDays ?? b.auto.unpaidDays;
  const actualDays = Math.max(0, b.normDays - b.notEmployedDays - unpaidDays);
  const probationDays = Math.min(b.auto.probationDays, actualDays);
  const share = (v: number, days: number) => (b.normDays > 0 ? (v * days) / b.normDays : 0);
  const actualPay = Math.round(share(b.baseSalary, actualDays - probationDays) + (share(b.baseSalary, probationDays) * b.probationRate) / 100);
  const autoAllowance = Math.round(share(b.auto.fixedAllowance, actualDays));
  const allowance = n(edits.allowance ?? autoAllowance);
  const allowanceNontax = Math.min(allowance, Math.round(share(b.auto.fixedNontax, actualDays)));
  const kpiBonus = n(edits.kpiBonus ?? b.auto.kpiBonus), commission = n(edits.commission ?? b.auto.commission);
  const holidayPay = n(edits.holidayPay ?? b.auto.holidayPay);
  const leaveAdjust = n(edits.leaveAdjust ?? b.auto.leaveAdjust), leavePayout = n(edits.leavePayout ?? b.auto.leavePayout);
  const m = { socialReview: n(manual.socialReview), yearEndBonus: n(manual.yearEndBonus), otherTaxable: n(manual.otherTaxable), otherNontaxable: n(manual.otherNontaxable) };
  const gross = actualPay + allowance + kpiBonus + commission + holidayPay + leaveAdjust + leavePayout + m.socialReview + m.yearEndBonus + m.otherTaxable + m.otherNontaxable;
  // Công không hưởng lương hợp đồng chính thức (chưa vào làm, thử việc, nghỉ không lương) từ 14 ngày: tháng đó không đóng BH
  const ins = insuranceOf(b.insuranceBase, b.normDays - (actualDays - probationDays), st);
  const insurance = n(edits.insurance ?? ins.employee);
  const employerInsurance = edits.insurance === undefined ? ins.employer : insurance > 0 ? insuranceOf(b.insuranceBase, 0, st).employer : 0;
  const autoPit = incomeTax({ method: b.taxMethod, taxable: gross - m.otherNontaxable - allowanceNontax, insurance, dependents: b.dependents }, st);
  const pit = n(edits.pit ?? autoPit);
  return {
    fullName: b.fullName, department: b.department, title: b.title, grade: b.grade, baseSalary: b.baseSalary, normDays: b.normDays, notEmployedDays: b.notEmployedDays, unpaidDays, actualDays,
    probationDays, probationRate: b.probationRate, annualLeaveUsed: b.annualLeaveUsed, annualLeaveBalance: b.annualLeaveBalance, actualPay, allowance, allowanceNontax,
    kpiBonus, commission, holidayPay, leaveAdjust, leavePayout, ...m, gross, insuranceBase: b.insuranceBase, insurance, employerInsurance, taxMethod: b.taxMethod, dependents: b.dependents, pit,
    totalDeductions: insurance + pit, net: gross - insurance - pit,
    auto: { ...b.auto, allowance: autoAllowance, insurance: ins.employee, pit: autoPit },
  };
}

/** Phiếu đã lưu → phần tự tính (để sửa 1 ô mà không phải đọc lại hoa hồng, đơn nghỉ) */
export function baseOf(p: Payslip): PayslipBase {
  const a = p.auto;
  return {
    ...p,
    auto: {
      unpaidDays: a.unpaidDays ?? p.unpaidDays, probationDays: a.probationDays ?? p.probationDays, fixedAllowance: a.fixedAllowance ?? 0, fixedNontax: a.fixedNontax ?? 0,
      kpiBonus: a.kpiBonus ?? p.kpiBonus, commission: a.commission ?? p.commission, holidayPay: a.holidayPay ?? p.holidayPay, leaveAdjust: a.leaveAdjust ?? p.leaveAdjust, leavePayout: a.leavePayout ?? p.leavePayout,
    },
  };
}

/* ---------------- Dựng phiếu từ dữ liệu ---------------- */

/** Hoa hồng hiện tại của 1 booking (rút từ bookingCommission) */
export interface CommissionInput {
  bookingId: string;
  /** Tháng tour kết thúc */
  month: string;
  /** FINAL = Hoàn tất tour và đã kết thúc; NONE = đã huỷ */
  state: "ESTIMATED" | "FINAL" | "NONE";
  /** Kế toán đã quyết toán tour */
  settled?: boolean;
  main: { userId: string; amount: number };
  support?: { userId: string; amount: number };
}

export interface PayrollInput {
  month: string;
  /** Tháng lập bảng lương đầu tiên trong app: khoản của các tháng trước đó coi như đã trả ngoài app */
  startMonth: string;
  cal: WorkCalendar;
  /** Ngày lễ đã ghi người đi làm */
  holidayWork: Pick<HolidayWork, "employeeId" | "date" | "days">[];
  leaves: Leave[];
  adjustments: LeaveAdjustment[];
  commissions: CommissionInput[];
  /** Thưởng KPI theo bậc hiện tại, khoá `<userId>|<tháng chốt booking>` */
  kpi: ReadonlyMap<string, number>;
  /** Dòng thành phần ở bảng lương tháng khác */
  paid: (NewLine & { employeeId: string })[];
  /** Phiếu của các tháng khác — đơn giá công khi truy trừ */
  otherSlips: { employeeId: string; month: string; baseSalary: number; normDays: number; actualDays: number; actualPay: number }[];
}

const later = (a: ISODate, b?: ISODate) => (b && b > a ? b : a);
const earlier = (a: ISODate, b?: ISODate) => (b && b < a ? b : a);

/** Phiếu của 1 nhân viên trong tháng. Không làm ngày nào trong tháng và không còn khoản nào phải trả / thu lại → null */
export function buildPayslip(e: Employee, level: SalaryLevel | undefined, i: PayrollInput): { base: PayslipBase; lines: NewLine[] } | null {
  const first = `${i.month}-01`, last = lastDayOf(i.month), norm = normDays(i.cal, i.month);
  const from = later(first, e.startDate), to = earlier(last, e.endDate);
  const employed = employedDays(i.cal, e, i.month);
  const lines: NewLine[] = [];
  const paid = i.paid.filter((x) => x.employeeId === e.id);
  const paidSum = (f: (x: NewLine) => boolean, k: "amount" | "days") => paid.filter(f).reduce((t, x) => t + x[k], 0);

  // Nghỉ không hưởng lương: tháng này vào công, tháng cũ đã lập lương thì truy trừ / hoàn phần chênh
  let unpaidDays = 0, leaveAdjust = 0, unpaidInProbation = 0;
  const mine = i.leaves.filter((l) => l.employeeId === e.id);
  const deducted = new Set(paid.filter((x) => x.kind === "LEAVE").map((x) => x.leaveId));
  for (const l of mine.filter((x) => UNPAID_TYPES.includes(x.type) || deducted.has(x.id))) {
    const counts = l.status === "APPROVED" && UNPAID_TYPES.includes(l.type);
    for (const m of monthRange(i.startMonth, i.month)) {
      const a = later(`${m}-01`, e.startDate), z = earlier(lastDayOf(m), e.endDate);
      const target = counts ? leaveDaysBetween(i.cal, e, l, a, z) : 0;
      const diff = target - paidSum((x) => x.kind === "LEAVE" && x.leaveId === l.id && x.month === m, "days");
      if (!diff) continue;
      if (m === i.month) {
        unpaidDays += diff;
        if (e.probationEnd) unpaidInProbation += Math.min(diff, Math.max(0, leaveDaysBetween(i.cal, e, l, a, earlier(z, e.probationEnd))));
        lines.push({ kind: "LEAVE", leaveId: l.id, month: m, days: diff, amount: 0 });
        continue;
      }
      const s = i.otherSlips.find((x) => x.employeeId === e.id && x.month === m);
      if (!s) continue; // tháng đó chưa lập lương cho người này: tính khi lập
      const amount = -Math.round(diff * (s.actualDays > 0 ? s.actualPay / s.actualDays : s.normDays > 0 ? s.baseSalary / s.normDays : 0));
      leaveAdjust += amount;
      lines.push({ kind: "LEAVE", leaveId: l.id, month: m, days: diff, amount });
    }
  }

  // Hoa hồng: chỉ booking đã chốt; đã trả ở kỳ khác thì lấy phần chênh (đổi số, huỷ, đổi sales)
  const byId = new Map(i.commissions.map((c) => [c.bookingId, c]));
  const amountOf = (c: CommissionInput | undefined, kind: NewLine["kind"]) => {
    const p = kind === "COMMISSION" ? c?.main : c?.support;
    return c?.state === "FINAL" && p && p.userId === e.userId ? Math.round(p.amount) : 0;
  };
  const due = new Map<string, { kind: "COMMISSION" | "COMMISSION_SUPPORT"; bookingId: string }>();
  if (e.userId) for (const c of i.commissions) {
    if (c.state !== "FINAL" || c.month > i.month || c.month < i.startMonth) continue;
    if (c.main.userId === e.userId) due.set(`COMMISSION|${c.bookingId}`, { kind: "COMMISSION", bookingId: c.bookingId });
    if (c.support?.userId === e.userId) due.set(`COMMISSION_SUPPORT|${c.bookingId}`, { kind: "COMMISSION_SUPPORT", bookingId: c.bookingId });
  }
  for (const x of paid) if ((x.kind === "COMMISSION" || x.kind === "COMMISSION_SUPPORT") && x.bookingId) due.set(`${x.kind}|${x.bookingId}`, { kind: x.kind, bookingId: x.bookingId });
  let commission = 0;
  for (const { kind, bookingId } of due.values()) {
    const c = byId.get(bookingId);
    if (!c || c.state === "ESTIMATED") continue; // tour đang mở lại: chờ Hoàn tất rồi mới bù trừ
    const diff = amountOf(c, kind) - paidSum((x) => x.kind === kind && x.bookingId === bookingId, "amount");
    if (!diff) continue;
    commission += diff;
    lines.push({ kind, bookingId, month: c.month, days: 0, amount: diff });
  }

  // Thưởng KPI theo tháng chốt booking (dòng 0đ = đã xét tháng đó). Tháng cũ đã xét mà lên bậc vì booking ghi trễ thì trả thêm phần chênh;
  // tụt bậc vì khách huỷ thì không thu lại; người mới bật thưởng không được trả ngược các tháng chưa xét
  let kpiBonus = 0;
  if (e.userId && e.kpiEligible) for (const m of monthRange(i.startMonth, i.month)) {
    const seen = paid.some((x) => x.kind === "KPI" && x.month === m), now = m === i.month && employed > 0;
    if (!seen && !now) continue;
    const diff = Math.max(0, Math.round(i.kpi.get(`${e.userId}|${m}`) ?? 0) - paidSum((x) => x.kind === "KPI" && x.month === m, "amount"));
    if (!diff && !now) continue;
    kpiBonus += diff;
    lines.push({ kind: "KPI", month: m, days: 0, amount: diff });
  }

  // Làm ngày lễ: trả thêm % lương ngày của tháng đó; ghi / bỏ sau khi tháng đó đã lập lương thì tính phần chênh ở kỳ này
  const base = level?.baseSalary ?? 0;
  let holidayPay = 0;
  const worked = i.holidayWork.filter((w) => w.employeeId === e.id);
  for (const m of monthRange(i.startMonth, i.month)) {
    const works = worked.filter((w) => w.date.startsWith(m)), days = works.reduce((t, w) => t + w.days, 0) - paidSum((x) => x.kind === "HOLIDAY" && x.month === m, "days");
    const s = m === i.month ? { baseSalary: base, normDays: norm } : i.otherSlips.find((x) => x.employeeId === e.id && x.month === m);
    if (!days || !s?.normDays) continue;
    const due = works.reduce((t, w) => t + w.days * (inProbation(e, w.date) ? e.probationRate / 100 : 1), 0) * (s.baseSalary / s.normDays) * (ruleAt(i.cal.settings, m).holidayPct / 100);
    const amount = Math.round(due) - paidSum((x) => x.kind === "HOLIDAY" && x.month === m, "amount");
    holidayPay += amount;
    lines.push({ kind: "HOLIDAY", month: m, days, amount });
  }

  if (!employed && !lines.length) return null;
  const until = to >= first ? to : last;
  // Phép còn lại hết kỳ lương: không trừ đơn đã duyệt cho các tháng sau
  const { left } = leaveLeft(i.cal, bookOf(e, mine, i.adjustments), until);
  const leaving = !!e.endDate && e.endDate >= first && e.endDate <= last;
  const probationDays = e.probationEnd && from <= to ? Math.max(0, employedDays(i.cal, e, i.month, earlier(to, e.probationEnd)) - unpaidInProbation) : 0;
  return {
    lines,
    base: {
      fullName: e.fullName, department: e.department, title: e.title, grade: e.grade, baseSalary: base, normDays: norm, notEmployedDays: norm - employed,
      probationRate: probationDays > 0 ? e.probationRate : 100, insuranceBase: level?.insuranceBase,
      // Trả cho người đã nghỉ việc từ trước: không còn hợp đồng lao động → khấu trừ 10%, không theo biểu luỹ tiến
      taxMethod: !employed && e.taxMethod === "PROGRESSIVE" ? "FLAT10" : e.taxMethod, dependents: e.dependents,
      annualLeaveUsed: mine.filter((l) => l.type === "ANNUAL" && l.status === "APPROVED").reduce((t, l) => t + leaveDaysBetween(i.cal, e, l, first, last), 0),
      annualLeaveBalance: employed ? left : 0,
      auto: {
        unpaidDays, probationDays, fixedAllowance: level?.allowance ?? 0, fixedNontax: level?.allowanceNontax ?? 0, kpiBonus, commission, holidayPay, leaveAdjust,
        leavePayout: leaving && left > 0 && norm > 0 ? Math.round((left * base) / norm) : 0,
      },
    },
  };
}

/** Khoản tự tính đổi từ lần tính trước — hiện trước khi bấm Tính lại */
export const DIFF_LABEL = {
  baseSalary: "Lương cơ bản", normDays: "Công định mức", notEmployedDays: "Công ngoài thời gian làm", unpaidDays: "Nghỉ trừ lương", probationDays: "Công thử việc", fixedAllowance: "Phụ cấp", insuranceBase: "Lương đóng BH",
  kpiBonus: "Thưởng KPI", commission: "Hoa hồng", holidayPay: "Làm ngày lễ", leaveAdjust: "Bù trừ công tháng trước", leavePayout: "Phép chưa nghỉ", dependents: "Người phụ thuộc", taxMethod: "Cách tính thuế",
} as const;
export interface PayslipDiff { fullName: string; kind: "NEW" | "GONE" | "CHANGED"; items: { label: string; from: number | string; to: number | string }[] }

export function diffPayslip(p: Payslip | undefined, row: PayslipRow | undefined): PayslipDiff | null {
  if (!p && !row) return null;
  if (!p) return { fullName: row!.fullName, kind: "NEW", items: [] };
  if (!row) return { fullName: p.fullName, kind: "GONE", items: [] };
  const of = (x: Payslip | PayslipRow, k: keyof typeof DIFF_LABEL) => (k in x.auto ? x.auto[k as keyof PayslipAuto] : (x as unknown as Record<string, number | string | undefined>)[k]) ?? 0;
  const items: PayslipDiff["items"] = (Object.keys(DIFF_LABEL) as (keyof typeof DIFF_LABEL)[]).map((k) => ({ label: DIFF_LABEL[k], from: of(p, k), to: of(row, k) })).filter((x) => x.from !== x.to);
  // Còn khác nhau ở phần không liệt kê (tham số thuế, BH đổi) thì báo theo thực lĩnh
  if (!items.length && p.net !== row.net) items.push({ label: "Thực lĩnh", from: p.net, to: row.net });
  return items.length ? { fullName: p.fullName, kind: "CHANGED", items } : null;
}
