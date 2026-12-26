import "server-only";
import { headers } from "next/headers";
import { currentUser } from "../session";
import { isLinkPreviewBot } from "../domain/preview-bot";
import { insertRow } from "./rows";
import { sql } from "./sql";
import { todayISO } from "../domain/dates";

/** Lượt mở link công khai là của khách / NCC thật: không phải người trong công ty đang đăng nhập, không phải bot tạo xem trước link */
export async function isOutsideVisitor(): Promise<boolean> {
  if (isLinkPreviewBot((await headers()).get("user-agent"))) return false;
  return !(await currentUser());
}

/** Tên tiếng Anh ở danh mục của các dịch vụ trong 1 bản (trang khách không nạp cả danh mục) */
export async function serviceNamesEn(quoteId: string): Promise<Map<string, string>> {
  const rows = await (await sql()).query<{ id: string; name_en: string }>("SELECT DISTINCT p.id, p.name_en FROM app.quote_line l JOIN app.product p ON p.id = l.product_id WHERE l.quote_id = $1 AND btrim(coalesce(p.name_en, '')) <> ''", [quoteId]);
  return new Map(rows.map((r) => [r.id, r.name_en]));
}

/**
 * Ghi 1 lượt khách mở chương trình. Lần mở đầu tiên: ghi lịch sử + báo cho sales phụ trách.
 * Người trong công ty (đang đăng nhập) xem thử thì không tính.
 * Lần mở đầu cũng kéo lịch follow-up về hôm nay (request còn mở, đang hẹn muộn hơn / chưa hẹn) — việc hiện ngay ở Hôm nay.
 */
export async function recordProgramView(quoteId: string) {
  const s = await sql();
  const rows = await s.query<{ first: boolean; request_id: string | null; booking_id: string | null; revision: number }>(
    `UPDATE app.quote SET view_count = view_count + 1, last_viewed_at = now(), first_viewed_at = COALESCE(first_viewed_at, now())
     WHERE id = $1 RETURNING (view_count = 1) AS first, request_id, booking_id, revision`,
    [quoteId],
  );
  const q = rows[0];
  if (!q?.first) return;
  // Chương trình của booking: báo sales phụ trách booking (không có follow-up)
  if (q.booking_id) {
    const b = await s.query<{ sales_id: string | null }>("SELECT sales_id FROM app.booking WHERE id = $1", [q.booking_id]);
    await insertRow(s.query, "audit_log", { entity: "booking", entityId: q.booking_id, action: "quote.viewed", detail: { revision: q.revision } });
    if (b[0]?.sales_id) await insertRow(s.query, "notification", { userId: b[0].sales_id, kind: "QUOTE_VIEWED", bookingId: q.booking_id, quoteId });
    return;
  }
  if (!q.request_id) return;
  const r = await s.query<{ sales_id: string | null }>("SELECT sales_id FROM app.request WHERE id = $1", [q.request_id]);
  await insertRow(s.query, "audit_log", { entity: "request", entityId: q.request_id, action: "quote.viewed", detail: { revision: q.revision } });
  const today = todayISO();
  await s.query(
    `UPDATE app.request SET next_follow_up_at = $2
     WHERE id = $1 AND status NOT IN ('WON', 'LOST') AND (next_follow_up_at IS NULL OR next_follow_up_at > $2)`,
    [q.request_id, today],
  );
  if (r[0]?.sales_id) await insertRow(s.query, "notification", { userId: r[0].sales_id, kind: "QUOTE_VIEWED", requestId: q.request_id, quoteId });
}
