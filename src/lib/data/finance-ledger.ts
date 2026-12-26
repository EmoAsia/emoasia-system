import "server-only";
import { TXN_KIND_LABEL } from "../domain/labels";
import { monthEnd } from "../domain/finance/reports";
import { fundLedger, isLive, ledgerRows, type FundRow, type LedgerRow } from "../domain/finance/txn";
import { parseMonth } from "../domain/period";
import { TXN_KINDS, type FinAccount, type FinTxn, type TxnKind } from "../domain/finance/types";
import { textMatcher } from "../search-text";
import type { CoreDB as DB } from "./repo";

export interface LedgerFilter {
  /** YYYY-MM, "all" = mọi tháng */
  month: string;
  /** "none" = giao dịch chưa ghi quỹ */
  accountId?: string;
  /** Người giữ quỹ (giao dịch vào / ra một quỹ của người này) */
  holder?: string;
  kind?: TxnKind;
  q?: string;
  /** Chỉ Chi / Thu khác chưa có hoá đơn */
  noInvoice?: boolean;
  /** Hiện cả giao dịch đã huỷ */
  voided?: boolean;
}

/** Tiền thật vào / ra mà chưa ghi quỹ (guide chi từ tạm ứng, khoản đang chờ xác nhận thì chưa có quỹ là đúng) */
export const noFund = (t: FinTxn) => isLive(t) && !t.accountId && t.kind !== "GUIDE_SPEND" && !(t.kind === "CUSTOMER_IN" && t.resourceId);
/** Chi / thu công ty (cần hoá đơn, chứng từ); trả lương có bảng lương làm chứng từ */
export const isCompanyTxn = (t: Pick<FinTxn, "kind" | "payrollId">) => (t.kind === "EXPENSE" || t.kind === "INCOME") && !t.payrollId;

export function parseLedgerFilter(sp: Record<string, string | string[] | undefined>, thisMonth: string): LedgerFilter {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined)) || undefined;
  const m = one("m");
  const kind = one("kind");
  return {
    month: m === "all" ? m : parseMonth(m, thisMonth),
    accountId: one("acc"),
    holder: one("holder"),
    kind: TXN_KINDS.includes(kind as TxnKind) ? (kind as TxnKind) : undefined,
    q: one("q")?.trim() || undefined,
    voided: one("voided") === "1",
    noInvoice: one("inv") === "missing",
  };
}

/** Dòng sổ thu chi kèm chữ hiển thị (dùng chung cho màn hình và file Excel) */
export interface LedgerView extends LedgerRow {
  kindLabel: string;
  fund: string;
  content: string;
  bookings: { id: string; no: string; code: string; customer: string }[];
  by?: string;
  /** Danh mục thu chi; người trả / nhận (NCC, guide, khách, đối tượng) — cột riêng trong Excel */
  category?: string;
  party?: string;
  /** Lô trả gộp: từng khoản (`live` = còn hiệu lực) */
  parts: { id: string; bookingNo?: string; customer?: string; text: string; amount: number; live: boolean }[];
}

const dotted = (n: number) => Math.round(n).toLocaleString("vi-VN");

