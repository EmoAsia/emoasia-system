import "server-only";
import { buildMime, type MailMessage } from "../domain/email";
import { emailConfig } from "./config";
import { gmailSend } from "./gmail";

export type EmailStatus = "SENT" | "LOGGED" | "FAILED";

/**
 * Gửi 1 thư theo chế độ hiện tại: live → Gmail API (người gửi = m.from.email); log → không gửi, chỉ trả LOGGED.
 * Không ném lỗi: lỗi trả trong `error` để action ghi lại và báo người dùng.
 */
export async function deliverEmail(m: MailMessage): Promise<{ status: EmailStatus; providerId?: string; error?: string }> {
  const cfg = emailConfig();
  if (cfg.mode === "log") {
    console.info(`[email:log] from=${m.from.email} to=${m.to.length} cc=${m.cc?.length ?? 0} subject_len=${m.subject.length}`);
    return { status: "LOGGED" };
  }
  try {
    const providerId = await gmailSend(m.from.email, buildMime(m));
    return { status: "SENT", providerId };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[email] gửi lỗi from=${m.from.email}: ${error}`);
    return { status: "FAILED", error };
  }
}
