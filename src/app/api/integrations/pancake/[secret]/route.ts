import { NextResponse, after } from "next/server";
import { sha256 } from "@/lib/crypto";
import { runChatDirectory } from "@/lib/integrations/directory";
import { runChatHistory } from "@/lib/integrations/history-job";
import { channelsForWebhook, recordEvent } from "@/lib/integrations/store";
import { processChatEvents } from "@/lib/integrations/process";
import { PANCAKE_WEBHOOK_IP, clientIp, parsePancakeEvent } from "@/lib/integrations/pancake";

export const dynamic = "force-dynamic";
/** Tải chat cũ chạy tiếp sau khi đã trả 200 (`after`) */
export const maxDuration = 120;

/**
 * Webhook Pancake: /api/integrations/pancake/<mã bí mật>.
 * Pancake không ký sự kiện → xác thực bằng mã bí mật dài trong URL (lưu dạng băm) + IP nguồn cố định của Pancake.
 * Chỉ LƯU sự kiện thô và trả 200 ngay (Pancake tự tắt webhook nếu lỗi / chậm nhiều); xử lý (tạo lead…) làm sau.
 */
async function auth(req: Request, secret: string) {
  if (!secret || secret.length < 20) return { error: NextResponse.json({ ok: false }, { status: 404 }) };
  const channels = await channelsForWebhook(sha256(secret));
  if (channels.length === 0) return { error: NextResponse.json({ ok: false }, { status: 404 }) };
  // Chạy local (không có DATABASE_URL) thì không kiểm tra IP để thử được
  const ip = clientIp(req.headers.get("x-forwarded-for"), req.headers.get("x-real-ip"));
  if (process.env.DATABASE_URL && ip !== PANCAKE_WEBHOOK_IP) return { error: NextResponse.json({ ok: false }, { status: 403 }) };
  return { channels };
}

export async function POST(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const a = await auth(req, (await params).secret);
  if ("error" in a) return a.error;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: true, ignored: "invalid json" });
  }
  const info = parsePancakeEvent(body);
  if (!info) return NextResponse.json({ ok: true, ignored: "unknown payload" });
  // Sự kiện của trang khác / trang đang tắt: nhận (200) nhưng bỏ qua
  const ch = a.channels.find((c) => c.pageId === info.pageId) ?? (info.eventType === "subscription" ? a.channels[0] : undefined);
  if (!ch || !ch.active) return NextResponse.json({ ok: true, ignored: "page not enabled" });
  try {
    const id = await recordEvent(ch.id, info, body);
    // Dựng hội thoại ngay (vài câu lệnh, nhanh); lỗi thì để trang Lead xử lý lại sau, vẫn trả 200
    if (id) await processChatEvents({ ids: [id] }).catch(() => {});
    // Vercel chỉ có cron hằng ngày: mỗi tin khách về là một nhịp cho tác vụ tải danh bạ, chat cũ (không có việc thì chỉ tốn 1 câu lệnh)
    after(() => runChatDirectory().catch(() => 0).then(() => runChatHistory()).catch(() => 0));
    return NextResponse.json({ ok: true, duplicate: !id });
  } catch {
    // Lỗi DB: trả 500 để Pancake gửi lại sau
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** Pancake có thể gọi thử URL khi cấu hình */
export async function GET(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const a = await auth(req, (await params).secret);
  if ("error" in a) return a.error;
  return NextResponse.json({ ok: true });
}
