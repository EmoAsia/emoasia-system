import "server-only";
import { todayISO } from "../domain/dates";
import { stateAfter } from "../domain/request-list";
import { lockRequest, saveState } from "./request-state";
import { insertRow } from "./rows";
import type { Query } from "./sql";
import type { Booking, Lead, User } from "../domain/types";

/**
 * Ghi 1 tin đã gửi khách vào message_log (dòng Hoạt động). Request đang "Mới" (chưa có booking) → tự chuyển "Đã liên hệ", chưa hẹn thì hẹn nhắc lại hôm sau.
 * Dùng chung cho logMessage (mở WhatsApp / email / sao chép) và email gửi từ app.
 */
export async function recordMessage(
  q: Query,
  user: Pick<User, "id">,
  r: Lead | undefined,
  b: Booking | undefined,
  m: { templateId?: string; channel: "WHATSAPP" | "EMAIL" | "COPY"; body: string; emailStatus?: "SENT" | "LOGGED"; emailTo?: string },
): Promise<string> {
  const id = await insertRow(q, "message_log", { requestId: r?.id, bookingId: b?.id, userId: user.id, templateId: m.templateId, channel: m.channel, body: m.body, emailStatus: m.emailStatus, emailTo: m.emailTo });
  if (r && r.status === "NEW" && !b) {
    const cur = await lockRequest(q, r.id);
    if (cur?.state.status === "NEW") await saveState(q, r.id, cur.state, stateAfter(cur.state, "CONTACTED", {}, todayISO()), "status", { userId: user.id }, { auto: true });
  }
  return id;
}
