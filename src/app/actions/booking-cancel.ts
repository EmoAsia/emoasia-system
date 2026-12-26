"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { closeHold, holdRequest } from "@/lib/data/booking-hold";
import { PayError, servicesWithMoney, txOrError } from "@/lib/data/pay-guard";
import { dropFromRequests } from "@/lib/data/payment-requests";
import { audit, db, getBooking } from "@/lib/data/repo";
import { fromRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifyFinance, notifyOps, notifySales } from "@/lib/data/trip-notify";
import { CANCEL_REASON_LABEL, cancelPlan, isHolding, saleLock } from "@/lib/domain/booking-state";
import { codeEq } from "@/lib/domain/code";
import { rowsOf } from "@/lib/data/core-cache";
import { todayISO } from "@/lib/domain/dates";
import { cancelMoney, inBookingCurrency } from "@/lib/domain/finance";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { stripThousands } from "@/lib/domain/money-text";
import { CANCEL_REASONS, type Booking, type CancelUndo, type OpsService } from "@/lib/domain/types";
import { moneyCur } from "@/lib/format";
import { canEditBookingSales, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./bookings";

/** Huỷ / Khôi phục là thao tác trạng thái duy nhất làm tay — sales phụ trách và quản lý (Kế toán, điều hành không) */
async function load(id: string) {
  const user = await requireUser();
  const b = await getBooking(id);
  return b && canSeeBooking(user, b) && canEditBookingSales(user, b) ? { user, b } : { user };
}

/** Khoá booking rồi đọc lại: bấm đúp, hoặc điều hành vừa Hoàn tất tour giữa chừng */
async function lock(q: Query, id: string): Promise<Booking> {
  const [r] = await q("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [id]);
  const b = r && fromRow<Booking>(r);
  if (!b) throw new PayError("Không tìm thấy booking");
  if (b.opsStatus === "COMPLETED") throw new PayError(saleLock(b)!);
  return b;
}

const servicesOf = async (q: Query, id: string) => (await q("SELECT * FROM app.ops_service WHERE booking_id = $1 ORDER BY id FOR UPDATE", [id])).map((x) => fromRow<OpsService>(x));

const CancelSchema = z.object({
  reason: z.enum(CANCEL_REASONS, { message: "Chọn lý do" }),
  note: z.string().trim().max(2000).optional(),
  fee: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).min(0, "Không âm")),
});

/** Huỷ booking; gọi lại trên booking đã huỷ = sửa lý do / phí huỷ */
export async function cancelBooking(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b) return { error: "Bạn không có quyền huỷ booking này" };
  const p = CancelSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = p.data;
  const d = await db();
  const payments = rowsOf(d.payments, "bookingId", b.id);
  const waiting = rowsOf(d.finTxns, "bookingId", b.id).filter((t) => t.kind === "CUSTOMER_IN" && isAwaitingConfirm(t) && !t.flagNote);
  const received = cancelMoney(b, payments).paid + waiting.reduce((t, x) => t + inBookingCurrency(b, x), 0);
  if (v.fee > received + 0.5) return { fieldErrors: { fee: received > 0 ? `Không quá số khách đã trả: ${moneyCur(received, b.currency)}` : "Khách chưa trả tiền — nhập 0" } };
  const refund = received - v.fee >= 1 ? ` · phải hoàn khách ${moneyCur(received - v.fee, b.currency)}` : "";
  const why = `${CANCEL_REASON_LABEL[v.reason]}${v.note ? ` — ${v.note}` : ""}`;
  const res = await txOrError(await sql(), async (t) => {
    const now = await lock(t, b.id);
    const again = now.status === "CANCELLED";
    await updateRow(t, "booking", b.id, {
      status: "CANCELLED", cancelReason: v.reason, cancelNote: v.note || null, cancelFee: v.fee,
      ...(again ? {} : { cancelledAt: todayISO(), cancelledById: user.id }),
    });
    if (again) {
      if (received > 0 && v.fee !== Number(now.cancelFee ?? received)) await notifyFinance(t, b, user, `${user.name} sửa phí huỷ ${b.bookingNo} thành ${moneyCur(v.fee, b.currency)}${refund}`);
      return { again, ask: 0, drop: 0 };
    }
    const services = await servicesOf(t, b.id);
    const money = await servicesWithMoney(t, services.map((s) => s.id));
    const plan = cancelPlan(services, now.opsStatus !== "NOT_SENT", (x) => money.has(x));
    const undo = (s: OpsService, dropped: boolean): CancelUndo => ({ id: s.id, status: s.status, pendingAction: s.pendingAction, pendingDetail: s.pendingDetail, ...(dropped ? { dropped } : {}) });
    await updateRow(t, "booking", b.id, { cancelUndo: JSON.stringify([...plan.drop.map((s) => undo(s, true)), ...plan.ask.map((s) => undo(s, false))]) });
    await t("UPDATE app.ops_service SET status = 'CANCELLED', pending_action = NULL, pending_detail = NULL WHERE id = ANY($1::uuid[])", [plan.drop.map((s) => s.id)]);
    await t("UPDATE app.ops_service SET pending_action = 'CANCEL', pending_detail = NULL WHERE id = ANY($1::uuid[])", [plan.ask.map((s) => s.id)]);
    await dropFromRequests(t, b, user, services.map((s) => s.id), `Booking ${b.bookingNo} huỷ`, "ADVANCE");
    // Huỷ lúc đang giữ chỗ = nhả chỗ, khách chưa chốt: request vẫn đang mở, hẹn theo tiếp hôm nay (sales đóng nếu khách thôi hẳn)
    if (isHolding(now) && b.requestId) await holdRequest(t, b.requestId, todayISO(), user.id);
    const text = `${user.name} HUỶ booking${isHolding(now) ? " giữ chỗ" : ""}: ${why}`;
    await notifyOps(t, b, user, `${text}${plan.ask.length ? ` · ${plan.ask.length} dịch vụ cần huỷ với NCC` : ""}`);
    await notifySales(t, b, user, text);
    if (received > 0) await notifyFinance(t, b, user, `${text} · khách đã trả ${moneyCur(received, b.currency)}, phí huỷ ${moneyCur(v.fee, b.currency)}${refund}`);
    return { again, ask: plan.ask.length, drop: plan.drop.length };
  });
  if ("error" in res) return { error: res.error };
  const r = res.value;
  await audit(user.id, "booking", b.id, r.again ? "cancel_update" : "cancel", { reason: v.reason, note: v.note, fee: v.fee, currency: b.currency ?? "VND", ...(r.again ? {} : { cancelWithSupplier: r.ask, dropped: r.drop }) });
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Khôi phục: dịch vụ điều hành chưa huỷ với NCC giữ nguyên như trước, dòng huỷ luôn lúc huỷ booking trở lại như cũ,
 * dòng đã huỷ xong với NCC về Chưa đặt (phải đặt lại).
 */