export function ledgerView(d: DB, f: LedgerFilter): LedgerView[] {
  const fund = new Map(d.finAccounts.map((a) => [a.id, a.name]));
  const cat = new Map(d.finCategories.map((c) => [c.id, c.name]));
  const bk = new Map(d.bookings.map((b) => [b.id, b]));
  const sv = new Map(d.services.map((s) => [s.id, s]));
  const res = new Map(d.resources.map((r) => [r.id, r.name]));
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const held = f.holder ? new Set(d.finAccounts.filter((a) => a.holder === f.holder).map((a) => a.id)) : undefined;
  const txns = d.finTxns.filter(
    (t) => (f.voided || !t.voidedAt) && (f.month === "all" || t.date.startsWith(f.month)) && (!f.accountId || (f.accountId === "none" ? noFund(t) : t.accountId === f.accountId || t.toAccountId === f.accountId)) && (!f.kind || t.kind === f.kind) && (!held || held.has(t.accountId ?? "") || held.has(t.toAccountId ?? ""))
      && (!f.noInvoice || (isCompanyTxn(t) && !t.hasInvoice)),
  );
  const svcText = (id?: string) => {
    const s = id ? sv.get(id) : undefined;
    return s ? `${s.supplierName ? `${s.supplierName} · ` : ""}${s.description}` : "";
  };
  const rows = ledgerRows(txns).map((r): LedgerView => {
    const t = r.txns[0];
    const bookings = r.bookingIds.map((id) => bk.get(id)).filter((b) => !!b).map((b) => ({ id: b!.id, no: b!.bookingNo, code: b!.code, customer: b!.customerName }));
    const names = [...new Set(r.txns.map((x) => sv.get(x.opsServiceId ?? "")?.supplierName).filter(Boolean))].join(", ");
    const bits: string[] = [];
    if (t.categoryId) bits.push(cat.get(t.categoryId) ?? "");
    if (t.resourceId) bits.push(res.get(t.resourceId) ?? "Guide");
    if (r.batchId) bits.push(`Trả gộp ${r.txns.length} khoản${names ? ` · ${names}` : ""}`);
    else if (t.opsServiceId) bits.push(svcText(t.opsServiceId));
    if (t.currency === "USD" && t.originalAmount && !r.batchId) bits.push(`${Number(t.originalAmount).toLocaleString("en-US")} USD × ${Number(t.fxRate ?? 0).toLocaleString("vi-VN")}`);
    if (t.recognizedMonth && t.recognizedMonth !== t.date.slice(0, 7)) bits.push(`Ghi nhận ${t.recognizedMonth.slice(5)}/${t.recognizedMonth.slice(0, 4)}`);
    if (isCompanyTxn(r) && !t.hasInvoice) bits.push("Chưa có HĐ");
    if (t.counterparty) bits.push(t.counterparty);
    if (t.method) bits.push(t.method);
    if (t.note) bits.push(t.note);
    if (t.ref) bits.push(`Ref ${t.ref}`);
    if (r.awaiting) bits.push("CHỜ XÁC NHẬN TIỀN VỀ");
    if (r.voided) bits.push(`ĐÃ HUỶ${t.voidReason ? `: ${t.voidReason}` : ""}`);
    return {
      ...r,
      kindLabel: TXN_KIND_LABEL[r.kind],
      fund: r.kind === "TRANSFER" ? `${fund.get(t.accountId ?? "") ?? "?"} → ${fund.get(t.toAccountId ?? "") ?? "?"}` : t.accountId ? fund.get(t.accountId) ?? "" : r.kind === "GUIDE_SPEND" || (r.kind === "CUSTOMER_IN" && t.resourceId) ? "(guide giữ)" : "",
      content: bits.filter(Boolean).join(" · "),
      bookings,
      by: t.createdById ? users.get(t.createdById) : undefined,
      category: t.categoryId ? cat.get(t.categoryId) : undefined,
      party: t.counterparty || names || (t.resourceId ? res.get(t.resourceId) : undefined) || (t.kind === "CUSTOMER_IN" || t.kind === "CUSTOMER_REFUND" ? bookings[0]?.customer : undefined),
      parts: r.batchId ? r.txns.map((x) => ({ id: x.id, bookingNo: bk.get(x.bookingId ?? "")?.bookingNo, customer: bk.get(x.bookingId ?? "")?.customerName, text: svcText(x.opsServiceId), amount: x.amount, live: isLive(x) })) : [],
    };
  });
  if (!f.q) return rows;
  // Số booking, code, khách, NCC / dịch vụ từng khoản, mã giao dịch, số tiền (12600000 / 12.600.000 / USD); " | " để số cạnh nhau không dính thành số khác
  const match = textMatcher(f.q);
  return rows.filter((r) => match([
    r.kindLabel, r.content, r.by, r.fund, ...r.bookings.flatMap((b) => [b.no, b.code, b.customer]), ...r.parts.map((p) => p.text),
    ...[...new Set([r.amount, ...r.txns.map((t) => t.amount)])].flatMap((n) => [String(Math.round(n)), dotted(n)]),
    ...r.txns.map((t) => (t.originalAmount ? `${t.originalAmount} USD` : "")),
  ].filter(Boolean).join(" | ")));
}

/** Đang xem đúng một quỹ, không lọc thêm gì → sổ quỹ có số dư luỹ kế (đối sao kê); còn lại undefined */
export function fundBook(d: DB, f: LedgerFilter, rows: LedgerView[]): { account: FinAccount; opening: number; inflow: number; outflow: number; closing: number; rows: FundRow<LedgerView>[] } | undefined {
  const account = f.kind || f.q || f.noInvoice || f.holder ? undefined : d.finAccounts.find((a) => a.id === f.accountId);
  if (!account) return undefined;
  const all = f.month === "all";
  return { account, ...fundLedger(rows, d.finTxns, account, d.settings.usdRate, all ? undefined : `${f.month}-01`, all ? undefined : monthEnd(f.month)) };
}
