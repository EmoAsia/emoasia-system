/**
 * Giao dịch tiền (`fin_txn`) — hàm thuần: đổi sang dạng cũ cho các màn đang đọc `Payment` / `SupplierPayment`,
 * số dư quỹ, sổ thu chi (lô trả gộp = 1 dòng), tạm ứng guide.
 */
import { addDays } from "../dates";
import type { ID, ISODate, Payment, SupplierPayment } from "../types";
import type { FinAccount, FinTxn, TxnKind } from "./types";

/** Tính vào số liệu: chưa huỷ và không còn chờ Kế toán xác nhận (D26 — tiền vào do sales / điều hành báo) */
export const isLive = (t: Pick<FinTxn, "voidedAt" | "needsConfirm">) => !t.voidedAt && !t.needsConfirm;
/** Tiền vào sales / điều hành đã báo, chờ Kế toán xác nhận tiền về */
export const isAwaitingConfirm = (t: Pick<FinTxn, "voidedAt" | "needsConfirm">) => !t.voidedAt && !!t.needsConfirm;
/** Quỹ trả trước NCC: tiền đang ở NCC, không cộng vào tiền công ty đang có */
export const isPrepaid = (a: Pick<FinAccount, "supplierId">) => !!a.supplierId;

/** Chiều tiền với quỹ: +1 vào quỹ, −1 ra khỏi quỹ, 0 = chuyển quỹ (2 chiều) / guide chi (không qua quỹ) */
export const TXN_SIGN: Record<TxnKind, 1 | -1 | 0> = {
  CUSTOMER_IN: 1, INCOME: 1, GUIDE_RETURN: 1, SUPPLIER_REFUND: 1,
  CUSTOMER_REFUND: -1, SUPPLIER_PAY: -1, EXPENSE: -1, GUIDE_ADVANCE: -1,
  TRANSFER: 0, GUIDE_SPEND: 0,
};

/** Tiền khách (đọc bởi invoice, công nợ, hoa hồng…) */
export const toPayments = (txns: FinTxn[]): Payment[] => asPayments(txns.filter(isLive));
/** Tiền khách đã báo trả, chờ Kế toán xác nhận (không gồm khoản Kế toán báo Chưa thấy tiền) */
export const waitingPayments = (txns: FinTxn[]): Payment[] => asPayments(txns.filter((t) => isAwaitingConfirm(t) && t.kind === "CUSTOMER_IN" && !t.flagNote));

