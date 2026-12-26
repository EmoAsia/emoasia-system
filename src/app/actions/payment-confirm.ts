"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn } from "@/lib/data/fin-txn";
import { fundError } from "@/lib/data/funds";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, db } from "@/lib/data/repo";
import { fromRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { notifySales } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import type { FinTxn } from "@/lib/domain/finance/types";
import type { User } from "@/lib/domain/types";
import { txnMoney } from "@/lib/domain/pay-check";
import { canManageFinance } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Kế toán xác nhận tiền khách sales đã báo (đối chiếu sao kê): "Xác nhận tiền về" → tính vào đã thu, quỹ, đợt invoice;
 * "Chưa thấy tiền" (kèm lý do) → báo sales, khoản vẫn chờ (sales huỷ / ghi lại).
 */
async function pending(user: User, ids: string[]) {
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" };
  const d = await db();
  const txns = d.finTxns.filter((t) => ids.includes(t.id) && t.needsConfirm && !t.voidedAt);
  if (txns.length === 0) return { error: "Không có khoản nào đang chờ" };
  return { d, txns };
}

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
      const accountId = x.accountId ?? t.accountId;
      // Guide thu hộ (resourceId): tiền ở guide, chưa vào quỹ nào
      const noFund = t.resourceId ? undefined : fundError(d, accountId);
      if (noFund) throw new PayError(`${b?.bookingNo ?? "Khoản thu"}: ${noFund.toLowerCase()}`);
      const date = x.date ?? t.date;
      if (date > today) throw new PayError("Ngày về không sau hôm nay");
      const usd = t.currency === "USD";
      const fx = usd ? x.fxRate ?? t.fxRate ?? d.settings.usdRate : undefined;
      const said = usd ? Number(t.originalAmount ?? 0) : Number(t.amount);
      const got = x.received ?? said;
      const lack = round2(said - got);
      const fee = t.kind === "CUSTOMER_IN" && lack > 0 && (x.short ?? "FEE") === "FEE" ? lack : 0;
      const value = fee ? said : got;
      const fund = d.finAccounts.find((a) => a.id === accountId);
      await updateRow(q, "fin_txn", t.id, {
        amount: Math.round(value * (fx ?? 1)), ...(usd ? { originalAmount: value, fxRate: fx } : !t.fxRate && fund?.currency === "USD" ? { fxRate: d.settings.usdRate } : {}),
        date, accountId: accountId ?? null, needsConfirm: false, confirmedAt: new Date(), confirmedById: user.id, flagNote: null, flaggedAt: null, flaggedById: null, updatedAt: new Date(),
      });
      const cur = usd ? "USD" as const : "VND" as const;
      const text = (n: number) => txnMoney({ currency: cur, amount: n, originalAmount: usd ? n : undefined });
      if (fee) {
        if (!feeCategory) throw new PayError("Chưa có danh mục chi Phí ngân hàng — Quản lý bật lại ở Tài chính › Quỹ & danh mục");
        // Ra khỏi đúng quỹ vừa nhận nên quỹ khớp sao kê. Tour đã hoàn tất (đọc lại: có thể vừa bấm) thì lãi đã chốt: tính vào chi phí công ty
        const open = b && (await q<{ s: string }>("SELECT ops_status AS s FROM app.booking WHERE id = $1 FOR SHARE", [b.id]))[0]?.s !== "COMPLETED";
        await recordTxn(q, {
          kind: "EXPENSE", date, amount: Math.round(fee * (fx ?? 1)), currency: cur, originalAmount: usd ? fee : undefined, fxRate: fx, accountId, categoryId: feeCategory.id,
          bookingId: open ? b.id : undefined, batchId: t.id, method: t.method, note: `Phí nhận tiền khách ${b?.bookingNo ?? ""}`.trim(), createdById: user.id,
        });
      }
      const change = fee ? `, phí ngân hàng ${text(fee)} công ty chịu` : lack > 0 ? ` (sales báo ${text(said)}), khách còn thiếu ${text(lack)}` : lack < 0 ? ` (sales báo ${text(said)})` : "";
      if (b) await notifySales(q, b, user, `${user.name} xác nhận tiền về ${text(value)}${change} (${b.bookingNo})`);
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
      if (b) await notifySales(q, b, user, `Kế toán chưa thấy tiền ${txnMoney(t)} (${b.bookingNo}): ${note}`);
    }
    return done;
  });
  if (!flagged.length) return { error: "Khoản này vừa được huỷ hoặc xác nhận — tải lại trang" };
  for (const t of flagged) await audit(user.id, "fin_txn", t.bookingId, "flag", { id: t.id, amount: t.amount, reason: note });
  revalidatePath("/", "layout");
  return { count: flagged.length };
}
