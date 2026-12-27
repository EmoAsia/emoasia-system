import { emailDomain, mentionEmail, noticeSender, type MailMessage } from "../domain/email";
import type { Booking, Lead, Settings, User } from "../domain/types";
import { emailSendEnabled } from "../features";
import { bookingUrl, leadUrl } from "../trip-nav";
import { insertRow } from "./rows";
import type { Query } from "./sql";

/** Cách gửi (src/lib/email) — truyền vào để test và MCP dùng chung */
export interface Mailer {
  config: () => { mode: "live" | "log"; domains: string[] };
  deliver: (m: MailMessage) => Promise<{ status: "SENT" | "LOGGED" | "FAILED"; providerId?: string; error?: string }>;
}
type Tx = <T>(fn: (q: Query) => Promise<T>) => Promise<T>;

export interface MentionMail {
  actor: User;
  /** Người được nhắc */
  to: User[];
  noteId: string;
  body: string;
  r?: Lead;
  b?: Booking;
  settings: Settings;
  /** Gốc địa chỉ app */
  baseUrl: string;
}

/**
 * Email cho người được @nhắc tên (docs/EMAIL.md): từ địa chỉ chung, trả lời về Gmail người viết. Gọi sau khi ghi chú đã lưu.
 * Chỉ gửi tới email công ty (ghi chú có thông tin khách). Không gửi thêm khi trong 10 phút đã có thư về cùng chuyến
 * và người nhận còn tin nhắc trước chưa đọc. Không ném lỗi: thư lỗi không ảnh hưởng ghi chú / thông báo trong app.
 */
export async function emailMentions(tx: Tx, mail: Mailer, m: MentionMail): Promise<void> {
  if (!emailSendEnabled(m.settings)) return;
  const cfg = mail.config();
  const internal = (u: User) => cfg.mode === "log" || cfg.domains.includes(emailDomain(u.email));
  const { actor, r, b } = m;
  // Code tour cho dễ nhận (đã có ngày đi, tên khách, số khách); chưa có thì số booking / tên khách
  const where = b ? b.code || b.bookingNo || b.customerName : r!.code || r!.customerName;
  const url = m.baseUrl.replace(/\/$/, "") + (b ? bookingUrl(b) : leadUrl(r!));
  await Promise.all(
    m.to.filter((u) => u.active && u.id !== actor.id && internal(u)).map(async (u) => {
      try {
        const to = u.email.toLowerCase();
        const recent = await tx((q) =>
          q(
            `SELECT 1 WHERE EXISTS (
               SELECT 1 FROM app.email_log WHERE kind = 'NOTICE' AND status <> 'FAILED' AND to_emails ? $1 AND created_at > now() - interval '10 minutes'
                  AND booking_id IS NOT DISTINCT FROM $2::uuid AND request_id IS NOT DISTINCT FROM $3::uuid)
             AND EXISTS (
               SELECT 1 FROM app.notification WHERE user_id = $4 AND kind = 'MENTION' AND read_at IS NULL AND note_id <> $5 AND created_at > now() - interval '10 minutes'
                  AND booking_id IS NOT DISTINCT FROM $2::uuid AND request_id IS NOT DISTINCT FROM $3::uuid)`,
            [to, b?.id ?? null, r?.id ?? null, u.id, m.noteId],
          ),
        );
        if (recent.length) return;
        const msg: MailMessage = {
          from: noticeSender(actor, cfg.domains),
          to: [to],
          replyTo: internal(actor) ? actor.email : undefined,
          ...mentionEmail({ actor: actor.name, where, body: m.body, url }),
        };
        const res = await mail.deliver(msg);
        await tx((q) =>
          insertRow(q, "email_log", {
            userId: actor.id, kind: "NOTICE", requestId: r?.id, bookingId: b?.id, fromEmail: msg.from.email,
            toEmails: JSON.stringify(msg.to), subject: msg.subject, body: msg.text, status: res.status, providerId: res.providerId, error: res.error,
          }),
        );
      } catch (e) {
        console.error(`[email] thư nhắc tên lỗi: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );
}
