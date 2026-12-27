/**
 * Email gửi từ app (docs/EMAIL.md): hàm thuần — tách / kiểm địa chỉ, chuyển chữ sang HTML, dựng thư MIME.
 * Gửi thật nằm ở src/lib/email (Gmail API của Workspace).
 */

const EMAIL_RE = /^[^\s@<>(),;:"[\]\\]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export const isEmail = (s: string) => EMAIL_RE.test(s.trim()) && s.trim().length <= 254;

/** Tối đa địa chỉ mỗi ô (To / CC) */
export const MAX_RECIPIENTS = 10;

/** "a@x.com, b@y.com; c@z.com" → địa chỉ hợp lệ (bỏ trùng, chữ thường) + phần không hợp lệ */
export function parseEmailList(s: string | undefined): { ok: string[]; bad: string[] } {
  const ok: string[] = [];
  const bad: string[] = [];
  for (const raw of (s ?? "").split(/[,;\s]+/)) {
    const v = raw.trim().replace(/^<|>$/g, "");
    if (!v) continue;
    if (!isEmail(v)) bad.push(v);
    else if (!ok.includes(v.toLowerCase())) ok.push(v.toLowerCase());
  }
  return { ok, bad };
}

export const emailDomain = (email: string) => email.trim().toLowerCase().split("@")[1] ?? "";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Chữ thường → HTML gọn: đoạn theo dòng trống, xuống dòng giữ nguyên, link bấm được */
export function textToHtml(text: string): string {
  const linkify = (line: string) =>
    // Tách link trước khi escape: escape trước thì &quot; / &gt; dính vào cuối link
    line.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g).map((x, i) => (i % 2 ? `<a href="${esc(x)}">${esc(x)}</a>` : esc(x))).join("");
  const paras = text.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  const body = paras.map((p) => `<p style="margin:0 0 12px">${p.split("\n").map(linkify).join("<br>")}</p>`).join("\n");
  return `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">\n${body}\n</body></html>`;
}

/** Cuối thư: người gửi + thông tin công ty (Gmail API không tự thêm chữ ký Gmail) */
export function emailFooter(
  sender: { name: string; email: string; whatsapp?: string },
  company: { companyName?: string; companyWebsite?: string; companyPhone?: string },
): string {
  const lines = ["--", sender.name, company.companyName || "EmoAsia Travel"];
  const contact = [sender.whatsapp && `WhatsApp ${sender.whatsapp}`, sender.email].filter(Boolean).join(" · ");
  if (contact) lines.push(contact);
  if (company.companyWebsite) lines.push(company.companyWebsite);
  return lines.join("\n");
}

/** Ghép thân thư + chân thư (chân thư bỏ qua khi nội dung đã có) */
export function withFooter(body: string, footer: string): string {
  const b = body.trimEnd();
  return b.includes(footer) ? b : `${b}\n\n${footer}`;
}

// ---------------- Thông báo app tự gửi ----------------

/** Hộp thư chung của app: admin@ ở tên miền Workspace đầu tiên (phải là tài khoản thật, không phải alias — gửi bằng delegation) */
export function noticeSender(actor: { name: string; email: string }, domains: string[]): { name: string; email: string } {
  return { name: `${actor.name} (EmoAsia App)`, email: `admin@${domains[0] ?? emailDomain(actor.email)}` };
}

/** Thư báo được @nhắc tên trong internal note */
export function mentionEmail(m: { actor: string; where: string; body: string; url: string }): { subject: string; text: string; html: string } {
  const foot = `Trả lời thư này sẽ về Gmail của ${m.actor}, không vào ghi chú.`;
  const p = (s: string, css = "") => `<p style="margin:0 0 12px;${css}">${s}</p>`;
  return {
    subject: `${m.actor} nhắc bạn ở ${m.where}`,
    text: `${m.actor} nhắc bạn ở ${m.where}:\n\n${m.body}\n\nMở ghi chú: ${m.url}\n\n${foot}`,
    html: `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">
${p(`<b>${esc(m.actor)}</b> nhắc bạn ở <b>${esc(m.where)}</b>`)}
${p(esc(m.body).replace(/\r?\n/g, "<br>"), "padding:10px 12px;border-left:3px solid #c9a227;background:#fdf8e7")}
${p(`<a href="${esc(m.url)}" style="display:inline-block;padding:8px 16px;border-radius:6px;background:#1e3a5f;color:#ffffff;text-decoration:none">Mở ghi chú</a>`)}
${p(esc(foot), "font-size:12px;color:#6b7280")}
</body></html>`,
  };
}

// ---------------- MIME ----------------

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();

/** Tiêu đề / tên có dấu → encoded-word (RFC 2047), chữ ASCII giữ nguyên */
export function encodeHeader(s: string): string {
  const clean = s.replace(/[\r\n]+/g, " ");
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  // Chia theo ký tự (không cắt giữa ký tự UTF-8), mỗi đoạn ≤ 45 byte → ≤ 75 ký tự sau mã hoá
  const parts: string[] = [];
  let cur = "";
  for (const ch of clean) {
    if (Buffer.byteLength(cur + ch, "utf8") > 45) {
      parts.push(cur);
      cur = "";
    }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.map((p) => `=?UTF-8?B?${b64(p)}?=`).join("\r\n ");
}

const addr = (a: { name?: string; email: string }) => {
  if (!a.name) return a.email;
  // eslint-disable-next-line no-control-regex
  const name = /^[\x20-\x7e]*$/.test(a.name) ? `"${a.name.replace(/["\\]/g, "")}"` : encodeHeader(a.name);
  return `${name} <${a.email}>`;
};

export interface MailMessage {
  from: { name?: string; email: string };
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
}

/** Dựng thư RFC 5322 (multipart/alternative: chữ thường + HTML), dùng cho Gmail API users.messages.send */
export function buildMime(m: MailMessage, opts: { boundary?: string; date?: Date } = {}): string {
  const boundary = opts.boundary ?? `emo_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const html = m.html ?? textToHtml(m.text);
  const head = [
    `From: ${addr(m.from)}`,
    `To: ${m.to.join(", ")}`,
    m.cc?.length ? `Cc: ${m.cc.join(", ")}` : "",
    m.replyTo ? `Reply-To: ${m.replyTo}` : "",
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${(opts.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].filter(Boolean);
  const part = (type: string, content: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset="UTF-8"`, "Content-Transfer-Encoding: base64", "", wrap76(b64(content))].join("\r\n");
  return [...head, "", part("text/plain", m.text), part("text/html", html), `--${boundary}--`, ""].join("\r\n");
}

/** base64url (Gmail API nhận trường raw dạng này) */
export const base64url = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
