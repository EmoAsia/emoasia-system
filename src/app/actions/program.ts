"use server";

import { revalidatePath } from "next/cache";
import { quotesOn } from "@/lib/data/features";
import { z } from "zod";
import { db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { lockRequest, saveState } from "@/lib/data/request-state";
import { stateAfter } from "@/lib/domain/request-list";
import { todayISO } from "@/lib/domain/dates";
import { isExpired, quoteValidUntil } from "@/lib/domain/program";
import { notifyOps } from "@/lib/data/trip-notify";
import { newerQuote, quoteTrip } from "@/lib/domain/quote-owner";

const LINK_GONE = "This link is no longer available. Please contact your travel consultant.";

const Schema = z.object({
  token: z.string().regex(/^[a-zA-Z2-9]{24}$/),
  name: z.string().trim().min(2, "Please enter your name").max(120, "Your name is too long"),
  note: z.string().trim().max(2000, "Your message is too long").optional(),
});

/**
 * Khách bấm "Confirm this itinerary" trên link chương trình (không cần đăng nhập, dùng mã link).
 * Chỉ ghi nhận ý định của khách + báo cho sales; booking vẫn do sales chốt (nhận cọc).
 */
export async function confirmProgram(input: { token: string; name: string; note?: string }): Promise<{ ok?: boolean; error?: string }> {
  // Khách đọc các câu lỗi này → tiếng Anh
  if (!(await quotesOn())) return { error: LINK_GONE };
  const p = Schema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request" };
  const d = await db();
  const q = d.quotes.find((x) => x.shareToken === p.data.token);
  if (!q) return { error: LINK_GONE };
  if (q.customerConfirmedAt) return { ok: true };
  if (q.status !== "SENT" && q.status !== "ACCEPTED") return { error: "This version can no longer be confirmed. Please contact your travel consultant." };
  const { r, b } = quoteTrip(d, q);
  if (b?.status === "CANCELLED") return { error: "This trip has been cancelled. Please contact your travel consultant." };
  if (newerQuote(d, q)) return { error: "A newer version of this itinerary is available. Please confirm the latest version." };
  // Đã là chương trình của booking (vd. xác nhận lại sau khi đổi ngày): giá đã chốt, hạn báo giá không còn ý nghĩa
  if (b?.acceptedQuoteId !== q.id && isExpired(quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14), todayISO()))
    return { error: "This quotation has expired. Please ask your travel consultant to re-confirm prices." };
  const s = await sql();
  await s.tx(async (tx) => {
    // Bấm 2 lần / mở 2 tab: chỉ lần đầu được ghi và báo sales
    // Khoá request trước báo giá — cùng thứ tự với Tạo booking, không thì hai bên chờ nhau
    const cur = r && !r.bookingId ? await lockRequest(tx, r.id) : undefined;
    const won = await tx(
      "UPDATE app.quote SET customer_confirmed_at = now(), customer_confirm_name = $2, customer_confirm_note = $3 WHERE id = $1 AND customer_confirmed_at IS NULL RETURNING id",
      [q.id, p.data.name, p.data.note || null],
    );
    if (!won.length) return;
    if (q.bookingId && b) {
      // Chương trình của booking: báo sales phụ trách + điều hành (sales đặt làm revision chính nếu dùng bản này)
      await insertRow(tx, "audit_log", { entity: "booking", entityId: b.id, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
      await insertRow(tx, "notification", { userId: b.salesId, kind: "QUOTE_CONFIRMED", bookingId: b.id, quoteId: q.id });
      if (b.status !== "CANCELLED" && b.acceptedQuoteId !== q.id) await notifyOps(tx, b, undefined, `Khách xác nhận chương trình RV${q.revision} — chờ sales đặt làm revision chính`);
      return;
    }
    // Request chưa có booking: khách xác nhận = RV đã chốt (bản chốt cũ về "Đã gửi khách")
    if (r && cur && !cur.bookingId) {
      await tx("UPDATE app.quote SET status = 'SENT' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status = 'ACCEPTED'", [r.id, q.id]);
      await updateRow(tx, "quote", q.id, { status: "ACCEPTED" });
      // Khách đồng ý → sales liên hệ nhận cọc ngay hôm nay; request đã Không chốt thì mở lại
      const today = todayISO(), lost = cur.state.status === "LOST";
      if (lost || !cur.state.nextFollowUpAt || cur.state.nextFollowUpAt > today)
        await saveState(tx, r.id, cur.state, stateAfter(cur.state, lost ? "FOLLOW_UP" : cur.state.status, { nextFollowUpAt: today }, today), lost ? "status" : "reschedule", {}, { auto: true });
    }
    await insertRow(tx, "audit_log", { entity: "request", entityId: q.requestId, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
    if (r?.salesId) await insertRow(tx, "notification", { userId: r.salesId, kind: "QUOTE_CONFIRMED", requestId: q.requestId, quoteId: q.id });
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
