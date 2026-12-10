import "server-only";
import { insertRow } from "./rows";
import { sql } from "./sql";
import { todayISO } from "../domain/dates";

/**
 * Ghi 1 lượt khách mở chương trình. Lần mở đầu tiên: ghi lịch sử + báo cho sales phụ trách.
 * Người trong công ty (đang đăng nhập) xem thử thì không tính.
 * Lần mở đầu cũng kéo lịch follow-up về hôm nay (request còn mở, đang hẹn muộn hơn / chưa hẹn) — việc hiện ngay ở Hôm nay.
 */
export async function recordProgramView(quoteId: string) {
  const s = await sql();
  const rows = await s.query<{ first: boolean; request_id: string; revision: number; sales_id: string | null }>(
    `UPDATE app.quote q SET view_count = view_count + 1, last_viewed_at = now(), first_viewed_at = COALESCE(first_viewed_at, now())
     FROM app.request r WHERE q.id = $1 AND r.id = q.request_id
     RETURNING (q.view_count = 1) AS first, q.request_id, q.revision, r.sales_id`,
    [quoteId],
  );
  const r = rows[0];
  if (!r?.first) return;
  await insertRow(s.query, "audit_log", { entity: "request", entityId: r.request_id, action: "quote.viewed", detail: { revision: r.revision } });
  const today = todayISO();
  await s.query(
    `UPDATE app.request SET next_follow_up_at = $2
     WHERE id = $1 AND status NOT IN ('WON', 'LOST') AND (next_follow_up_at IS NULL OR next_follow_up_at > $2)`,
    [r.request_id, today],
  );
  if (r.sales_id) await insertRow(s.query, "notification", { userId: r.sales_id, kind: "QUOTE_VIEWED", requestId: r.request_id, quoteId });
}
