/**
 * Kế toán & quyết toán tour (F1–F3) — hàm thuần, không đụng DB. Xem docs/SETTLEMENT.md.
 * Mọi số tiền là VND.
 */
import { serviceAmount } from "./finance";
import type {
  Booking, ID, ISODate, OpsService, Payment, ServiceCategory, SettlementSnapshot, SupplierPayment,
} from "./types";
import { supplierKey } from "./suppliers";

// ---------------- Kiểu dữ liệu ----------------

export const FIN_ACCOUNT_KINDS = ["CASH", "BANK", "GATEWAY", "POS", "PERSONAL"] as const;
export type FinAccountKind = (typeof FIN_ACCOUNT_KINDS)[number];

export interface FinAccount {
  id: ID;
  name: string;
  kind: FinAccountKind;
  currency: "VND" | "USD";
  /** TK kế toán khi xuất MISA */
  ledgerCode?: string;
  active: boolean;
  sort: number;
  note?: string;
}

export const GUIDE_LEDGER_KINDS = ["ADVANCE", "SPEND", "RETURN", "TOPUP"] as const;
export type GuideLedgerKind = (typeof GUIDE_LEDGER_KINDS)[number];

/** Sổ guide theo tour: ADVANCE công ty ứng · SPEND guide chi hộ · RETURN guide nộp lại · TOPUP công ty bù thêm */
export interface GuideLedgerEntry {
  id: ID;
  bookingId: ID;
  resourceId: ID;
  kind: GuideLedgerKind;
  amount: number;
  date: ISODate;
  accountId?: ID;
  opsServiceId?: ID;
  supplierPaymentId?: ID;
  receiptUrl?: string;
  note?: string;
  createdById?: ID;
  createdAt?: string;
}

export interface BudgetLine {
  category: ServiceCategory;
  description: string;
  supplierName?: string;
  amount: number;
}

export interface BookingBudget {
  id: ID;
  bookingId: ID;
  price: number;
  cost: number;
  lines: BudgetLine[];
  source: "SEND_TO_OPS" | "MIGRATION" | "MANUAL";
  createdById?: ID;
  createdAt?: string;
}

export const ADJUSTMENT_KINDS = ["EXTRA", "DISCOUNT", "CANCEL_FEE"] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

export interface BookingAdjustment {
  id: ID;
  bookingId: ID;
  kind: AdjustmentKind;
  amount: number;
  date: ISODate;
  reason: string;
  createdById?: ID;
}

export interface SalesInvoice {
  id: ID;
  bookingId: ID;
  invoiceNo: string;
  invoiceDate: ISODate;
  amount: number;
  vatRate: number;
  vatAmount: number;
  note?: string;
  createdById?: ID;
}

export interface FinPeriod {
  id: ID;
  /** YYYY-MM */
  month: string;
  lockedAt: string;
  lockedById?: ID;
  note?: string;
}

export const FIN_ENTRY_KINDS = ["OPENING", "TRANSFER", "OTHER_IN", "OTHER_OUT", "BANK_FEE"] as const;
export type FinEntryKind = (typeof FIN_ENTRY_KINDS)[number];

/** Bút toán quỹ ngoài booking. amount có dấu: + vào quỹ, − ra quỹ */
export interface FinEntry {
  id: ID;
  accountId: ID;
  date: ISODate;
  kind: FinEntryKind;
  amount: number;
  transferId?: ID;
  note?: string;
  createdById?: ID;
  /** Danh mục thu / chi (OTHER_IN / OTHER_OUT) — nhóm trên báo cáo KQKD + TK MISA */
  categoryId?: ID;
  /** Tháng hạch toán (YYYY-MM); trống = tháng của ngày chi */
  periodMonth?: string;
  /** Phân bổ đều cho N tháng từ tháng hạch toán (chi phí trả trước) */
  allocateMonths?: number;
  /** Đối tượng: trả cho / nhận từ ai */
  counterparty?: string;
  /** Số hoá đơn / chứng từ */
  docNo?: string;
  receiptUrl?: string;
  /** Phiếu chi sinh từ bảng lương HR (bấm "Đã trả lương") — sửa / xoá ở bảng lương */
  payrollId?: ID;
}

