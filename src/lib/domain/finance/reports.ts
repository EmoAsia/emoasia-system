/**
 * Báo cáo của module Tài chính — hàm thuần (docs/ACCOUNTING-BASIC.md mục 4):
 * lãi tour, báo cáo tháng, chia tiền trả NCC gộp.
 */
import type { BookingFinance } from "./index";
import type { Booking, ID, ISODate } from "../types";
import { fundBalances, isLive, isPrepaid, plMonthOf, TXN_SIGN } from "./txn";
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

// ---------------- Hoàn tất tour ----------------

/** Đã hoàn tất = opsStatus COMPLETED (điều hành bấm Hoàn tất tour) */
export const isClosed = (b: Pick<Booking, "opsStatus">) => b.opsStatus === "COMPLETED";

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
  /** Còn nợ NCC / đã trả thừa, tính theo từng dịch vụ (chi phí khác gắn booking không phải nợ NCC) */
  supplierDue: number;
  supplierOver: number;
  paid: number;
  /** Chênh tỷ giá tiền khách: doanh thu theo tỷ giá booking, tiền vào quỹ theo tỷ giá lúc nhận — dòng riêng, không tính vào lãi tour */
  fxDiff: number;
}

/**
 * Booking có mặt trong Lãi tour / Báo cáo tháng: đã gửi điều hành, đã kết thúc (kể cả quên gửi điều hành), hoặc đã huỷ mà còn giữ tiền khách.
 * Tháng tính: tháng kết thúc tour; booking huỷ tính vào tháng huỷ (phí huỷ, phí NCC phát sinh lúc đó, không chờ tới ngày về).
 */
export function inTourReport(b: Pick<Booking, "status" | "opsStatus" | "endDate">, f: Pick<BookingFinance, "revenue" | "cost">, today: ISODate): boolean {
  if (b.status === "CANCELLED") return f.revenue > 0 || f.cost > 0;
  return b.opsStatus !== "NOT_SENT" || b.endDate < today;
}
export const tourMonth = (b: Pick<Booking, "status" | "endDate" | "cancelledAt">): string => monthOf((b.status === "CANCELLED" && b.cancelledAt) || b.endDate);

export function tourProfit(b: Booking, f: BookingFinance): TourProfit {
  const closed = isClosed(b) && !!b.closeSnapshot;
  // Tour huỷ: doanh thu là tiền thật đang giữ, hoàn khách sau khi hoàn tất vẫn phải trừ → không lấy số chụp
  const revenue = closed && b.status !== "CANCELLED" ? b.closeSnapshot!.revenue : f.revenue;
  const cost = closed ? b.closeSnapshot!.cost : f.cost;
  const profit = revenue - cost;
  return { booking: b, closed: isClosed(b), revenue, cost, profit, marginPct: revenue > 0 ? (profit / revenue) * 100 : null, supplierPaid: f.supplierPaid, supplierDue: f.supplierDue, supplierOver: f.supplierOver, paid: f.paid, fxDiff: f.fxDiff };
}

/** Các tour tính vào tháng — một tập, một cách tính cho Lãi tour, Tổng quan, Báo cáo tháng */
export const monthTours = (views: { booking: Booking; finance: BookingFinance }[], month: string, today: ISODate): TourProfit[] =>
  views.filter((v) => tourMonth(v.booking) === month && inTourReport(v.booking, v.finance, today)).map((v) => tourProfit(v.booking, v.finance));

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
  /** Chênh tỷ giá tiền khách của các tour trong tháng */
  fxDiff: number;
  /** Chi phí lương (bảng lương HR: gross + BH công ty đóng) */
  payroll: number;
  payrollStatus?: "DRAFT" | "FINAL" | "PAID" | "MISSING";
  net: number;
  /** Tiền (VND) tất cả quỹ VND, không gồm tiền trả trước đang ở NCC: đầu tháng, thu, chi, cuối tháng */
  cash: { opening: number; inflow: number; outflow: number; closing: number };
  /** Thu (+) / chi (−) theo loại, chỉ các quỹ VND; TRANSFER = đổi với quỹ USD, nạp trả trước NCC (chuyển giữa quỹ VND không tính) */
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
  const ts = i.tours.filter((t) => tourMonth(t.booking) === i.month && (t.booking.status !== "CANCELLED" || t.revenue > 0 || t.cost > 0));
  const revenue = ts.reduce((s, t) => s + t.revenue, 0);
  const cost = ts.reduce((s, t) => s + t.cost, 0);
  const cat = new Map(i.categories.map((c) => [c.id, c]));
  const inMonth = i.txns.filter((t) => isLive(t) && monthOf(t.date) === i.month);
  const byCat = (kind: "EXPENSE" | "INCOME") => {
    const m = new Map<string, CategoryLine>();
    // Theo tháng ghi nhận; khoản gắn booking đã tính trong lãi tour → không tính lại ở chi / thu công ty
    for (const t of i.txns.filter((x) => x.kind === kind && isLive(x) && !x.bookingId && plMonthOf(x) === i.month)) {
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
  const fxDiff = ts.reduce((s, t) => s + t.fxDiff, 0);
  const payroll = i.payroll?.gross ?? 0;
  // Tiền các quỹ VND: số dư đầu / cuối tháng, thu / chi thật trong tháng (bỏ chuyển giữa các quỹ VND; đổi VND ↔ USD là tiền ra / vào thật
  // của nhóm quỹ này). Quỹ mở trong tháng: số dư ban đầu tính vào đầu kỳ, giao dịch trước ngày mở không tính → đầu kỳ + thu − chi = cuối kỳ
  const vnd = i.accounts.filter((a) => a.currency === "VND" && !isPrepaid(a));
  const prevEnd = monthEnd(monthAdd(i.month, -1));
  const end = monthEnd(i.month);
  const total = (asOf: ISODate) => fundBalances(vnd, i.txns, i.usdRate, asOf).reduce((s, x) => s + (x.account.openingDate && x.account.openingDate > end ? 0 : x.balance), 0);
  let inflow = 0;
  let outflow = 0;
  // Chuyển quỹ có cả hai chiều (đổi VND → USD, USD → VND): tách theo chiều để các dòng cộng đúng bằng tổng thu / tổng chi
  const flowsMap = new Map<string, { kind: FinTxn["kind"]; amount: number }>();
  for (const t of inMonth) {
    const counts = (id?: string) => { const a = id ? vnd.find((x) => x.id === id) : undefined; return !!a && !(a.openingDate && t.date < a.openingDate); };
    const sign = t.kind === "TRANSFER" ? Number(counts(t.toAccountId)) - Number(counts(t.accountId)) : counts(t.accountId) ? TXN_SIGN[t.kind] : 0;
    if (sign > 0) inflow += t.amount;
    else if (sign < 0) outflow += t.amount;
    if (sign) { const k = `${t.kind}|${sign}`; flowsMap.set(k, { kind: t.kind, amount: (flowsMap.get(k)?.amount ?? 0) + sign * t.amount }); }
  }
  return {
    month: i.month, tours: ts.length, estimated: ts.filter((t) => !t.closed).length, revenue, cost, gross: revenue - cost,
    expenses, expenseTotal, income, incomeTotal, fxDiff, payroll, payrollStatus: i.payroll ? i.payroll.status : "MISSING",
    net: revenue - cost - expenseTotal - payroll + incomeTotal + fxDiff,
    cash: { opening: total(prevEnd), inflow, outflow, closing: total(end) },
    flows: [...flowsMap.values()],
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
