import "server-only";
import { autoBookingStatus } from "../domain/auto-status";
import { todayISO } from "../domain/dates";
import { alertSilentChannels } from "../integrations/catch-up";
import { fromRow, insertRow, updateRow } from "./rows";
import { sql } from "./sql";
import type { Booking } from "../domain/types";

/** Việc chạy mỗi ngày (cron): tự chuyển trạng thái booking, dọn sự kiện webhook cũ, báo trang Pancake im lặng. Trả về số dòng đã đổi. */
export async function runDailyJobs(today = todayISO()) {
  const s = await sql();
  const rows = (await s.query("SELECT id, status, end_date FROM app.booking WHERE status = 'RECEIVED' AND end_date < $1::date", [today])).map((r) =>
    fromRow<Pick<Booking, "id" | "status" | "endDate">>(r),
  );
  let changed = 0;
  await s.tx(async (q) => {
    for (const b of rows) {
      const to = autoBookingStatus(b, today);
      if (!to) continue;
      await updateRow(q, "booking", b.id, { status: to });
      await insertRow(q, "audit_log", { entity: "booking", entityId: b.id, action: "status", detail: { from: b.status, to, auto: true } });
      changed++;
    }
  });
  // Nhật ký thay đổi bảng (db/0165) chỉ cần cho so phiên bản, xoá bớt thì các server đọc lại 1 lần
  await s.query("DELETE FROM app.data_change WHERE at < now() - interval '1 day'").catch(() => {});
  // Sự kiện webhook thô: tin đã nằm ở chat_message (chống trùng theo id tin), giữ 30 ngày để tra lỗi; sự kiện lỗi giữ 90 ngày
  const events = await s.query(
    `DELETE FROM app.chat_event WHERE id IN (SELECT id FROM app.chat_event
      WHERE (processed_at IS NOT NULL AND error IS NULL AND received_at < now() - interval '30 days') OR received_at < now() - interval '90 days' LIMIT 20000) RETURNING id`,
  );
  const silentChannels = await alertSilentChannels();
  return { bookingsDone: changed, eventsDeleted: events.length, silentChannels };
}
