import "server-only";
import { insertRow } from "../data/rows";
import type { Query } from "../data/sql";

/** Thông báo của mục Nhân sự (không gắn chuyến đi): người gây ra thay đổi và tài khoản đã khoá không nhận */
export async function notifyHr(q: Query, to: (string | undefined)[], actorId: string | undefined, text: string, link: string) {
  const ids = [...new Set(to)].filter((x): x is string => !!x && x !== actorId);
  if (!ids.length) return;
  const on = await q<{ id: string }>("SELECT id FROM app.app_user WHERE active AND id = ANY($1::uuid[])", [ids]);
  for (const u of on) await insertRow(q, "notification", { userId: u.id, actorId, kind: "SYSTEM", text: text.slice(0, 600), link });
}

/** Nhắc tự động: cron chạy lại thì không nhắc hai lần */
export async function remindOnce(q: Query, userId: string | undefined, text: string, link: string) {
  if (userId && !(await q("SELECT 1 FROM app.notification WHERE user_id = $1 AND text = $2 LIMIT 1", [userId, text])).length) await notifyHr(q, [userId], undefined, text, link);
}
