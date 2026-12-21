import "server-only";
import { insertRow, updateRow } from "./rows";
import type { Query } from "./sql";
import type { Booking, Lead, User } from "../domain/types";

/**
 * Ghi 1 tin đã gửi khách vào message_log (dòng Hoạt động). Request đang "Mới" (chưa có booking) → tự chuyển "Đã liên hệ".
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
    await updateRow(q, "request", r.id, { status: "CONTACTED" });
    await insertRow(q, "audit_log", { userId: user.id, entity: "request", entityId: r.id, action: "status", detail: { from: "NEW", to: "CONTACTED", auto: true } });
  }
  return id;
}
