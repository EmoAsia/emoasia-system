/**
 * Báo cáo kết quả kinh doanh (lãi ròng) — hàm thuần, không đụng DB.
 *
 *   Lãi gộp tour (doanh thu − giá vốn − phí thu tiền, ghi nhận theo ngày kết thúc tour)
 * − Chi phí bán hàng (danh mục SELLING + lương bộ phận Sales / Marketing)
 * − Chi phí quản lý DN (danh mục ADMIN + lương các bộ phận khác)
 * = Lợi nhuận thuần từ kinh doanh
 * ± Doanh thu / chi phí tài chính, thu nhập / chi phí khác
 * = Lợi nhuận trước thuế − thuế TNDN (ước tính) = Lợi nhuận sau thuế
 *
 * Chi phí ghi nhận theo tháng hạch toán (dồn tích), không theo ngày chi tiền: bút toán có
 * periodMonth / allocateMonths được chia đều cho các tháng. Lương lấy từ bảng lương của tháng
 * (gross — gồm thưởng KPI, hoa hồng); khoản chi trả lương trong sổ quỹ thuộc nhóm NON_PL nên không tính hai lần.
 * Bảo hiểm phần công ty đóng cũng lấy từ bảng lương (khoản nộp BH trong sổ quỹ là NON_PL).
 * Tháng chưa có bảng lương: dùng lương / BH ghi tay (danh mục isPayroll); tháng đã có bảng lương thì bỏ số ghi tay.
 */
import type { FinCategory, FinEntry, PlGroup } from "./accounting";
import type { ID } from "./types";

/** Thuế suất TNDN phổ thông — chỉ để ước tính, số chính thức do kế toán quyết toán năm */
export const CIT_RATE = 0.2;

/** Bộ phận tính lương vào chi phí bán hàng (còn lại vào chi phí quản lý) */
export const SELLING_DEPARTMENTS = ["SALES", "MARKETING"];

export const monthAdd = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

/** Các tháng từ `from` tới `to` (gồm cả hai) */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 240; m = monthAdd(m, 1)) out.push(m);
  return out;
}

/** Tháng hạch toán đầu tiên của bút toán */
export const entryPeriod = (e: Pick<FinEntry, "date" | "periodMonth">) => e.periodMonth || e.date.slice(0, 7);

/** Chia số tiền (giữ dấu) đều cho các tháng phân bổ; tháng cuối nhận phần lẻ */
export function entryAllocations(e: Pick<FinEntry, "date" | "periodMonth" | "allocateMonths" | "amount">): { month: string; amount: number }[] {
  const n = Math.max(1, Math.min(60, Math.floor(e.allocateMonths || 1)));
  const start = entryPeriod(e);
  const each = Math.round(e.amount / n);
  return Array.from({ length: n }, (_, i) => ({ month: monthAdd(start, i), amount: i === n - 1 ? e.amount - each * (n - 1) : each }));
}

export interface PnlTourMonth {
  month: string;
  revenue: number;
  cost: number;
  fees: number;
  count: number;
  /** Tour chưa quyết toán (số tạm tính) */
  unsettled: number;
}

export interface PnlPayrollMonth {
  month: string;
  status: "DRAFT" | "FINAL" | "PAID";
  /** gross gồm thưởng KPI, hoa hồng; employerInsurance = BH phần công ty đóng */
  byDepartment: { department: string; gross: number; employerInsurance?: number }[];
}

export interface PnlLine {
  key: string;
  label: string;
  /** Số dương = khoản làm tăng nhóm (chi phí với nhóm chi, thu nhập với nhóm thu) */
  amount: number;
  categoryId?: ID;
  source: "PAYROLL" | "ENTRY";
}

export interface Pnl {
  months: string[];
  tourCount: number;
  unsettled: number;
  revenue: number;
  cost: number;
  fees: number;
  grossProfit: number;
  selling: PnlLine[];
  sellingTotal: number;
  admin: PnlLine[];
  adminTotal: number;
  operatingProfit: number;
  financeIncome: PnlLine[];
  financeExpense: PnlLine[];
  otherIncome: PnlLine[];
  otherExpense: PnlLine[];
  financeNet: number;
  otherNet: number;
  profitBeforeTax: number;
  citEstimate: number;
  profitAfterTax: number;
  /** Thu / chi không vào lãi lỗ (tham khảo dòng tiền) — số dương = tiền vào */
  nonPl: PnlLine[];
  /** Tháng chưa có bảng lương / bảng lương còn nháp */
  payrollMissing: string[];
  payrollDraft: string[];
  /** Số bút toán thu / chi chưa gắn danh mục (tạm tính vào thu nhập / chi phí khác) */
  uncategorized: number;
  /** Tháng có lương ghi tay (không có bảng lương) */
  payrollManual: string[];
  /** Tháng có cả bảng lương và lương ghi tay — số ghi tay bị bỏ qua */
  payrollIgnored: string[];
}

type Bucket = "selling" | "admin" | "financeIncome" | "financeExpense" | "otherIncome" | "otherExpense" | "nonPl";

const bucketOf = (g: PlGroup, inflow: boolean): Bucket =>
  g === "SELLING" ? "selling" : g === "ADMIN" ? "admin" : g === "FINANCE" ? (inflow ? "financeIncome" : "financeExpense") : g === "OTHER" ? (inflow ? "otherIncome" : "otherExpense") : "nonPl";

const total = (xs: PnlLine[]) => xs.reduce((t, x) => t + x.amount, 0);

