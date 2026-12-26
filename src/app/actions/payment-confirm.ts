"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { closeHold } from "@/lib/data/booking-hold";
import { recordTxn } from "@/lib/data/fin-txn";
import { fundError } from "@/lib/data/funds";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, db } from "@/lib/data/repo";
import { fromRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifySales, sendNotice } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import type { FinTxn } from "@/lib/domain/finance/types";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking, User } from "@/lib/domain/types";
import { txnMoney } from "@/lib/domain/pay-check";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Kế toán xác nhận tiền vào do sales / điều hành báo (tiền khách, NCC hoàn, guide hoàn ứng; đối chiếu sao kê):
 * "Xác nhận tiền về" → tính vào số liệu, quỹ, đợt invoice; "Chưa thấy tiền" (kèm lý do) → báo người ghi, khoản vẫn chờ (huỷ / ghi lại).
 */
async function pending(user: User, ids: string[]) {
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const d = await db();
  const txns = d.finTxns.filter((t) => ids.includes(t.id) && t.needsConfirm && !t.voidedAt);
  if (txns.length === 0) return { error: "Không có khoản nào đang chờ" };
  return { d, txns };
}

/** Tiền khách báo sales của booking, khoản khác (NCC hoàn, guide hoàn ứng) báo người đã ghi */
const tell = (q: Query, b: Booking, t: Pick<FinTxn, "kind" | "createdById">, actor: { id: string }, text: string) =>
  t.kind === "CUSTOMER_IN" ? notifySales(q, b, actor, text) : sendNotice(q, b, actor.id, [t.createdById ?? ""], text, "BOOKING_CHANGED");
const what = (t: Pick<FinTxn, "kind">) => (t.kind === "CUSTOMER_IN" ? "" : `${TXN_KIND_LABEL[t.kind]} `);

