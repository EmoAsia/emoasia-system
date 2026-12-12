/**
 * Giao dịch tiền (`fin_txn`) — hàm thuần: đổi sang dạng cũ cho các màn đang đọc `Payment` / `SupplierPayment`,
 * số dư quỹ, sổ thu chi (lô trả gộp = 1 dòng), tạm ứng guide.
 */
import type { ID, ISODate, Payment, SupplierPayment } from "../types";
import type { FinAccount, FinTxn, TxnKind } from "./types";

export const isLive = (t: Pick<FinTxn, "voidedAt">) => !t.voidedAt;

/**
 * Khoản chi phải Kế toán duyệt trước khi tính (khi người ngoài Kế toán / Quản lý ghi): trả NCC, chi công ty, tạm ứng guide.
 * Chưa duyệt = đề nghị chi: chưa trừ quỹ, chưa tính "Đã trả" / công nợ NCC / lãi tour. Các loại khác (tiền khách, guide chi…)
 * vẫn tính ngay, Kế toán xác nhận sau.
 */
export const APPROVAL_KINDS: readonly TxnKind[] = ["SUPPLIER_PAY", "EXPENSE", "GUIDE_ADVANCE"];

/** Đề nghị chi đang chờ Kế toán duyệt */
export const awaitsApproval = (t: Pick<FinTxn, "kind" | "needsConfirm" | "voidedAt">) => !t.voidedAt && !!t.needsConfirm && APPROVAL_KINDS.includes(t.kind);

/** Giao dịch được tính vào số liệu (quỹ, đã trả, công nợ, lãi): chưa huỷ và không phải đề nghị chi chờ duyệt */
export const isCounted = (t: Pick<FinTxn, "kind" | "needsConfirm" | "voidedAt">) => isLive(t) && !awaitsApproval(t);

/** Chiều tiền với quỹ: +1 vào quỹ, −1 ra khỏi quỹ, 0 = chuyển quỹ (2 chiều) / guide chi (không qua quỹ) */
export const TXN_SIGN: Record<TxnKind, 1 | -1 | 0> = {
  CUSTOMER_IN: 1, INCOME: 1, GUIDE_RETURN: 1,
  CUSTOMER_REFUND: -1, SUPPLIER_PAY: -1, EXPENSE: -1, GUIDE_ADVANCE: -1,
  TRANSFER: 0, GUIDE_SPEND: 0,
};

