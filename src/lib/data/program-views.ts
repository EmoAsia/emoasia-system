import "server-only";
import { insertRow } from "./rows";
import { sql } from "./sql";

/**
 * Ghi 1 lượt khách mở chương trình. Lần mở đầu tiên: ghi lịch sử + báo cho sales phụ trách.
 * Người trong công ty (đang đăng nhập) xem thử thì không tính.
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
  if (r.sales_id) await insertRow(s.query, "notification", { userId: r.sales_id, kind: "QUOTE_VIEWED", requestId: r.request_id, quoteId });
}
