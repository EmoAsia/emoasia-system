import "server-only";
import { cleanupOAuth } from "../auth/oauth";
import { todayISO } from "../domain/dates";
import { runContractDaily, runHrDaily } from "../hr/daily";
import { runPayrollDaily } from "../hr/payroll-daily";
import { alertSilentChannels } from "../integrations/catch-up";
import { processChatEvents } from "../integrations/process";
import { sql } from "./sql";
import { notifyRoles } from "./trip-notify";

/** Việc chạy mỗi ngày (cron): dọn dữ liệu hết hạn, xử lý nốt tin Pancake còn tồn. Một việc hỏng không chặn việc sau; trả tên việc hỏng */
export async function runDailyJobs(): Promise<{ failed: string[] }> {
  const { query } = await sql();
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      console.error(`cron ${name}`, e);
      failed.push(name);
    }
  };
  // Nhật ký thay đổi bảng (db/0165) chỉ cần cho so phiên bản, xoá bớt thì các server đọc lại 1 lần. Giữ dòng mới nhất của mỗi bảng:
  // xoá sạch thì phiên bản về "chưa đổi lần nào", server nào còn giữ dữ liệu từ lúc đó sẽ tưởng là mới
  await step("data_change", () => query("DELETE FROM app.data_change c WHERE at < now() - interval '1 day' AND id < (SELECT max(x.id) FROM app.data_change x WHERE x.tbl = c.tbl)"));
  // Ứng dụng AI bỏ dở, bộ đếm lượt thử, phiên đăng nhập đã hết hạn
  await step("oauth", () => cleanupOAuth(query));
  await step("rate_limit", () => query("DELETE FROM app.rate_limit WHERE reset_at < now()"));
  await step("session", () => query("DELETE FROM app.session WHERE expires_at < now()"));
  // Thông báo đã đọc: chuông chỉ hiện tin gần đây
  await step("notification", () => query("DELETE FROM app.notification WHERE read_at < now() - interval '90 days'"));
  // Tin webhook dựng hội thoại lỗi lúc nhận: thử lại cả khi không ai mở Pancake Leads; thôi hẳn (quá 1 ngày vẫn lỗi) thì báo Quản trị
  await step("chat_event", async () => {
    await processChatEvents({ limit: 1000 });
    const [r] = await query<{ n: number }>("SELECT count(*)::int AS n FROM app.chat_event WHERE error IS NOT NULL AND processed_at > now() - interval '1 day'");
    if (Number(r?.n) > 0) await notifyRoles(query, ["ADMIN"], undefined, `${r.n} tin Pancake không đọc được, mở hội thoại trên Pancake để kiểm tra`, "/admin/integrations");
  });
  // Sự kiện webhook thô: tin đã nằm ở chat_message (chống trùng theo id tin), giữ 1 ngày (Pancake gửi lại, đọc lại khi lỗi), cần xem cũ hơn thì tải lại từ Pancake; sự kiện lỗi giữ 90 ngày
  await step("chat_event_old", () => query(
    `DELETE FROM app.chat_event WHERE id IN (SELECT id FROM app.chat_event
      WHERE (processed_at IS NOT NULL AND error IS NULL AND received_at < now() - interval '1 day') OR received_at < now() - interval '90 days' LIMIT 20000)`,
  ));
  await step("silent_channels", alertSilentChannels);
  await step("hr", () => runHrDaily(todayISO()));
  await step("contracts", () => runContractDaily(todayISO()));
  await step("payroll", () => runPayrollDaily(todayISO()));
  return { failed };
}