/** Khoá danh mục "Trả lương nhân viên" (NON_PL, TK 334) */
export const SALARY_PAY_KEY = "SALARY_PAY";

export const FIN_DIRECTIONS = ["IN", "OUT"] as const;
export type FinDirection = (typeof FIN_DIRECTIONS)[number];
/** Nhóm trên báo cáo kết quả kinh doanh. NON_PL = không vào lãi lỗ (trả lương đã hạch toán, nộp thuế, vốn, vay) */
export const PL_GROUPS = ["SELLING", "ADMIN", "FINANCE", "OTHER", "NON_PL"] as const;
export type PlGroup = (typeof PL_GROUPS)[number];

/** Danh mục thu / chi ngoài tour (chi phí công ty) */
export interface FinCategory {
  id: ID;
  name: string;
  direction: FinDirection;
  plGroup: PlGroup;
  /** TK Nợ (khoản chi) / TK Có (khoản thu) khi xuất MISA */
  ledgerCode?: string;
  /** Lương ghi tay: chỉ tính vào KQKD ở tháng chưa có bảng lương HR */
  isPayroll?: boolean;
  /** Danh mục hệ thống dùng trong code (SALARY_PAY = trả lương từ bảng lương HR) */
  systemKey?: string;
  active: boolean;
  sort: number;
  note?: string;
}

export interface FinStatement {
  id: ID;
  accountId: ID;
  date: ISODate;
  balance: number;
  note?: string;
}

// ---------------- Doanh thu / phí ----------------

/** Thu thêm − giảm giá (cộng vào giá bán). Phí huỷ tính riêng. */
export function adjustmentDelta(adjs: Pick<BookingAdjustment, "kind" | "amount">[]): number {
  return adjs.reduce((t, a) => t + (a.kind === "EXTRA" ? a.amount : a.kind === "DISCOUNT" ? -a.amount : 0), 0);
}

export function cancelFees(adjs: Pick<BookingAdjustment, "kind" | "amount">[]): number {
  return adjs.filter((a) => a.kind === "CANCEL_FEE").reduce((t, a) => t + a.amount, 0);
}

/** Phí thu tiền (cổng / ngân hàng / POS) */
export function paymentFees(payments: Pick<Payment, "fee">[]): number {
  return payments.reduce((t, p) => t + (p.fee || 0), 0);
}

// ---------------- Sổ guide ----------------

export interface GuideBalance {
  resourceId: ID;
  advance: number;
  topup: number;
  /** Tiền khách guide thu hộ */
  collected: number;
  spent: number;
  returned: number;
  /** Guide đang giữ của công ty (>0) / công ty còn nợ guide (<0) */
  balance: number;
}

export function guideBalances(ledger: GuideLedgerEntry[], payments: Pick<Payment, "collectedByResourceId" | "amount" | "kind">[]): GuideBalance[] {
  const m = new Map<ID, GuideBalance>();
  const get = (id: ID) => {
    if (!m.has(id)) m.set(id, { resourceId: id, advance: 0, topup: 0, collected: 0, spent: 0, returned: 0, balance: 0 });
    return m.get(id)!;
  };
  for (const e of ledger) {
    const g = get(e.resourceId);
    if (e.kind === "ADVANCE") g.advance += e.amount;
    else if (e.kind === "TOPUP") g.topup += e.amount;
    else if (e.kind === "SPEND") g.spent += e.amount;
    else g.returned += e.amount;
  }
  for (const p of payments) {
    if (!p.collectedByResourceId) continue;
    get(p.collectedByResourceId).collected += p.kind === "REFUND" ? -p.amount : p.amount;
  }
  for (const g of m.values()) g.balance = g.advance + g.topup + g.collected - g.spent - g.returned;
  return [...m.values()];
}

// ---------------- Quyết toán ----------------

export interface CategoryCompare {
  category: ServiceCategory;
  budget: number;
  actual: number;
  diff: number;
}

export interface SettlementFigures {
  basePrice: number;
  extras: number;
  discounts: number;
  cancelFees: number;
  /** Doanh thu thực tế: huỷ → chỉ phí huỷ khách chịu */
  revenue: number;
  cost: number;
  fees: number;
  profit: number;
  marginPct: number | null;
  paid: number;
  /** Còn phải thu (>0) / phải hoàn khách (<0) */
  receivable: number;
  supplierPaid: number;
  supplierDue: number;
  budget?: { price: number; cost: number; profit: number };
  byCategory: CategoryCompare[];
  guides: GuideBalance[];
}