/** Tiền khách (đọc bởi invoice, công nợ, hoa hồng…) */
export function toPayments(txns: FinTxn[]): Payment[] {
  return txns
    .filter((t) => isLive(t) && t.bookingId && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"))
    .map((t): Payment => ({
      id: t.id, bookingId: t.bookingId!, date: t.date, amount: t.amount, currency: t.currency, originalAmount: t.originalAmount, fxRate: t.fxRate,
      method: t.method, kind: t.kind === "CUSTOMER_REFUND" ? "REFUND" : (t.payKind ?? "BALANCE"), note: t.note, invoiceId: t.invoiceId, accountId: t.accountId, createdAt: t.createdAt,
      needsConfirm: t.needsConfirm || undefined, flagNote: t.flagNote || undefined,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Tiền đã trả cho dịch vụ (trả NCC từ quỹ + guide chi từ tạm ứng) — bỏ đề nghị chi chờ duyệt */
export function toSupplierPayments(txns: FinTxn[]): SupplierPayment[] {
  return toSvcPayments(txns.filter(isCounted));
}

/** Đề nghị trả NCC đang chờ Kế toán duyệt (chưa tính "Đã trả", nhưng không cho ghi trả trùng) */
export function toPendingSupplierPayments(txns: FinTxn[]): SupplierPayment[] {
  return toSvcPayments(txns.filter(awaitsApproval));
}

/** Đã trả + đang đề nghị chờ duyệt — dùng để tính phần còn ghi trả được (không trả trùng) */
export function toRequestedSupplierPayments(txns: FinTxn[]): SupplierPayment[] {
  return toSvcPayments(txns);
}

function toSvcPayments(txns: FinTxn[]): SupplierPayment[] {
  return txns
    .filter((t) => isLive(t) && t.opsServiceId && (t.kind === "SUPPLIER_PAY" || t.kind === "GUIDE_SPEND"))
    .map((t): SupplierPayment => ({
      id: t.id, opsServiceId: t.opsServiceId!, date: t.date, amount: t.amount, note: t.note, method: t.kind === "GUIDE_SPEND" ? t.method || "Guide chi" : t.method,
      batchId: t.batchId, createdById: t.createdById, accountId: t.accountId, byGuide: t.kind === "GUIDE_SPEND" || undefined,
    }));
}

/** Giá trị giao dịch theo tiền tệ của quỹ */
export function inAccountCurrency(t: Pick<FinTxn, "amount" | "currency" | "originalAmount" | "fxRate">, a: Pick<FinAccount, "currency">, usdRate: number): number {
  if (a.currency === "VND") return t.amount;
  if (t.currency === "USD" && t.originalAmount) return t.originalAmount;
  return t.amount / (t.fxRate || usdRate || 1);
}

/** Ảnh hưởng của giao dịch lên số dư một quỹ (theo tiền tệ quỹ) */
export function effectOn(t: FinTxn, a: FinAccount, usdRate: number): number {
  if (!isCounted(t)) return 0;
  if (a.openingDate && t.date < a.openingDate) return 0;
  const v = inAccountCurrency(t, a, usdRate);
  if (t.kind === "TRANSFER") return t.accountId === a.id ? -v : t.toAccountId === a.id ? v : 0;
  if (t.accountId !== a.id) return 0;
  return TXN_SIGN[t.kind] * v;
}

export interface FundBalance {
  account: FinAccount;
  opening: number;
  inflow: number;
  outflow: number;
  balance: number;
}

/** Số dư quỹ tới hết ngày `asOf` (mặc định: tất cả) */
export function fundBalances(accounts: FinAccount[], txns: FinTxn[], usdRate: number, asOf?: ISODate): FundBalance[] {
  return accounts.map((a) => {
    let inflow = 0;
    let outflow = 0;
    for (const t of txns) {
      if (asOf && t.date > asOf) continue;
      const e = effectOn(t, a, usdRate);
      if (e > 0) inflow += e;
      else outflow -= e;
    }
    return { account: a, opening: a.openingBalance, inflow, outflow, balance: a.openingBalance + inflow - outflow };
  });
}

/** Một dòng sổ thu chi — lô trả NCC gộp gom thành 1 dòng */
export interface LedgerRow {
  key: string;
  date: ISODate;
  kind: TxnKind;
  accountId?: ID;
  toAccountId?: ID;
  /** VND: thu dương, chi âm, chuyển quỹ / guide chi = số tiền (không dấu) */
  amount: number;
  signed: number;
  txns: FinTxn[];
  batchId?: ID;
  bookingIds: ID[];
  voided: boolean;
  /** Đề nghị chi chờ Kế toán duyệt — chưa tính vào thu / chi */
  awaiting: boolean;
}

export function ledgerRows(txns: FinTxn[]): LedgerRow[] {
  const batches = new Map<string, FinTxn[]>();
  const rows: LedgerRow[] = [];
  for (const t of txns) {
    if (t.batchId && t.kind === "SUPPLIER_PAY") {
      batches.set(t.batchId, [...(batches.get(t.batchId) ?? []), t]);
      continue;
    }
    rows.push(row(t.id, [t]));
  }
  for (const [id, ts] of batches) rows.push(row(`batch:${id}`, ts));
  return rows.sort((a, b) => b.date.localeCompare(a.date) || (b.txns[0].createdAt ?? "").localeCompare(a.txns[0].createdAt ?? ""));
}

function row(key: string, ts: FinTxn[]): LedgerRow {
  const t = ts[0];
  const live = ts.filter(isLive);
  const amount = (live.length ? live : ts).reduce((s, x) => s + x.amount, 0);
  return {
    key, date: t.date, kind: t.kind, accountId: t.accountId, toAccountId: t.toAccountId, amount, signed: TXN_SIGN[t.kind] * amount, txns: ts,
    batchId: ts.length > 1 || key.startsWith("batch:") ? t.batchId : undefined,
    bookingIds: [...new Set(ts.map((x) => x.bookingId).filter((x): x is ID => !!x))],
    voided: live.length === 0,
    awaiting: live.length > 0 && live.every(awaitsApproval),
  };
}

export interface GuideAdvance {
  resourceId: ID;
  bookingId?: ID;
  advance: number;
  spend: number;
  returned: number;
  /** Guide còn giữ (chưa chi / chưa hoàn ứng) */
  outstanding: number;
}

/** Tạm ứng guide theo (guide, booking) */
export function guideAdvances(txns: FinTxn[]): GuideAdvance[] {
  const m = new Map<string, GuideAdvance>();
  for (const t of txns) {
    if (!isCounted(t) || !t.resourceId || !(t.kind === "GUIDE_ADVANCE" || t.kind === "GUIDE_SPEND" || t.kind === "GUIDE_RETURN")) continue;
    const k = `${t.resourceId}|${t.bookingId ?? ""}`;
    const g = m.get(k) ?? { resourceId: t.resourceId, bookingId: t.bookingId, advance: 0, spend: 0, returned: 0, outstanding: 0 };
    if (t.kind === "GUIDE_ADVANCE") g.advance += t.amount;
    else if (t.kind === "GUIDE_SPEND") g.spend += t.amount;
    else g.returned += t.amount;
    g.outstanding = g.advance - g.spend - g.returned;
    m.set(k, g);
  }
  return [...m.values()];
}

/** Tiền guide còn giữ của một booking */
export function guideOutstanding(txns: FinTxn[], bookingId: ID): number {
  return guideAdvances(txns).filter((g) => g.bookingId === bookingId).reduce((t, g) => t + g.outstanding, 0);
}

/** Tháng tính lãi lỗ của Chi / Thu khác: tháng ghi nhận nếu có, không thì tháng của ngày giao dịch */
export function plMonthOf(t: Pick<FinTxn, "date" | "recognizedMonth">): string {
  return t.recognizedMonth || t.date.slice(0, 7);
}

/** Chi / Thu khác gắn booking → cộng vào lãi tour (VND) */
export function bookingExtras(txns: FinTxn[], bookingId: ID): { cost: number; income: number } {
  let cost = 0;
  let income = 0;
  for (const t of txns) {
    if (!isCounted(t) || t.bookingId !== bookingId) continue;
    if (t.kind === "EXPENSE") cost += t.amount;
    else if (t.kind === "INCOME") income += t.amount;
  }
  return { cost, income };
}

/** Số dư gom theo người giữ × (loại quỹ, tiền tệ) + tổng quy VND — như Dashboard sheet cũ */
export interface HolderBalance {
  /** undefined = quỹ chưa gán người giữ */
  holder?: string;
  /** khoá `${kind}|${currency}` → số dư theo tiền tệ quỹ */
  cells: Record<string, number>;
  /** Tổng quy VND (USD × tỉ giá) */
  totalVnd: number;
}

export function balancesByHolder(rows: Pick<FundBalance, "account" | "balance">[], usdRate: number): { columns: { kind: FinAccount["kind"]; currency: FinAccount["currency"] }[]; rows: HolderBalance[]; total: HolderBalance } {
  const colKeys: string[] = [];
  const by = new Map<string, HolderBalance>();
  const total: HolderBalance = { cells: {}, totalVnd: 0 };
  for (const r of rows) {
    const key = `${r.account.kind}|${r.account.currency}`;
    if (!colKeys.includes(key)) colKeys.push(key);
    const h = r.account.holder ?? "";
    const cur = by.get(h) ?? { holder: r.account.holder, cells: {}, totalVnd: 0 };
    const vnd = r.account.currency === "USD" ? r.balance * usdRate : r.balance;
    cur.cells[key] = (cur.cells[key] ?? 0) + r.balance;
    cur.totalVnd += vnd;
    total.cells[key] = (total.cells[key] ?? 0) + r.balance;
    total.totalVnd += vnd;
    by.set(h, cur);
  }
  const order = ["CASH", "BANK", "GATEWAY", "POS", "PERSONAL"];
  colKeys.sort((a, b) => {
    const [ka, ca] = a.split("|");
    const [kb, cb] = b.split("|");
    return order.indexOf(ka) - order.indexOf(kb) || ca.localeCompare(cb);
  });
  const named = [...by.entries()].filter(([k]) => k).map(([, v]) => v);
  const rest = by.get("");
  return {
    columns: colKeys.map((k) => ({ kind: k.split("|")[0] as FinAccount["kind"], currency: k.split("|")[1] as FinAccount["currency"] })),
    rows: rest ? [...named, rest] : named,
    total,
  };
}