export async function restoreBooking(id: string): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b) return { error: "Bạn không có quyền khôi phục booking này" };
  // Code có thể đã cấp cho booking khác trong lúc huỷ
  if ((await db()).bookings.some((x) => x.id !== b.id && x.status !== "CANCELLED" && codeEq(x.code, b.code)))
    return { error: `Code ${b.code} đang được booking khác dùng — đổi code của một trong hai booking trước khi khôi phục` };
  const res = await txOrError(await sql(), async (t) => {
    const now = await lock(t, b.id);
    if (now.status !== "CANCELLED") throw new PayError("Booking này đang chạy");
    const services = new Map((await servicesOf(t, b.id)).map((s) => [s.id, s]));
    let rebook = 0;
    for (const u of now.cancelUndo ?? []) {
      const s = services.get(u.id);
      if (!s) continue;
      const old = { pendingAction: u.pendingAction ?? null, pendingDetail: u.pendingDetail ? JSON.stringify(u.pendingDetail) : null };
      if (s.status !== "CANCELLED") await updateRow(t, "ops_service", s.id, old);
      else if (u.dropped) await updateRow(t, "ops_service", s.id, { status: u.status, ...old });
      else {
        rebook++;
        await updateRow(t, "ops_service", s.id, { status: "PENDING", confirmedAt: null, requestedAt: null, supplierRequestId: null, pendingAction: null, pendingDetail: null });
      }
    }
    await updateRow(t, "booking", b.id, { status: "ACTIVE", cancelReason: null, cancelNote: null, cancelFee: null, cancelledAt: null, cancelledById: null, cancelUndo: null });
    if (now.holdUntil) {
      // Tiền khách được xác nhận trong lúc huỷ → chạy lại là booking đã chốt; không thì giữ chỗ tiếp, request theo hạn giữ
      const [paid] = await t("SELECT 1 FROM app.fin_txn WHERE booking_id = $1 AND kind = 'CUSTOMER_IN' AND voided_at IS NULL AND NOT needs_confirm LIMIT 1", [b.id]);
      if (paid) await closeHold(t, b.id, { userId: user.id, date: todayISO(), paid: true });
      else if (b.requestId) await holdRequest(t, b.requestId, now.holdUntil, user.id);
    }
    // Khách đi tiếp thì không hoàn tiền huỷ nữa
    await dropFromRequests(t, b, user, [], `Booking ${b.bookingNo} đã khôi phục`, "REFUND");
    const text = `${user.name} khôi phục booking đã huỷ${rebook ? ` — ${rebook} dịch vụ đã huỷ với NCC cần đặt lại` : ""}`;
    await notifyOps(t, b, user, text);
    await notifySales(t, b, user, text);
    return rebook;
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", b.id, "restore", { rebook: res.value });
  revalidatePath("/", "layout");
  return { ok: true, notice: res.value ? `${res.value} dịch vụ đã huỷ với NCC trở về Chưa đặt` : undefined };
}