export function profitAndLoss(input: {
  months: string[];
  tours: PnlTourMonth[];
  entries: FinEntry[];
  categories: FinCategory[];
  payroll: PnlPayrollMonth[];
}): Pnl {
  const inRange = new Set(input.months);
  const tours = input.tours.filter((t) => inRange.has(t.month));
  const revenue = tours.reduce((t, x) => t + x.revenue, 0);
  const cost = tours.reduce((t, x) => t + x.cost, 0);
  const fees = tours.reduce((t, x) => t + x.fees, 0);
  const grossProfit = revenue - cost - fees;

  const buckets: Record<Bucket, Map<string, PnlLine>> = {
    selling: new Map(), admin: new Map(), financeIncome: new Map(), financeExpense: new Map(), otherIncome: new Map(), otherExpense: new Map(), nonPl: new Map(),
  };
  const add = (b: Bucket, key: string, label: string, amount: number, source: PnlLine["source"], categoryId?: ID) => {
    if (!amount) return;
    const m = buckets[b];
    const cur = m.get(key) ?? { key, label, amount: 0, categoryId, source };
    cur.amount += amount;
    m.set(key, cur);
  };

  // Lương theo bảng lương của tháng (dồn tích); tháng chưa có bảng lương dùng lương ghi tay
  const cats = new Map(input.categories.map((c) => [c.id, c]));
  const hasPayroll = new Set(input.payroll.map((x) => x.month));
  const manualMonths = new Set<string>();
  const ignoredMonths = new Set<string>();
  for (const e of input.entries) {
    if (!(e.categoryId && cats.get(e.categoryId)?.isPayroll)) continue;
    for (const a of entryAllocations(e)) {
      if (!inRange.has(a.month)) continue;
      (hasPayroll.has(a.month) ? ignoredMonths : manualMonths).add(a.month);
    }
  }
  const payrollMissing: string[] = [];
  const payrollDraft: string[] = [];
  for (const m of input.months) {
    const p = input.payroll.find((x) => x.month === m);
    if (!p) { if (!manualMonths.has(m)) payrollMissing.push(m); continue; }
    if (p.status === "DRAFT") payrollDraft.push(m);
    for (const d of p.byDepartment) {
      const selling = SELLING_DEPARTMENTS.includes(d.department);
      add(selling ? "selling" : "admin", selling ? "payroll-selling" : "payroll-admin", selling ? "Lương, thưởng, hoa hồng — Sales & Marketing" : "Lương, thưởng — quản lý, điều hành, kế toán", d.gross, "PAYROLL");
      add(selling ? "selling" : "admin", selling ? "payroll-ins-selling" : "payroll-ins-admin", selling ? "BH công ty đóng — Sales & Marketing" : "BH công ty đóng — quản lý, điều hành, kế toán", d.employerInsurance ?? 0, "PAYROLL");
    }
  }

  // Bút toán quỹ ngoài tour
  let uncategorized = 0;
  for (const e of input.entries) {
    if (e.kind === "OPENING" || e.kind === "TRANSFER") continue;
    const payrollCat = e.categoryId ? cats.get(e.categoryId)?.isPayroll : false;
    const parts = entryAllocations(e).filter((a) => inRange.has(a.month) && !(payrollCat && hasPayroll.has(a.month)));
    if (!parts.length) continue;
    const signed = parts.reduce((t, a) => t + a.amount, 0);
    const c = e.categoryId ? cats.get(e.categoryId) : undefined;
    if (c) {
      const b = bucketOf(c.plGroup, c.direction === "IN");
      // Nhóm chi: chi phí dương; nhóm thu & NON_PL: tiền vào dương
      const amt = b === "selling" || b === "admin" || b === "financeExpense" || b === "otherExpense" ? -signed : signed;
      add(b, c.id, c.name, amt, "ENTRY", c.id);
    } else if (e.kind === "BANK_FEE") {
      add("admin", "bank-fee", "Phí ngân hàng", -signed, "ENTRY");
    } else {
      uncategorized++;
      if (signed >= 0) add("otherIncome", "uncat-in", "Thu khác chưa phân loại", signed, "ENTRY");
      else add("otherExpense", "uncat-out", "Chi khác chưa phân loại", -signed, "ENTRY");
    }
  }

  const sorted = (b: Bucket) => {
    const order = (l: PnlLine) => (l.source === "PAYROLL" ? -1 : l.categoryId ? (cats.get(l.categoryId)?.sort ?? 0) : 1e6);
    return [...buckets[b].values()].sort((a, x) => order(a) - order(x) || a.label.localeCompare(x.label));
  };
  const selling = sorted("selling");
  const admin = sorted("admin");
  const financeIncome = sorted("financeIncome");
  const financeExpense = sorted("financeExpense");
  const otherIncome = sorted("otherIncome");
  const otherExpense = sorted("otherExpense");
  const sellingTotal = total(selling);
  const adminTotal = total(admin);
  const operatingProfit = grossProfit - sellingTotal - adminTotal;
  const financeNet = total(financeIncome) - total(financeExpense);
  const otherNet = total(otherIncome) - total(otherExpense);
  const profitBeforeTax = operatingProfit + financeNet + otherNet;
  const citEstimate = Math.round(Math.max(0, profitBeforeTax) * CIT_RATE);
  return {
    months: input.months,
    tourCount: tours.reduce((t, x) => t + x.count, 0),
    unsettled: tours.reduce((t, x) => t + x.unsettled, 0),
    revenue, cost, fees, grossProfit,
    selling, sellingTotal, admin, adminTotal, operatingProfit,
    financeIncome, financeExpense, otherIncome, otherExpense, financeNet, otherNet,
    profitBeforeTax, citEstimate, profitAfterTax: profitBeforeTax - citEstimate,
    nonPl: sorted("nonPl"),
    payrollMissing, payrollDraft, uncategorized,
    payrollManual: [...manualMonths].sort(),
    payrollIgnored: [...ignoredMonths].sort(),
  };
}
