import "server-only";
import { cleanupOAuth } from "../auth/oauth";
import { alertSilentChannels } from "../integrations/catch-up";
import { sql } from "./sql";

/** Việc chạy mỗi ngày (cron): dọn dữ liệu hết hạn, báo trang Pancake im lặng */
export async function runDailyJobs() {
  const { query } = await sql();
  // Nhật ký thay đổi bảng (db/0165) chỉ cần cho so phiên bản, xoá bớt thì các server đọc lại 1 lần
  await query("DELETE FROM app.data_change WHERE at < now() - interval '1 day'").catch(() => {});
  // Ứng dụng AI bỏ dở, bộ đếm lượt thử, phiên đăng nhập đã hết hạn
  await cleanupOAuth(query);
  await query("DELETE FROM app.rate_limit WHERE reset_at < now()");
  await query("DELETE FROM app.session WHERE expires_at < now()");
  // Sự kiện webhook thô: tin đã nằm ở chat_message (chống trùng theo id tin), giữ 30 ngày để tra lỗi; sự kiện lỗi giữ 90 ngày
  await query(
    `DELETE FROM app.chat_event WHERE id IN (SELECT id FROM app.chat_event
      WHERE (processed_at IS NOT NULL AND error IS NULL AND received_at < now() - interval '30 days') OR received_at < now() - interval '90 days' LIMIT 20000)`,
  );
  await alertSilentChannels();
}