export function settlementFigures(input: {
  booking: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare" | "status">;
  services: OpsService[];
  payments: Payment[];
  supplierPayments: SupplierPayment[];
  adjustments: BookingAdjustment[];
  ledger: GuideLedgerEntry[];
  budget?: BookingBudget;
}): SettlementFigures {
  const { booking: b, services, payments, adjustments, ledger, budget } = input;
  const basePrice = (b.landTourVN || 0) + (b.landTourIntl || 0) + (b.airfare || 0);
  const extras = adjustments.filter((a) => a.kind === "EXTRA").reduce((t, a) => t + a.amount, 0);
  const discounts = adjustments.filter((a) => a.kind === "DISCOUNT").reduce((t, a) => t + a.amount, 0);
  const cf = cancelFees(adjustments);
  const cancelled = b.status === "CANCELLED";
  const revenue = cancelled ? cf : basePrice + extras - discounts + cf;
  const live = services.filter((s) => s.status !== "CANCELLED" || s.category === "CANCELLATION");
  const cost = live.reduce((t, s) => t + serviceAmount(s), 0);
  const fees = paymentFees(payments);
  const profit = revenue - cost - fees;
  const paid = payments.reduce((t, p) => t + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
  const ids = new Set(services.map((s) => s.id));
  const supplierPaid = input.supplierPayments.filter((p) => ids.has(p.opsServiceId)).reduce((t, p) => t + p.amount, 0);

  const cats = new Map<ServiceCategory, CategoryCompare>();
  const cat = (c: ServiceCategory) => {
    if (!cats.has(c)) cats.set(c, { category: c, budget: 0, actual: 0, diff: 0 });
    return cats.get(c)!;
  };
  for (const l of budget?.lines ?? []) cat(l.category).budget += l.amount;
  for (const s of live) cat(s.category).actual += serviceAmount(s);
  for (const c of cats.values()) c.diff = c.actual - c.budget;

  return {
    basePrice, extras, discounts, cancelFees: cf, revenue, cost, fees, profit,
    marginPct: revenue > 0 ? (profit / revenue) * 100 : null,
    paid,
    receivable: revenue - paid,
    supplierPaid,
    supplierDue: cost - supplierPaid,
    budget: budget ? { price: budget.price, cost: budget.cost, profit: budget.price - budget.cost } : undefined,
    byCategory: [...cats.values()].sort((a, x) => Math.abs(x.actual) + Math.abs(x.budget) - (Math.abs(a.actual) + Math.abs(a.budget))),
    guides: guideBalances(ledger, payments),
  };
}

export interface SettlementCheck {
  key: string;
  ok: boolean;
  label: string;
  /** Chặn gửi duyệt (true) hay chỉ cảnh báo */
  blocking: boolean;
}

/** Điều kiện gửi quyết toán */
export function settlementChecks(
  b: Pick<Booking, "endDate" | "opsStatus" | "status">,
  f: SettlementFigures,
  services: Pick<OpsService, "description" | "status" | "vat" | "invoiceNo">[],
  today: ISODate,
  importCostDescription: string,
): SettlementCheck[] {
  const cancelled = b.status === "CANCELLED";
  const guidesOpen = f.guides.filter((g) => Math.abs(g.balance) >= 1);
  const vatMissing = services.filter((s) => s.status !== "CANCELLED" && s.vat === "VAT" && !s.invoiceNo).length;
  return [
    { key: "ended", ok: cancelled || b.endDate < today, label: "Tour đã kết thúc", blocking: true },
    { key: "ops", ok: cancelled || b.opsStatus === "COMPLETED", label: "Điều hành đã xác nhận Điều xong", blocking: true },
    { key: "import", ok: !services.some((s) => s.description === importCostDescription), label: "Không còn dòng \"Chi phí chuẩn (import)\" — chi phí đã chi tiết", blocking: true },
    { key: "guide", ok: guidesOpen.length === 0, label: guidesOpen.length ? `Sổ guide chưa về 0 (${guidesOpen.length} guide)` : "Sổ guide đã về 0", blocking: true },
    { key: "paid", ok: Math.abs(f.receivable) < 1, label: f.receivable >= 1 ? "Khách còn nợ — ghi thu hoặc giảm giá" : f.receivable <= -1 ? "Khách trả thừa — ghi hoàn tiền hoặc thu thêm" : "Khách đã thanh toán đủ", blocking: false },
    { key: "supplier", ok: Math.abs(f.supplierDue) < 1, label: Math.abs(f.supplierDue) < 1 ? "Đã trả đủ NCC" : "Còn công nợ NCC (vẫn duyệt được, theo dõi ở Phải trả NCC)", blocking: false },
    { key: "vat", ok: vatMissing === 0, label: vatMissing ? `${vatMissing} dịch vụ có VAT chưa nhận hoá đơn` : "Hoá đơn NCC đầy đủ", blocking: false },
  ];
}

export function canSubmitSettlement(checks: SettlementCheck[]): boolean {
  return checks.every((c) => c.ok || !c.blocking);
}

export function settlementSnapshot(f: SettlementFigures, now: string): SettlementSnapshot {
  return {
    approvedAt: now,
    revenue: f.revenue,
    cost: f.cost,
    fees: f.fees,
    profit: f.profit,
    budgetCost: f.budget?.cost,
    budgetProfit: f.budget?.profit,
  };
}

/** Booking đã quyết toán (khoá) — chỉ có hiệu lực khi bật features.settlement */
export function isSettled(b: Pick<Booking, "settlementStatus">): boolean {
  return b.settlementStatus === "APPROVED";
}

// ---------------- Kỳ kế toán ----------------

export const monthOf = (d: ISODate) => d.slice(0, 7);

export function isPeriodLocked(periods: Pick<FinPeriod, "month">[], date: ISODate | undefined): boolean {
  if (!date) return false;
  const m = monthOf(date);
  return periods.some((p) => p.month === m);
}

/** Ngày ghi nhận doanh thu/giá vốn: ngày kết thúc tour (chờ kế toán xác nhận — docs/SETTLEMENT.md) */
export const recognitionDate = (b: Pick<Booking, "endDate">) => b.endDate;

// ---------------- Sổ quỹ ----------------

export interface CashLine {
  date: ISODate;
  accountId?: ID;
  /** + vào quỹ, − ra quỹ */
  amount: number;
  kind: "PAYMENT" | "PAYMENT_FEE" | "REFUND" | "SUPPLIER" | "GUIDE_ADVANCE" | "GUIDE_RETURN" | "GUIDE_TOPUP" | FinEntryKind;
  description: string;
  bookingId?: ID;
  ref?: string;
}

/**
 * Mọi dòng tiền vào/ra quỹ. Tiền guide thu hộ không vào quỹ cho tới khi guide nộp lại (RETURN).
 * accountId undefined = chưa phân quỹ (dữ liệu cũ).
 */
export function cashLines(input: {
  payments: Payment[];
  supplierPayments: SupplierPayment[];
  ledger: GuideLedgerEntry[];
  entries: FinEntry[];
  bookingCode: (id: ID) => string;
  serviceBooking: (serviceId: ID) => { bookingId: ID; label: string } | undefined;
  guideName: (id: ID) => string;
}): CashLine[] {
  const out: CashLine[] = [];
  for (const p of input.payments) {
    if (p.collectedByResourceId) continue;
    const code = input.bookingCode(p.bookingId);
    if (p.kind === "REFUND") {
      out.push({ date: p.date, accountId: p.accountId, amount: -p.amount, kind: "REFUND", description: `Hoàn tiền khách ${code}`, bookingId: p.bookingId, ref: p.id });
    } else {
      out.push({ date: p.date, accountId: p.accountId, amount: p.amount, kind: "PAYMENT", description: `Thu khách ${code}`, bookingId: p.bookingId, ref: p.id });
    }
    if (p.fee) out.push({ date: p.date, accountId: p.accountId, amount: -p.fee, kind: "PAYMENT_FEE", description: `Phí thu tiền ${code}`, bookingId: p.bookingId, ref: p.id });
  }
  const guidePaid = new Set(input.ledger.map((e) => e.supplierPaymentId).filter(Boolean));
  for (const sp of input.supplierPayments) {
    if (guidePaid.has(sp.id)) continue; // guide chi bằng tiền tạm ứng — đã ra quỹ lúc ứng
    const sv = input.serviceBooking(sp.opsServiceId);
    out.push({ date: sp.date, accountId: sp.accountId, amount: -sp.amount, kind: "SUPPLIER", description: `Trả NCC ${sv?.label ?? ""}`.trim(), bookingId: sv?.bookingId, ref: sp.id });
  }
  for (const e of input.ledger) {
    const who = input.guideName(e.resourceId);
    const code = input.bookingCode(e.bookingId);
    if (e.kind === "ADVANCE") out.push({ date: e.date, accountId: e.accountId, amount: -e.amount, kind: "GUIDE_ADVANCE", description: `Tạm ứng guide ${who} · ${code}`, bookingId: e.bookingId, ref: e.id });
    else if (e.kind === "TOPUP") out.push({ date: e.date, accountId: e.accountId, amount: -e.amount, kind: "GUIDE_TOPUP", description: `Trả thêm guide ${who} · ${code}`, bookingId: e.bookingId, ref: e.id });
    else if (e.kind === "RETURN") out.push({ date: e.date, accountId: e.accountId, amount: e.amount, kind: "GUIDE_RETURN", description: `Guide ${who} nộp lại · ${code}`, bookingId: e.bookingId, ref: e.id });
  }
  for (const e of input.entries) out.push({ date: e.date, accountId: e.accountId, amount: e.amount, kind: e.kind, description: e.note ?? "", ref: e.id });
  return out.sort((a, x) => (a.date < x.date ? -1 : a.date > x.date ? 1 : 0));
}

export interface CashbookRow extends CashLine {
  balance: number;
}

/** Sổ quỹ 1 tài khoản trong khoảng [from, to]: số dư đầu kỳ, các dòng có số dư luỹ kế, số dư cuối kỳ */
export function cashbook(lines: CashLine[], accountId: ID | null, from: ISODate, to: ISODate) {
  const mine = lines.filter((l) => (accountId === null ? !l.accountId : l.accountId === accountId));
  const opening = mine.filter((l) => l.date < from).reduce((t, l) => t + l.amount, 0);
  let bal = opening;
  const rows: CashbookRow[] = mine.filter((l) => l.date >= from && l.date <= to).map((l) => ({ ...l, balance: (bal += l.amount) }));
  const inflow = rows.filter((r) => r.amount > 0).reduce((t, r) => t + r.amount, 0);
  const outflow = rows.filter((r) => r.amount < 0).reduce((t, r) => t - r.amount, 0);
  return { opening, rows, inflow, outflow, closing: bal };
}

export function balanceAt(lines: CashLine[], accountId: ID, date: ISODate): number {
  return lines.filter((l) => l.accountId === accountId && l.date <= date).reduce((t, l) => t + l.amount, 0);
}

// ---------------- Báo cáo tháng ----------------

export interface MonthlyRow {
  bookingId: ID;
  code: string;
  customerName: string;
  salesId: ID;
  endDate: ISODate;
  domestic: boolean;
  revenue: number;
  cost: number;
  fees: number;
  profit: number;
  settled: boolean;
}

export interface MonthlyReport {
  month: string;
  rows: MonthlyRow[];
  revenue: number;
  cost: number;
  fees: number;
  profit: number;
  settledCount: number;
  /** Tiền khách trả trước cho tour chưa ghi nhận (ngày ghi nhận sau cuối tháng) */
  prepaid: number;
}

export function monthlyReport(
  month: string,
  items: { booking: Booking; figures: Pick<SettlementFigures, "revenue" | "cost" | "fees" | "profit" | "paid"> }[],
): MonthlyReport {
  const end = `${month}-31`;
  const rows: MonthlyRow[] = items
    .filter((x) => monthOf(recognitionDate(x.booking)) === month)
    .map(({ booking: b, figures: f }) => {
      // Đã duyệt → dùng số chốt
      const s = b.settlementStatus === "APPROVED" && !b.settlementLegacy ? b.settlementSnapshot : undefined;
      return {
        bookingId: b.id, code: b.code, customerName: b.customerName, salesId: b.salesId, endDate: b.endDate,
        domestic: (b.landTourIntl || 0) === 0,
        revenue: s?.revenue ?? f.revenue, cost: s?.cost ?? f.cost, fees: s?.fees ?? f.fees, profit: s?.profit ?? f.profit,
        settled: b.settlementStatus === "APPROVED",
      };
    })
    .sort((a, x) => (a.endDate < x.endDate ? -1 : 1));
  const sum = (k: "revenue" | "cost" | "fees" | "profit") => rows.reduce((t, r) => t + r[k], 0);
  const prepaid = items
    .filter((x) => recognitionDate(x.booking) > end && x.booking.status !== "CANCELLED")
    .reduce((t, x) => t + Math.max(0, x.figures.paid), 0);
  return { month, rows, revenue: sum("revenue"), cost: sum("cost"), fees: sum("fees"), profit: sum("profit"), settledCount: rows.filter((r) => r.settled).length, prepaid };
}

// ---------------- Đối chiếu công nợ NCC ----------------

export interface SupplierRecon {
  key: string;
  name: string;
  services: number;
  /** Phát sinh trong kỳ (theo ngày dịch vụ, không có ngày → ngày kết thúc tour) */
  incurred: number;
  paidInPeriod: number;
  /** Luỹ kế tới cuối kỳ */
  totalCost: number;
  totalPaid: number;
  balance: number;
  vatServices: number;
  missingInvoices: number;
}

export function supplierReconciliation(
  month: string,
  services: (OpsService & { bookingEndDate: ISODate })[],
  supplierPayments: SupplierPayment[],
): SupplierRecon[] {
  const end = `${month}-31`;
  const m = new Map<string, SupplierRecon & { names: Map<string, number> }>();
  const byService = new Map<ID, SupplierPayment[]>();
  for (const p of supplierPayments) byService.set(p.opsServiceId, [...(byService.get(p.opsServiceId) ?? []), p]);
  for (const s of services) {
    if (s.status === "CANCELLED" && s.category !== "CANCELLATION") continue;
    const name = s.supplierName?.trim() || "(Chưa ghi NCC)";
    const key = supplierKey(name) || "unknown";
    const r = m.get(key) ?? { key, name, services: 0, incurred: 0, paidInPeriod: 0, totalCost: 0, totalPaid: 0, balance: 0, vatServices: 0, missingInvoices: 0, names: new Map() };
    r.names.set(name, (r.names.get(name) ?? 0) + 1);
    const d = s.date ?? s.bookingEndDate;
    const amt = serviceAmount(s);
    const pays = byService.get(s.id) ?? [];
    if (d <= end) {
      r.totalCost += amt;
      if (monthOf(d) === month) {
        r.incurred += amt;
        r.services++;
        if (s.vat === "VAT") {
          r.vatServices++;
          if (!s.invoiceNo) r.missingInvoices++;
        }
      }
    }
    for (const p of pays) {
      if (p.date <= end) r.totalPaid += p.amount;
      if (monthOf(p.date) === month) r.paidInPeriod += p.amount;
    }
    m.set(key, r);
  }
  return [...m.values()]
    .map(({ names, ...r }) => ({ ...r, name: [...names.entries()].sort((a, x) => x[1] - a[1])[0][0], balance: r.totalCost - r.totalPaid }))
    .filter((r) => r.incurred || r.paidInPeriod || Math.abs(r.balance) >= 1)
    .sort((a, x) => x.balance - a.balance);
}

// ---------------- Hoá đơn (F3) ----------------

/** Tách VAT từ tổng thanh toán (giá đã gồm thuế) */
export function vatFromGross(gross: number, rate: number): number {
  return Math.round((gross * rate) / (100 + rate));
}

export type InvoiceState = "NOT_REQUIRED" | "UNKNOWN" | "PENDING" | "ISSUED";

export function invoiceState(b: Pick<Booking, "vatRequired">, invoices: Pick<SalesInvoice, "id">[]): InvoiceState {
  if (invoices.length) return "ISSUED";
  if (b.vatRequired === false) return "NOT_REQUIRED";
  if (b.vatRequired === true) return "PENDING";
  return "UNKNOWN";
}
