import "server-only";
import { cleanupOAuth } from "../auth/oauth";
import { sql } from "./sql";

/** Việc chạy mỗi ngày (cron): dọn dữ liệu hết hạn */
export async function runDailyJobs() {
  const { query } = await sql();
  // Nhật ký thay đổi bảng (db/0165) chỉ cần cho so phiên bản, xoá bớt thì các server đọc lại 1 lần
  await query("DELETE FROM app.data_change WHERE at < now() - interval '1 day'").catch(() => {});
  // Ứng dụng AI bỏ dở, bộ đếm lượt thử, phiên đăng nhập đã hết hạn
  await cleanupOAuth(query);
  await query("DELETE FROM app.rate_limit WHERE reset_at < now()");
  await query("DELETE FROM app.session WHERE expires_at < now()");
}
