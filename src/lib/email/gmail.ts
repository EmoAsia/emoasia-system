import "server-only";
import { base64url } from "../domain/email";
import { googleToken } from "../google/service-account";

/**
 * Gửi qua Gmail API bằng service account có domain-wide delegation (chỉ quyền gmail.send):
 * ký JWT với sub = địa chỉ người gửi → access token → users.messages.send. Thư nằm trong Sent của người gửi,
 * khách trả lời về thẳng Gmail của họ. App không đọc hộp thư.
 */
const SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** Gửi thư MIME đã dựng, trả về id thư của Gmail */
export async function gmailSend(sender: string, mime: string): Promise<string> {
  const token = await googleToken(SCOPE, sender);
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(mime) }),
  });
  const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok || !j.id) throw new Error(`Gmail không gửi được: ${j.error?.message ?? res.status}`);
  return j.id;
}