function asPayments(txns: FinTxn[]): Payment[] {
  return txns
    .filter((t) => t.bookingId && (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND"))
    .map((t): Payment => ({
      id: t.id, bookingId: t.bookingId!, date: t.date, amount: t.amount, currency: t.currency, originalAmount: t.originalAmount, fxRate: t.fxRate,
      method: t.method, kind: t.kind === "CUSTOMER_REFUND" ? "REFUND" : (t.payKind ?? "BALANCE"), note: t.note, invoiceId: t.invoiceId, accountId: t.accountId, createdAt: t.createdAt,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Tiền đã trả cho dịch vụ (trả NCC từ quỹ + guide chi từ tạm ứng − NCC hoàn lại) */
export function toSupplierPayments(txns: FinTxn[]): SupplierPayment[] {
  return txns
    .filter((t) => isLive(t) && t.opsServiceId && (t.kind === "SUPPLIER_PAY" || t.kind === "GUIDE_SPEND" || t.kind === "SUPPLIER_REFUND"))
    .map((t): SupplierPayment => ({
      id: t.id, opsServiceId: t.opsServiceId!, date: t.date, amount: t.kind === "SUPPLIER_REFUND" ? -t.amount : t.amount, note: t.note,
      method: t.kind === "GUIDE_SPEND" ? t.method || "Guide chi" : t.kind === "SUPPLIER_REFUND" ? "NCC hoàn tiền" : t.method,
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
  if (!isLive(t)) return 0;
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
  /** Tiền khách sales báo, chờ Kế toán xác nhận — chưa tính vào thu / chi, quỹ */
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
  // Đề nghị / lô chỉ có 1 khoản: hiện như giao dịch thường (tên dịch vụ, không phải "Trả gộp 1 khoản")
  for (const [id, ts] of batches) rows.push(ts.length > 1 ? row(`batch:${id}`, ts) : row(ts[0].id, ts));
  return rows.sort((a, b) => b.date.localeCompare(a.date) || (b.txns[0].createdAt ?? "").localeCompare(a.txns[0].createdAt ?? ""));
}

function row(key: string, ts: FinTxn[]): LedgerRow {
  const t = ts[0];
  const live = ts.filter(isLive);
  const amount = (live.length ? live : ts).reduce((s, x) => s + x.amount, 0);
  return {
    key, date: t.date, kind: t.kind, accountId: t.accountId, toAccountId: t.toAccountId, amount, signed: TXN_SIGN[t.kind] * amount, txns: ts,
    batchId: ts.length > 1 ? t.batchId : undefined,
    bookingIds: [...new Set(ts.map((x) => x.bookingId).filter((x): x is ID => !!x))],
    voided: ts.every((x) => !!x.voidedAt),
    awaiting: live.length === 0 && ts.some(isAwaitingConfirm),
  };
}

/** Dòng sổ của một quỹ: tiền vào (+) / ra (−) theo tiền tệ quỹ, số dư sau dòng đó. 0 = không đổi số dư (đã huỷ, chờ xác nhận, trước ngày mở quỹ) */
export type FundRow<R> = R & { delta: number; balance: number };

/**
 * Sổ quỹ để đối sao kê: các dòng của quỹ trong kỳ, cũ → mới, kèm số dư luỹ kế; đầu kỳ + thu − chi = cuối kỳ = thẻ quỹ (`fundBalances`).
 * `rows`: mọi dòng của quỹ trong kỳ; `txns`: mọi giao dịch (để tính số dư đầu kỳ); không có `from` = từ ngày mở quỹ.
 */
export function fundLedger<R extends Pick<LedgerRow, "date" | "txns">>(rows: R[], txns: FinTxn[], a: FinAccount, usdRate: number, from?: ISODate, to?: ISODate) {
  // Quỹ mở sau kỳ đang xem: chưa có số dư nào
  const opening = a.openingDate && to && a.openingDate > to ? 0 : from ? fundBalances([a], txns, usdRate, addDays(from, -1))[0].balance : a.openingBalance;
  let balance = opening, inflow = 0, outflow = 0;
  const out = [...rows]
    .sort((x, y) => x.date.localeCompare(y.date) || (x.txns[0].createdAt ?? "").localeCompare(y.txns[0].createdAt ?? ""))
    .map((r): FundRow<R> => {
      const delta = r.txns.reduce((t, x) => t + effectOn(x, a, usdRate), 0);
      balance += delta;
      if (delta > 0) inflow += delta; else outflow -= delta;
      return { ...r, delta, balance };
    });
  return { opening, inflow, outflow, closing: balance, rows: out };
}

/** Tháng tính lãi lỗ của Chi / Thu khác: tháng ghi nhận nếu có, không thì tháng của ngày giao dịch */
export function plMonthOf(t: Pick<FinTxn, "date" | "recognizedMonth">): string {
  return t.recognizedMonth || t.date.slice(0, 7);
}

/** Chi / Thu khác gắn booking → cộng vào lãi tour; `awaiting` = tiền khách sales đã báo, Kế toán chưa xác nhận (bỏ khoản bị báo "Chưa thấy tiền") — VND */
export function bookingExtras(txns: FinTxn[], bookingId: ID): { cost: number; income: number; awaiting: number } {
  let cost = 0;
  let income = 0;
  let awaiting = 0;
  for (const t of txns) {
    if (t.bookingId !== bookingId) continue;
    if (t.kind === "CUSTOMER_IN" && isAwaitingConfirm(t) && !t.flagNote) awaiting += t.amount;
    if (!isLive(t)) continue;
    if (t.kind === "EXPENSE") cost += t.amount;
    else if (t.kind === "INCOME") income += t.amount;
  }
  return { cost, income, awaiting };
}

/** Số dư gom theo người giữ × (loại quỹ, tiền tệ) + tổng quy VND — như Dashboard sheet cũ */
export interface HolderBalance {
  /** undefined = quỹ chưa gán người giữ */
  holder?: string;
  /** khoá `${kind}|${currency}` → số dư theo tiền tệ quỹ */
  cells: Record<string, number>;
  /** Tổng quy VND (USD × tỷ giá) */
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

/** Tiền công ty đang có: các quỹ đang dùng, không gồm tiền trả trước ở NCC; `total` quy USD ra VND theo `usdRate` */
export function cashOnHand(accounts: FinAccount[], txns: FinTxn[], usdRate: number): { funds: number; vnd: number; usd: number; total: number } {
  const rows = fundBalances(accounts.filter((a) => a.active && !isPrepaid(a)), txns, usdRate);
  const of = (c: FinAccount["currency"]) => rows.filter((r) => r.account.currency === c).reduce((t, r) => t + r.balance, 0);
  const vnd = of("VND"), usd = of("USD");
  return { funds: rows.length, vnd, usd, total: vnd + usd * usdRate };
}
