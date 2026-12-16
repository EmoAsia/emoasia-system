"use server";

import { revalidatePath } from "next/cache";
import { QUOTES_DISABLED, quotesOn } from "@/lib/data/features";
import { z } from "zod";
import { db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { isExpired, quoteValidUntil } from "@/lib/domain/program";
import { notifyOps } from "@/lib/data/trip-notify";
import { quoteTrip, quotesOfOwner } from "@/lib/domain/quote-owner";

const Schema = z.object({
  token: z.string().regex(/^[a-zA-Z2-9]{24}$/),
  name: z.string().trim().min(2, "Please enter your name").max(120),
  note: z.string().trim().max(2000).optional(),
});

/**
 * Khách bấm "Confirm this itinerary" trên link chương trình (không cần đăng nhập, dùng mã link).
 * Chỉ ghi nhận ý định của khách + báo cho sales; booking vẫn do sales chốt (nhận cọc).
 */
export async function confirmProgram(input: { token: string; name: string; note?: string }): Promise<{ ok?: boolean; error?: string }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const p = Schema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request" };
  const d = await db();
  const q = d.quotes.find((x) => x.shareToken === p.data.token);
  if (!q) return { error: "This link is no longer available. Please contact your travel consultant." };
  if (q.customerConfirmedAt) return { ok: true };
  if (q.status !== "SENT" && q.status !== "ACCEPTED") return { error: "This version can no longer be confirmed. Please contact your travel consultant." };
  if (quotesOfOwner(d.quotes, q).some((x) => x.revision > q.revision && (x.status === "SENT" || x.status === "ACCEPTED")))
    return { error: "A newer version of this itinerary is available. Please confirm the latest version." };
  if (isExpired(quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14), todayISO()))
    return { error: "This quotation has expired. Please ask your travel consultant to re-confirm prices." };
  const { r, b } = quoteTrip(d, q);
  const s = await sql();
  await s.tx(async (tx) => {
    await updateRow(tx, "quote", q.id, { customerConfirmedAt: new Date(), customerConfirmName: p.data.name, customerConfirmNote: p.data.note || null });
    if (q.bookingId && b) {
      // Chương trình của booking: báo sales phụ trách + điều hành (sales đặt làm revision chính nếu dùng bản này)
      await insertRow(tx, "audit_log", { entity: "booking", entityId: b.id, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
      await insertRow(tx, "notification", { userId: b.salesId, kind: "QUOTE_CONFIRMED", bookingId: b.id, quoteId: q.id });
      if (b.status !== "CANCELLED" && b.acceptedQuoteId !== q.id) await notifyOps(tx, b, undefined, `Khách xác nhận chương trình RV${q.revision} — chờ sales đặt làm revision chính`);
      return;
    }
    // Request chưa có booking: khách xác nhận = RV đã chốt (bản chốt cũ về "Đã gửi khách")
    if (r && !r.bookingId) {
      await tx("UPDATE app.quote SET status = 'SENT' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status = 'ACCEPTED'", [r.id, q.id]);
      await updateRow(tx, "quote", q.id, { status: "ACCEPTED" });
    }
    await insertRow(tx, "audit_log", { entity: "request", entityId: q.requestId, action: "quote.confirmed", detail: { revision: q.revision, name: p.data.name, note: p.data.note } });
    if (r?.salesId) await insertRow(tx, "notification", { userId: r.salesId, kind: "QUOTE_CONFIRMED", requestId: q.requestId, quoteId: q.id });
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
