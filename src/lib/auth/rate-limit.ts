import type { Query } from "../data/sql";

/**
 * Đếm 1 lượt cho `key` (bảng app.rate_limit), tính từ lượt đầu trong `minutes` phút. `over` = đã quá `max` lượt; hết giờ thì đếm lại từ đầu.
 * Một câu lệnh nên nhiều lượt gửi cùng lúc vẫn đếm đủ.
 */
export async function hit(q: Query, key: string, max: number, minutes: number): Promise<{ hits: number; over: boolean }> {
  const [r] = await q<{ hits: number }>(
    `INSERT INTO app.rate_limit AS l (key, hits, reset_at) VALUES ($1, 1, now() + make_interval(mins => $2))
     ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN l.reset_at <= now() THEN 1 ELSE l.hits + 1 END,
       reset_at = CASE WHEN l.reset_at <= now() THEN EXCLUDED.reset_at ELSE l.reset_at END
     RETURNING hits`,
    [key, minutes],
  );
  return { hits: r.hits, over: r.hits > max };
}

/** Lượt vừa rồi thành công: xoá các bộ đếm `clear`, trả lại 1 lượt cho `refund` */
export async function settle(q: Query, clear: string[], refund?: string) {
  await q("DELETE FROM app.rate_limit WHERE key = ANY($1)", [clear]);
  if (refund) await q("UPDATE app.rate_limit SET hits = greatest(hits - 1, 0) WHERE key = $1", [refund]);
}
