"use server";

import { revalidatePath } from "next/cache";
import { quotesOn } from "@/lib/data/features";
import { z } from "zod";
import { db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { lockRequest, saveState, type LockedRequest } from "@/lib/data/request-state";
import { stateAfter } from "@/lib/domain/request-list";
import { todayISO } from "@/lib/domain/dates";
import { canAskChange, canConfirmProgram, programStatus, type ProgramState } from "@/lib/domain/program-state";
import type { Booking, Lead } from "@/lib/domain/types";
import { notifyOps } from "@/lib/data/trip-notify";

// Khách đọc các câu lỗi ở file này → tiếng Anh
const LINK_GONE = "This link is no longer available. Please contact your travel consultant.";
const DATES_CHANGED = "The travel dates have just been updated. Please reload this page and check the new dates before confirming.";
const CLOSED: Record<Exclude<ProgramState, "OPEN" | "RECONFIRM" | "CONFIRMED" | "BOOKED">, string> = {
  CANCELLED: "This trip has been cancelled. Please contact your travel consultant.",
  REPLACED: "A newer version of this itinerary is available. Please open the latest version.",
  EXPIRED: "This quotation has expired. Please ask your travel consultant to re-confirm prices.",
  CLOSED: "This version is no longer available. Please contact your travel consultant.",
};
/** Tin khách gửi từ 1 chuyến trong 24 giờ (link công khai: chặn bấm gửi liên tục) */
const DAILY_MESSAGES = 10;

const Token = z.string().regex(/^[a-zA-Z2-9]{24}$/, LINK_GONE);
const Confirm = z.object({
  token: Token,
  name: z.string().trim().min(2, "Please enter your name").max(120, "Your name is too long"),
  note: z.string().trim().max(2000, "Your message is too long").optional(),
  /** Ngày đến khách đang thấy (trống = chương trình chưa ghi ngày) */
  startDate: z.string().max(10).optional(),
});
const Ask = z.object({ token: Token, message: z.string().trim().min(2, "Please write your message").max(2000, "Your message is too long") });

async function load(token: string) {
  if (!(await quotesOn())) return undefined;
  const d = await db();
  const q = d.quotes.find((x) => x.shareToken === token);
  return q ? { q, ...programStatus(d, q, todayISO()) } : undefined;
}

/** Lời khách nhắn → Internal notes của chuyến (không có tác giả = khách); đã có booking thì ghi vào booking */
async function customerNote(tx: Query, t: { r?: Lead; b?: Booking }, body: string) {
  return insertRow(tx, "internal_note", t.b ? { bookingId: t.b.id, body } : { requestId: t.r!.id, body });
}

/** Khách vừa trả lời → sales liên hệ ngay hôm nay; request đã Không chốt thì mở lại */
async function contactToday(tx: Query, id: string, { state }: LockedRequest) {
  const today = todayISO(), lost = state.status === "LOST";
  if (state.status === "WON" || (!lost && state.nextFollowUpAt && state.nextFollowUpAt <= today)) return;
  await saveState(tx, id, state, stateAfter(state, lost ? "FOLLOW_UP" : state.status, { nextFollowUpAt: today }, today), lost ? "status" : "reschedule", {}, { auto: true });
}

/**
 * Khách bấm "Confirm this trip" trên link chương trình (không cần đăng nhập, dùng mã link).
 * Chỉ ghi nhận ý định của khách + báo cho sales; booking vẫn do sales chốt (nhận cọc).
 */
export async function confirmProgram(input: { token: string; name: string; note?: string; startDate?: string }): Promise<{ ok?: boolean; error?: string }> {
  const p = Confirm.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request" };
  const x = await load(p.data.token);
  if (!x) return { error: LINK_GONE };
  const { q, r, b, state } = x;
  if (state === "CONFIRMED" || state === "BOOKED") return { ok: true };
  if (!canConfirmProgram(state)) return { error: CLOSED[state as keyof typeof CLOSED] };
  // Sales vừa dời ngày mà trang khách đang mở vẫn ghi ngày cũ: không ghi nhận nhầm là khách đồng ý ngày mới
  const seen = p.data.startDate;
  if (seen !== undefined && seen !== (q.startDate ?? "")) return { error: DATES_CHANGED };
  const stale = await (await sql()).tx(async (tx) => {
    // Bấm 2 lần / mở 2 tab: chỉ lần đầu được ghi và báo sales
    // Khoá request trước báo giá — cùng thứ tự với Tạo booking, không thì hai bên chờ nhau
    const cur = r && !r.bookingId ? await lockRequest(tx, r.id) : undefined;
    const won = await tx(
      "UPDATE app.quote SET customer_confirmed_at = now(), customer_confirm_name = $2, customer_confirm_note = $3 WHERE id = $1 AND customer_confirmed_at IS NULL AND ($4::date IS NULL OR start_date = $4) RETURNING id",
      [q.id, p.data.name, p.data.note || null, seen || null],
    );
    if (!won.length) return !!seen && !(await tx("SELECT 1 FROM app.quote WHERE id = $1 AND start_date = $2", [q.id, seen])).length;
    const noteId = p.data.note ? await customerNote(tx, { r, b }, `Khách xác nhận RV${q.revision}: ${p.data.note}`) : undefined;
    if (q.bookingId && b) {
      // Chương trình của booking: báo sales phụ trách + điều hành (sales đặt làm revision chính nếu dùng bản này)
      await insertRow(tx, "audit_log", { entity: "booking", entityId: b.id, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
      await insertRow(tx, "notification", { userId: b.salesId, kind: "QUOTE_CONFIRMED", bookingId: b.id, quoteId: q.id, noteId });
      if (b.acceptedQuoteId !== q.id) await notifyOps(tx, b, undefined, `Khách xác nhận chương trình RV${q.revision} — chờ sales đặt làm revision chính`);
      return;
    }
    // Request chưa có booking: khách xác nhận = RV đã chốt (bản chốt cũ về "Đã gửi khách")
    if (r && cur && !cur.bookingId) {
      await tx("UPDATE app.quote SET status = 'SENT' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status = 'ACCEPTED'", [r.id, q.id]);
      await updateRow(tx, "quote", q.id, { status: "ACCEPTED" });
      await contactToday(tx, r.id, cur);
    }
    await insertRow(tx, "audit_log", { entity: "request", entityId: q.requestId, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
    if (r?.salesId) await insertRow(tx, "notification", { userId: r.salesId, kind: "QUOTE_CONFIRMED", requestId: q.requestId, quoteId: q.id, noteId });
  });
  if (stale) return { error: DATES_CHANGED };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Khách bấm "Request changes" / "Ask to re-confirm the price" trên link chương trình: ghi vào Internal notes, báo sales phụ trách,
 * lịch follow-up của request kéo về hôm nay.
 */
export async function askProgramChange(input: { token: string; message: string }): Promise<{ ok?: boolean; error?: string }> {
  const p = Ask.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request" };
  const x = await load(p.data.token);
  if (!x) return { error: LINK_GONE };
  const { q, r, b, state } = x;
  if (!canAskChange(state)) return { error: CLOSED[state as keyof typeof CLOSED] };
  const expired = state === "EXPIRED";
  const sent = await (await sql()).tx(async (tx) => {
    // Khoá theo cùng thứ tự với confirmProgram; khoá cũng để đếm số tin không bị lọt khi bấm liền tay
    const cur = r && !b ? await lockRequest(tx, r.id) : undefined;
    await tx("SELECT 1 FROM app.quote WHERE id = $1 FOR UPDATE", [q.id]);
    const [{ n }] = await tx<{ n: number }>("SELECT count(*)::int AS n FROM app.internal_note WHERE author_id IS NULL AND (request_id = $1 OR booking_id = $2) AND created_at > now() - interval '1 day'", [r?.id ?? null, b?.id ?? null]);
    if (Number(n) >= DAILY_MESSAGES) return false;
    const noteId = await customerNote(tx, { r, b }, `${expired ? `Khách xin báo lại giá RV${q.revision}` : `Khách xin sửa RV${q.revision}`}: ${p.data.message}`);
    const salesId = b?.salesId ?? r?.salesId;
    if (salesId) await insertRow(tx, "notification", { userId: salesId, kind: "QUOTE_MESSAGE", noteId, quoteId: q.id, text: expired ? `Khách xin báo lại giá RV${q.revision}` : `Khách xin sửa chương trình RV${q.revision}`, ...(b ? { bookingId: b.id } : { requestId: r!.id }) });
    if (r && cur) await contactToday(tx, r.id, cur);
    return true;
  });
  if (!sent) return { error: "You have sent several messages today. Please contact your travel consultant directly." };
  revalidatePath("/", "layout");
  return { ok: true };
}
