import "server-only";
import { TXN_KIND_LABEL } from "../domain/labels";
import { isLive, ledgerRows, type LedgerRow } from "../domain/finance/txn";
import { TXN_KINDS, type FinTxn, type TxnKind } from "../domain/finance/types";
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

export function parseLedgerFilter(sp: Record<string, string | string[] | undefined>, thisMonth: string): LedgerFilter {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined)) || undefined;
  const m = one("m");
  const kind = one("kind");
  return {
    month: m === "all" || (m && /^\d{4}-\d{2}$/.test(m)) ? m : thisMonth,
    accountId: one("acc"),
    holder: one("holder"),
    kind: TXN_KINDS.includes(kind as TxnKind) ? (kind as TxnKind) : undefined,
    q: one("q")?.trim().toLowerCase() || undefined,
    voided: one("voided") === "1",
    noInvoice: one("inv") === "missing",
  };
}

/** Dòng sổ thu chi kèm chữ hiển thị (dùng chung cho màn hình và file Excel) */
export interface LedgerView extends LedgerRow {
  kindLabel: string;
  fund: string;
  content: string;
  bookings: { id: string; code: string; customer: string }[];
  by?: string;
  parts: { id: string; bookingCode?: string; text: string; amount: number }[];
}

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
      && (!f.noInvoice || ((t.kind === "EXPENSE" || t.kind === "INCOME") && !t.hasInvoice)),
  );
  const svcText = (id?: string) => {
    const s = id ? sv.get(id) : undefined;
    return s ? `${s.supplierName ? `${s.supplierName} · ` : ""}${s.description}` : "";
  };
  const rows = ledgerRows(txns).map((r): LedgerView => {
    const t = r.txns[0];
    const bookings = r.bookingIds.map((id) => bk.get(id)).filter((b) => !!b).map((b) => ({ id: b!.id, code: b!.code, customer: b!.customerName }));
    const bits: string[] = [];
    if (t.categoryId) bits.push(cat.get(t.categoryId) ?? "");
    if (r.kind === "TRANSFER") bits.push(`→ ${fund.get(t.toAccountId ?? "") ?? "?"}`);
    if (t.resourceId) bits.push(res.get(t.resourceId) ?? "Guide");
    if (r.batchId) {
      const names = [...new Set(r.txns.map((x) => sv.get(x.opsServiceId ?? "")?.supplierName).filter(Boolean))];
      bits.push(`Trả gộp ${r.txns.length} khoản${names.length ? ` · ${names.join(", ")}` : ""}`);
    } else if (t.opsServiceId) bits.push(svcText(t.opsServiceId));
    if (t.currency === "USD" && t.originalAmount && !r.batchId) bits.push(`${Number(t.originalAmount).toLocaleString("en-US")} USD × ${Number(t.fxRate ?? 0).toLocaleString("vi-VN")}`);
    if (t.recognizedMonth && t.recognizedMonth !== t.date.slice(0, 7)) bits.push(`Ghi nhận ${t.recognizedMonth.slice(5)}/${t.recognizedMonth.slice(0, 4)}`);
    if ((r.kind === "EXPENSE" || r.kind === "INCOME") && !t.hasInvoice) bits.push("Chưa có HĐ");
    if (t.counterparty) bits.push(t.counterparty);
    if (t.method) bits.push(t.method);
    if (t.note) bits.push(t.note);
    if (t.ref) bits.push(`Ref ${t.ref}`);
    if (r.awaiting) bits.push("CHỜ XÁC NHẬN TIỀN VỀ");
    if (r.voided) bits.push(`ĐÃ HUỶ${t.voidReason ? `: ${t.voidReason}` : ""}`);
    return {
      ...r,
      kindLabel: TXN_KIND_LABEL[r.kind],
      fund: r.kind === "TRANSFER" ? `${fund.get(t.accountId ?? "") ?? "?"} → ${fund.get(t.toAccountId ?? "") ?? "?"}` : t.accountId ? fund.get(t.accountId) ?? "" : r.kind === "GUIDE_SPEND" ? "(guide giữ)" : "",
      content: bits.filter(Boolean).join(" · "),
      bookings,
      by: t.createdById ? users.get(t.createdById) : undefined,
      parts: r.batchId ? r.txns.map((x) => ({ id: x.id, bookingCode: bk.get(x.bookingId ?? "")?.code, text: svcText(x.opsServiceId), amount: x.amount })) : [],
    };
  });
  return f.q ? rows.filter((r) => `${r.content} ${r.bookings.map((b) => `${b.code} ${b.customer}`).join(" ")} ${r.by ?? ""}`.toLowerCase().includes(f.q!)) : rows;
}
