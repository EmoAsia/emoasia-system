import { insertRow } from "../data/rows";
import { emailDomain, emailFooter, withFooter, type MailMessage } from "../domain/email";
import { TEAMS, type Team, type User } from "../domain/types";
import { emailSendEnabled } from "../features";
import { ToolError, type ToolCtx } from "./tools";
import type { Tx } from "./write-tools";

/**
 * Tool `send_team_email` (docs/MCP.md): gửi thư nội bộ từ email công ty của người sở hữu kết nối,
 * chỉ tới người dùng đang hoạt động trong app (không nhận địa chỉ tự do → không gửi nhầm ra ngoài). Dùng cho lịch gửi tổng hợp việc.
 */
export interface Mailer {
  /** Chế độ + tên miền Workspace (src/lib/email/config.ts) */
  config: () => { mode: "live" | "log"; domains: string[] };
  deliver: (m: MailMessage) => Promise<{ status: "SENT" | "LOGGED" | "FAILED"; providerId?: string; error?: string }>;
}

export interface TeamEmailArgs {
  /** Tên / id người dùng, mã team, hoặc ALL */
  to: string[];
  subject: string;
  body: string;
}

const MAX_TEAM_RECIPIENTS = 50;
/** Số thư tối đa 1 người trong 24 giờ, chung với gửi từ giao diện */
const DAILY_LIMIT = 200;

export async function sendTeamEmail(c: ToolCtx, tx: Tx, mail: Mailer, a: TeamEmailArgs) {
  if (!emailSendEnabled(c.d.settings)) throw new ToolError("Gửi email từ app đang tắt (Quản trị › Tính năng)");
  const cfg = mail.config();
  const sendable = (u: User) => cfg.mode === "log" || cfg.domains.includes(emailDomain(u.email));
  if (!sendable(c.user)) throw new ToolError(`${c.user.email} không phải địa chỉ Gmail công ty`);

  const active = c.d.users.filter((u) => u.active);
  const picked = new Map<string, User>();
  for (const raw of a.to) {
    const v = raw.trim();
    const key = v.toUpperCase();
    let found: User[];
    if (key === "ALL") found = active.filter(sendable);
    else if ((TEAMS as readonly string[]).includes(key)) found = active.filter((u) => u.teams?.includes(key as Team) && sendable(u));
    else {
      found = active.filter((u) => u.id === v || u.name.toLowerCase() === v.toLowerCase());
      if (found.length > 1) throw new ToolError(`Có nhiều người tên "${v}" — dùng id (list_items kind=staff)`);
      if (found[0] && !sendable(found[0])) throw new ToolError(`${found[0].name} không có email công ty`);
    }
    if (!found.length) throw new ToolError(`Không có người nhận cho "${v}" — tên / id người dùng, ${TEAMS.join(", ")} hoặc ALL`);
    for (const u of found) picked.set(u.id, u);
  }
  if (!picked.size) throw new ToolError("Chọn người nhận");
  if (picked.size > MAX_TEAM_RECIPIENTS) throw new ToolError(`Tối đa ${MAX_TEAM_RECIPIENTS} người nhận`);

  const subject = a.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  const body = a.body.trim().slice(0, 20_000);
  if (!subject) throw new ToolError("Thiếu tiêu đề");
  if (!body) throw new ToolError("Nội dung trống");

  const [{ n }] = await tx((q) =>
    q<{ n: number }>(`SELECT count(*)::int AS n FROM app.email_log WHERE user_id = $1 AND status <> 'FAILED' AND created_at > now() - interval '1 day'`, [c.user.id]),
  );
  if (n >= DAILY_LIMIT) throw new ToolError(`Đã gửi ${n} email trong 24 giờ qua — quá giới hạn ${DAILY_LIMIT}`);

  const to = [...new Set([...picked.values()].map((u) => u.email.toLowerCase()))];
  const text = withFooter(body, emailFooter(c.user, c.d.settings));
  const res = await mail.deliver({ from: { name: c.user.name, email: c.user.email }, to, subject, text });
  let logged = true;
  try {
    await tx((q) =>
      insertRow(q, "email_log", {
        userId: c.user.id, kind: "TEAM", fromEmail: c.user.email, toEmails: JSON.stringify(to), subject, body: text,
        status: res.status, providerId: res.providerId, error: res.error,
      }),
    );
  } catch (e) {
    // Thư đã đi thì không được báo lỗi — AI / người dùng sẽ gửi lần hai
    console.error(`[email] ghi nhật ký lỗi (status=${res.status}): ${e instanceof Error ? e.message : String(e)}`);
    logged = false;
  }
  if (res.status === "FAILED") throw new ToolError(res.error ?? "Gửi email lỗi");
  return {
    ok: true,
    status: res.status,
    recipients: [...picked.values()].map((u) => u.name),
    ...(res.status === "LOGGED" ? { notice: "Chế độ thử — không gửi thật" } : {}),
    ...(logged ? {} : { warning: "Thư đã gửi nhưng chưa ghi được nhật ký — không cần gửi lại" }),
  };
}
