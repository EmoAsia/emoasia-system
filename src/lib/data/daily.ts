import "server-only";
import { sql } from "./sql";

/** Việc chạy mỗi ngày (cron): nhật ký thay đổi bảng (db/0165) chỉ cần cho so phiên bản, xoá bớt thì các server đọc lại 1 lần */
export async function runDailyJobs() {
  await (await sql()).query("DELETE FROM app.data_change WHERE at < now() - interval '1 day'").catch(() => {});
}
