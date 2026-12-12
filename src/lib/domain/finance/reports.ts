/**
 * Báo cáo của module Tài chính — hàm thuần (docs/ACCOUNTING-BASIC.md mục 4):
 * lãi tour, chờ chốt (nhãn tự tính), báo cáo tháng, chia tiền trả NCC gộp.
 */
import type { BookingFinance } from "./index";
import type { Booking, ID, ISODate, OpsService } from "../types";
import { fundBalances, guideOutstanding, isCounted, isLive, plMonthOf, TXN_SIGN } from "./txn";
import type { FinAccount, FinCategory, FinTxn, PlGroup } from "./types";

export const monthOf = (d: ISODate) => d.slice(0, 7);

export function monthAdd(m: string, n: number): string {
  const [y, mo] = m.split("-").map(Number);
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Ngày cuối tháng (YYYY-MM-DD) */
export function monthEnd(m: string): ISODate {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
}

// ---------------- Chốt tour ----------------

/** Đã chốt = opsStatus COMPLETED (thay "Điều xong" cũ) */
export const isClosed = (b: Pick<Booking, "opsStatus">) => b.opsStatus === "COMPLETED";

/** Tour chờ chốt: đã gửi điều hành, chưa chốt, đã kết thúc (hoặc đã huỷ) */
export function isAwaitingClose(b: Pick<Booking, "opsStatus" | "endDate" | "status">, today: ISODate): boolean {
  return b.opsStatus === "IN_PROGRESS" && (b.endDate < today || b.status === "CANCELLED");
}

export type CloseFlag = "CUSTOMER_DUE" | "SUPPLIER_DUE" | "GUIDE_HOLDING" | "PENDING_SERVICES" | "MISSING_VAT_INVOICE" | "OPS_NOT_DONE" | "UNCONFIRMED_TXN";

export const CLOSE_FLAG_LABEL: Record<CloseFlag, string> = {
  CUSTOMER_DUE: "Khách còn nợ",
  SUPPLIER_DUE: "Còn nợ NCC",
  GUIDE_HOLDING: "Guide chưa hoàn ứng",
  PENDING_SERVICES: "Dịch vụ chưa xác nhận",
  MISSING_VAT_INVOICE: "Thiếu HĐ VAT NCC",
  OPS_NOT_DONE: "Điều hành chưa báo Điều xong",
  UNCONFIRMED_TXN: "Khoản chờ Kế toán duyệt / xác nhận",
};

export interface CloseCheck {
  flags: CloseFlag[];
  customerDue: number;
  supplierDue: number;
  guideHolding: number;
  pendingServices: number;
  missingVat: number;
  /** Khoản tiền của booking chờ Kế toán xác nhận (gồm khoản bị đánh dấu sai) */
  unconfirmed: number;
}

/** Checklist trước khi chốt — chỉ nhắc, không chặn (trừ dịch vụ chưa xác nhận, xem canCompleteOps) */
export function closeCheck(f: Pick<BookingFinance, "receivable" | "supplierDue" | "pendingServices">, services: OpsService[], txns: FinTxn[], bookingId: ID, booking?: Pick<Booking, "opsDoneAt">): CloseCheck {
  const guideHolding = guideOutstanding(txns, bookingId);
  const missingVat = services.filter((s) => s.status !== "CANCELLED" && s.vat === "VAT" && !s.invoiceNo).length;
  const unconfirmed = txns.filter((t) => isLive(t) && t.bookingId === bookingId && t.needsConfirm).length;
  const c: CloseCheck = { flags: [], customerDue: Math.max(0, f.receivable), supplierDue: Math.max(0, f.supplierDue), guideHolding, pendingServices: f.pendingServices, missingVat, unconfirmed };
  if (c.customerDue > 0.5) c.flags.push("CUSTOMER_DUE");
  if (c.supplierDue > 0.5) c.flags.push("SUPPLIER_DUE");
  if (guideHolding > 0.5) c.flags.push("GUIDE_HOLDING");
  if (c.pendingServices > 0) c.flags.push("PENDING_SERVICES");
  if (missingVat > 0) c.flags.push("MISSING_VAT_INVOICE");
  if (unconfirmed > 0) c.flags.push("UNCONFIRMED_TXN");
  if (booking && !booking.opsDoneAt) c.flags.push("OPS_NOT_DONE");
  return c;
}

// ---------------- Lãi tour ----------------

export interface TourProfit {
  booking: Booking;
  closed: boolean;
  revenue: number;
  /** Chi phí theo phiếu điều tour */
  cost: number;
  profit: number;
  marginPct: number | null;
  /** Đã chi thực tế cho NCC (để so với phiếu) */
  supplierPaid: number;
  paid: number;
}

/** Doanh thu tính lãi: tour huỷ = số tiền khách đã trả và không hoàn (phí huỷ giữ lại) */
export function tourRevenue(b: Pick<Booking, "status">, f: Pick<BookingFinance, "price" | "paid"> & { extraIncome?: number }): number {
  return (b.status === "CANCELLED" ? Math.max(0, f.paid) : f.price) + (f.extraIncome ?? 0);
}

export function tourProfit(b: Booking, f: BookingFinance): TourProfit {
  const closed = isClosed(b) && !!b.closeSnapshot;
  const revenue = closed ? b.closeSnapshot!.revenue : tourRevenue(b, f);
  const cost = closed ? b.closeSnapshot!.cost : f.cost;
  const profit = revenue - cost;
  return { booking: b, closed: isClosed(b), revenue, cost, profit, marginPct: revenue > 0 ? (profit / revenue) * 100 : null, supplierPaid: f.supplierPaid, paid: f.paid };
}

// ---------------- Báo cáo tháng ----------------

export interface CategoryLine {
  categoryId?: ID;
  name: string;
  group?: PlGroup;
  amount: number;
}

export interface MonthlyReport {
  month: string;
  tours: number;
  /** Tour kết thúc trong tháng chưa chốt (số tạm tính) */
  estimated: number;
  revenue: number;
  cost: number;
  gross: number;
  /** Chi công ty tính vào lãi lỗ (danh mục khác NON_PL) */
  expenses: CategoryLine[];
  expenseTotal: number;
  /** Thu khác (lãi tiền gửi, thu nhập khác…) */
  income: CategoryLine[];
  incomeTotal: number;
  /** Chi phí lương (bảng lương HR: gross + BH công ty đóng) */
  payroll: number;
  payrollStatus?: "DRAFT" | "FINAL" | "PAID" | "MISSING";
  net: number;
  /** Tiền (VND) tất cả quỹ VND: đầu tháng, thu, chi, cuối tháng */
  cash: { opening: number; inflow: number; outflow: number; closing: number };
  /** Thu / chi theo loại trong tháng (VND) */
  /** Thu (+) / chi (−) theo loại, chỉ các quỹ VND, không tính chuyển quỹ */
  flows: { kind: FinTxn["kind"]; amount: number }[];
}

export interface MonthlyInput {
  month: string;
  tours: TourProfit[];
  txns: FinTxn[];
  categories: FinCategory[];
  accounts: FinAccount[];
  usdRate: number;
  payroll?: { status: "DRAFT" | "FINAL" | "PAID"; gross: number };
}

export function monthlyReport(i: MonthlyInput): MonthlyReport {
  const ts = i.tours.filter((t) => monthOf(t.booking.endDate) === i.month && (t.booking.status !== "CANCELLED" || t.revenue > 0 || t.cost > 0));
  const revenue = ts.reduce((s, t) => s + t.revenue, 0);
  const cost = ts.reduce((s, t) => s + t.cost, 0);
  const cat = new Map(i.categories.map((c) => [c.id, c]));
  const inMonth = i.txns.filter((t) => isCounted(t) && monthOf(t.date) === i.month);
  const byCat = (kind: "EXPENSE" | "INCOME") => {
    const m = new Map<string, CategoryLine>();
    // Theo tháng ghi nhận; khoản gắn booking đã tính trong lãi tour → không tính lại ở chi / thu công ty
    for (const t of i.txns.filter((x) => x.kind === kind && isCounted(x) && !x.bookingId && plMonthOf(x) === i.month)) {
      const c = t.categoryId ? cat.get(t.categoryId) : undefined;
      if (c?.plGroup === "NON_PL") continue;
      const k = c?.id ?? "none";
      const cur = m.get(k) ?? { categoryId: c?.id, name: c?.name ?? "Chưa phân loại", group: c?.plGroup, amount: 0 };
      cur.amount += t.amount;
      m.set(k, cur);
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  };
  const expenses = byCat("EXPENSE");
  const income = byCat("INCOME");
  const expenseTotal = expenses.reduce((s, x) => s + x.amount, 0);
  const incomeTotal = income.reduce((s, x) => s + x.amount, 0);
  const payroll = i.payroll?.gross ?? 0;
  // Tiền các quỹ VND: số dư đầu / cuối tháng (quỹ bắt đầu sau ngày đó = 0), thu / chi thật trong tháng (bỏ chuyển nội bộ)
  const vnd = i.accounts.filter((a) => a.currency === "VND");
  const prevEnd = monthEnd(monthAdd(i.month, -1));
  const end = monthEnd(i.month);
  const total = (asOf: ISODate) => fundBalances(vnd, i.txns, i.usdRate, asOf).reduce((s, x) => s + (x.account.openingDate && x.account.openingDate > asOf ? 0 : x.balance), 0);
  let inflow = 0;
  let outflow = 0;
  const flowsMap = new Map<FinTxn["kind"], number>();
  for (const t of inMonth) {
    if (t.kind === "TRANSFER" || !t.accountId || !vnd.some((a) => a.id === t.accountId)) continue;
    const sign = TXN_SIGN[t.kind];
    if (sign > 0) inflow += t.amount;
    else if (sign < 0) outflow += t.amount;
    if (sign) flowsMap.set(t.kind, (flowsMap.get(t.kind) ?? 0) + sign * t.amount);
  }
  return {
    month: i.month, tours: ts.length, estimated: ts.filter((t) => !t.closed).length, revenue, cost, gross: revenue - cost,
    expenses, expenseTotal, income, incomeTotal, payroll, payrollStatus: i.payroll ? i.payroll.status : "MISSING",
    net: revenue - cost - expenseTotal - payroll + incomeTotal,
    cash: { opening: total(prevEnd), inflow, outflow, closing: total(end) },
    flows: [...flowsMap.entries()].map(([kind, amount]) => ({ kind, amount })),
  };
}

// ---------------- Trả NCC gộp ----------------

export interface AllocItem {
  id: string;
  due: number;
  dueDate?: ISODate;
}

/**
 * Chia tổng tiền trả NCC cho các khoản: hạn sớm trước (không có hạn → sau cùng), mỗi khoản tối đa phần còn nợ.
 * Trả về số tiền từng khoản (bỏ khoản 0) và phần dư không chia được.
 */
export function allocateTotal(total: number, items: AllocItem[]): { amounts: Record<string, number>; left: number } {
  let left = Math.max(0, Math.round(total));
  const amounts: Record<string, number> = {};
  const sorted = [...items].sort((a, b) => (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));
  for (const it of sorted) {
    if (left <= 0) break;
    const a = Math.min(left, Math.max(0, Math.round(it.due)));
    if (a > 0) {
      amounts[it.id] = a;
      left -= a;
    }
  }
  return { amounts, left };
}