const ConfirmSchema = z.array(z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid().optional(),
  /** Số thực vào tài khoản theo sao kê, theo tiền tệ khách trả; trống = đúng số sales báo */
  received: z.number().positive("Nhập số thực nhận").optional(),
  fxRate: z.number().positive("Tỷ giá phải lớn hơn 0").optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày về").optional(),
  /** Nhận thiếu so với số khách chuyển: FEE = phí ngân hàng công ty chịu (khách vẫn tính đủ), UNDERPAID = khách trả thiếu */
  short: z.enum(["FEE", "UNDERPAID"]).optional(),
})).min(1).max(500);
export type ConfirmItem = z.input<typeof ConfirmSchema>[number];

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function confirmCustomerPayments(input: ConfirmItem[]): Promise<{ error?: string; count?: number }> {
  const user = await requireUser();
  const p = ConfirmSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message };
  const items = new Map(p.data.map((x) => [x.id, x]));
  const r = await pending(user, [...items.keys()]);
  if (!r.txns) return { error: r.error };
  const { d } = r;
  const today = todayISO();
  const feeCategory = d.finCategories.find((c) => c.systemKey === "BANK_FEE" && c.active);
  const log: { bookingId?: string; detail: Record<string, unknown> }[] = [];
  const res = await txOrError(await sql(), async (q) => {
    // Khoá rồi đọc lại: sales có thể vừa huỷ khoản này
    const rows = (await q("SELECT * FROM app.fin_txn WHERE id = ANY($1::uuid[]) AND needs_confirm AND voided_at IS NULL ORDER BY id FOR UPDATE", [[...items.keys()]])).map((x) => fromRow<FinTxn>(x));
    if (!rows.length) throw new PayError("Khoản này vừa được huỷ hoặc xác nhận — tải lại trang");
    for (const t of rows) {
      const x = items.get(t.id)!;
      const b = d.bookings.find((y) => y.id === t.bookingId);
      // Guide thu hộ: tiền ở guide, chưa vào quỹ nào. NCC giữ lại tiền hoàn: đã ghi quỹ trả trước của NCC đó, không đổi quỹ
      const atGuide = t.kind === "CUSTOMER_IN" && !!t.resourceId;
      const kept = d.finAccounts.find((a) => a.id === t.accountId)?.supplierId;
      const accountId = atGuide ? undefined : kept ? t.accountId : x.accountId ?? t.accountId;
      const noFund = atGuide ? undefined : fundError(d, accountId, kept);
      if (noFund) throw new PayError(`${b?.bookingNo ?? "Khoản thu"}: ${noFund.toLowerCase()}`);
      const date = x.date ?? t.date;
      if (date > today) throw new PayError("Ngày về không sau hôm nay");
      const usd = t.currency === "USD";
      const fx = usd ? x.fxRate ?? t.fxRate ?? d.settings.usdRate : undefined;
      const said = usd ? Number(t.originalAmount ?? 0) : Number(t.amount);
      const got = x.received ?? said;
      // Số hoàn ứng / NCC hoàn đã kiểm theo số đang giữ lúc ghi: nhận nhiều hơn thì ghi lại cho đúng
      if (t.kind !== "CUSTOMER_IN" && got > said) throw new PayError(`${TXN_KIND_LABEL[t.kind]} ${b?.bookingNo ?? ""}: nhận nhiều hơn số đã báo — huỷ khoản này rồi ghi lại`);
      const lack = round2(said - got);
      const fee = t.kind === "CUSTOMER_IN" && !atGuide && lack > 0 && (x.short ?? "FEE") === "FEE" ? lack : 0;
      const value = fee ? said : got;
      const fund = d.finAccounts.find((a) => a.id === accountId);
      await updateRow(q, "fin_txn", t.id, {
        amount: Math.round(value * (fx ?? 1)), ...(usd ? { originalAmount: value, fxRate: fx } : !t.fxRate && fund?.currency === "USD" ? { fxRate: d.settings.usdRate } : {}),
        date, accountId: accountId ?? null, needsConfirm: false, confirmedAt: new Date(), confirmedById: user.id, flagNote: null, flaggedAt: null, flaggedById: null, updatedAt: new Date(),
      });
      if (b && t.kind === "CUSTOMER_IN") await closeHold(q, b.id, { userId: user.id, date, paid: true });
      const cur = usd ? "USD" as const : "VND" as const;
      const text = (n: number) => txnMoney({ currency: cur, amount: n, originalAmount: usd ? n : undefined });
      if (fee) {
        if (!feeCategory) throw new PayError("Chưa có danh mục chi Phí ngân hàng — Quản lý bật lại ở Tài chính › Quỹ & danh mục");
        // Ra khỏi đúng quỹ vừa nhận nên quỹ khớp sao kê. Tour đã quyết toán (đọc lại: có thể vừa bấm) thì số đã chốt: tính vào chi phí công ty
        const open = b && !(await q<{ s: boolean }>("SELECT ops_status = 'COMPLETED' AND settled_at IS NOT NULL AS s FROM app.booking WHERE id = $1 FOR SHARE", [b.id]))[0]?.s;
        await recordTxn(q, {
          kind: "EXPENSE", date, amount: Math.round(fee * (fx ?? 1)), currency: cur, originalAmount: usd ? fee : undefined, fxRate: fx, accountId, categoryId: feeCategory.id,
          bookingId: open ? b.id : undefined, batchId: t.id, method: t.method, note: `Phí nhận tiền khách ${b?.bookingNo ?? ""}`.trim(), createdById: user.id,
        });
      }
      const change = fee ? `, phí ngân hàng ${text(fee)} công ty chịu` : lack > 0 ? ` (đã báo ${text(said)})${t.kind === "CUSTOMER_IN" ? `, khách còn thiếu ${text(lack)}` : ""}` : lack < 0 ? ` (đã báo ${text(said)})` : "";
      if (b) await tell(q, b, t, user, `${user.name} xác nhận tiền về ${what(t)}${text(value)}${change} (${b.bookingNo})`);
      log.push({ bookingId: t.bookingId, detail: { id: t.id, amount: value, currency: cur, accountId, ...(got !== said || (usd && fx !== t.fxRate) || date !== t.date ? { said, got, fee: fee || undefined, fxRate: fx, date } : {}) } });
    }
    return rows.length;
  });
  if ("error" in res) return { error: res.error };
  for (const x of log) await audit(user.id, "fin_txn", x.bookingId, "confirm", x.detail);
  revalidatePath("/", "layout");
  return { count: res.value };
}

export async function flagCustomerPayments(ids: string[], reason: string): Promise<{ error?: string; count?: number }> {
  const user = await requireUser();
  const note = reason.trim().slice(0, 500);
  if (!note) return { error: "Nhập lý do" };
  const r = await pending(user, ids);
  if (!r.txns) return { error: r.error };
  const { d, txns } = r;
  const flagged = await (await sql()).tx(async (q) => {
    const rows = await q<{ id: string }>("UPDATE app.fin_txn SET flag_note = $2, flagged_at = now(), flagged_by_id = $3, updated_at = now() WHERE id = ANY($1::uuid[]) AND needs_confirm AND voided_at IS NULL RETURNING id", [txns.map((t) => t.id), note, user.id]);
    const done = txns.filter((t) => rows.some((x) => x.id === t.id));
    for (const t of done) {
      const b = d.bookings.find((x) => x.id === t.bookingId);
      if (b) await tell(q, b, t, user, `Kế toán chưa thấy tiền ${what(t)}${txnMoney(t)} (${b.bookingNo}): ${note}`);
    }
    return done;
  });
  if (!flagged.length) return { error: "Khoản này vừa được huỷ hoặc xác nhận — tải lại trang" };
  for (const t of flagged) await audit(user.id, "fin_txn", t.bookingId, "flag", { id: t.id, amount: t.amount, reason: note });
  revalidatePath("/", "layout");
  return { count: flagged.length };
}
