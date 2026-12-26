/**
 * Báo cáo của module Tài chính — hàm thuần (docs/ACCOUNTING-BASIC.md mục 4):
 * lãi tour, báo cáo tháng, chia tiền trả NCC gộp.
 */
import { isSale } from "../booking-state";
import type { BookingFinance } from "./index";
import type { Booking, ID, ISODate } from "../types";
import { effectOn, fundBalances, isLive, isPrepaid, plMonthOf, TXN_SIGN } from "./txn";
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
 * Đang giữ chỗ: chưa bán được, không có mặt.
 * Tháng tính: tháng kết thúc tour; booking huỷ tính vào tháng huỷ (phí huỷ, phí NCC phát sinh lúc đó, không chờ tới ngày về).
 */
export function inTourReport(b: Pick<Booking, "status" | "opsStatus" | "endDate" | "holdUntil">, f: Pick<BookingFinance, "revenue" | "cost">, today: ISODate): boolean {
  if (b.status === "CANCELLED") return f.revenue > 0 || f.cost > 0;
  if (!isSale(b)) return false;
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
  /** Tiền các quỹ công ty theo từng tiền tệ (không gồm tiền trả trước đang ở NCC). Mỗi tiền tệ tự khớp: đầu tháng + thu − chi = cuối tháng */
  cash: CashMove;
  cashUsd: CashMove;
  /** Tiền cuối tháng quy VND theo tỷ giá Thông số */
  cashTotal: number;
  flows: CashFlow[];
}

export interface CashMove { opening: number; inflow: number; outflow: number; closing: number }

/** Thu / chi trong tháng theo loại; TRANSFER = đổi VND ↔ USD, nạp / rút trả trước NCC (chuyển giữa hai quỹ cùng tiền tệ không tính) */
export interface CashFlow {
  kind: FinTxn["kind"];
  in: boolean;
  vnd: number;
  usd: number;
  /** VND không qua quỹ công ty: chưa ghi quỹ, khách trả cho guide, trừ vào trả trước NCC, trước ngày mở quỹ */
  outside: number;
  /** VND theo tỷ giá lúc ghi = tổng của loại này ở Sổ thu chi */
  total: number;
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
  // Quỹ mở trong tháng: số dư ban đầu tính vào đầu kỳ, giao dịch trước ngày mở không tính → đầu kỳ + thu − chi = cuối kỳ
  const end = monthEnd(i.month), prevEnd = monthEnd(monthAdd(i.month, -1));
  const flowsMap = new Map<string, CashFlow>();
  const flow = (kind: FinTxn["kind"], inn: boolean) => {
    const k = `${kind}|${inn}`;
    if (!flowsMap.has(k)) flowsMap.set(k, { kind, in: inn, vnd: 0, usd: 0, outside: 0, total: 0 });
    return flowsMap.get(k)!;
  };
  const move = (currency: "VND" | "USD"): CashMove => {
    const funds = i.accounts.filter((a) => a.currency === currency && !isPrepaid(a));
    const total = (asOf: ISODate) => fundBalances(funds, i.txns, i.usdRate, asOf).reduce((s, x) => s + (x.account.openingDate && x.account.openingDate > end ? 0 : x.balance), 0);
    const r = { opening: total(prevEnd), inflow: 0, outflow: 0, closing: total(end) };
    for (const t of inMonth) {
      const n = funds.reduce((s, a) => s + effectOn(t, a, i.usdRate), 0);
      if (Math.abs(n) < 0.005) continue;
      if (n > 0) r.inflow += n; else r.outflow -= n;
      flow(t.kind, n > 0)[currency === "VND" ? "vnd" : "usd"] += Math.abs(n);
    }
    return r;
  };
  const cash = move("VND"), cashUsd = move("USD");
  const own = i.accounts.filter((a) => !isPrepaid(a));
  for (const t of inMonth) {
    if (!TXN_SIGN[t.kind]) continue;
    const f = flow(t.kind, TXN_SIGN[t.kind] > 0);
    f.total += t.amount;
    if (!own.some((a) => effectOn(t, a, i.usdRate) !== 0)) f.outside += t.amount;
  }
  return {
    month: i.month, tours: ts.length, estimated: ts.filter((t) => !t.closed).length, revenue, cost, gross: revenue - cost,
    expenses, expenseTotal, income, incomeTotal, fxDiff, payroll, payrollStatus: i.payroll ? i.payroll.status : "MISSING",
    net: revenue - cost - expenseTotal - payroll + incomeTotal + fxDiff,
    cash, cashUsd, cashTotal: cash.closing + cashUsd.closing * i.usdRate,
    flows: [...flowsMap.values()].sort((a, b) => b.total + b.vnd + b.usd - (a.total + a.vnd + a.usd)),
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
