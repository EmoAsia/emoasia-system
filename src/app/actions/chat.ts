"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { buildReplyBody, pancakeMessagesUrl, parseMessagesResponse, redactToken } from "@/lib/integrations/pancake";
import { upsertMessage } from "@/lib/integrations/process";
import { channelToken } from "@/lib/integrations/store";
import { canManageChatLeads, canReplyChat, canViewChat } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { chatReplyEnabled } from "@/lib/features";
import type { User } from "@/lib/domain/types";

type Result = { ok?: boolean; error?: string; added?: number };

interface ConvRow {
  id: string;
  channel_id: string;
  external_id: string;
  type: string;
  request_id: string | null;
}

async function loadConv(id: string): Promise<ConvRow | undefined> {
  const [c] = await (await sql()).query<ConvRow>(
    "SELECT id, channel_id, external_id, type, request_id FROM app.chat_conversation WHERE id = $1::uuid",
    [id],
  );
  return c;
}

/** Chuyến đi gắn với hội thoại (nếu có) */
async function tripOf(c: ConvRow) {
  if (!c.request_id) return {};
  const d = await db();
  const r = d.requests.find((x) => x.id === c.request_id);
  const b = r?.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  return { r, b };
}

async function mayView(user: User, c: ConvRow): Promise<boolean> {
  const { r, b } = await tripOf(c);
  if (r) return canViewChat(user, r, b) || canManageChatLeads(user);
  return canManageChatLeads(user);
}

async function mayReply(user: User, c: ConvRow): Promise<boolean> {
  const { r, b } = await tripOf(c);
  return canReplyChat(user, r, b);
}

async function tokenFor(c: ConvRow): Promise<{ pageId: string; token: string } | { error: string }> {
  try {
    const ch = await channelToken(c.channel_id);
    return ch ?? { error: "Trang Pancake chưa có token — Quản trị nhập ở Cài đặt › Tích hợp" };
  } catch {
    return { error: "Không giải mã được token ở môi trường này (chỉ bản production có khoá)" };
  }
}

function touch() {
  revalidatePath("/", "layout");
}

/** Trả lời khách qua Pancake (inbox: tin nhắn; comment: trả lời dưới comment gần nhất của khách) */
export async function sendChatReply(conversationId: string, text: string, templateId?: string): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c) return { error: "Không tìm thấy hội thoại" };
  if (!chatReplyEnabled((await db()).settings)) return { error: "Gửi tin từ app đang tắt (Cài đặt › Thông số) — trả lời khách trên Pancake" };
  if (!(await mayReply(user, c))) return { error: "Bạn không có quyền trả lời khách" };
  const body = text.trim();
  if (!body) return { error: "Tin trống" };
  if (body.length > 2000) return { error: "Tin quá dài (tối đa 2000 ký tự)" };

  let commentId: string | undefined;
  if (c.type === "COMMENT") {
    const [m] = await (await sql()).query<{ external_id: string }>(
      "SELECT external_id FROM app.chat_message WHERE conversation_id = $1 AND from_customer ORDER BY sent_at DESC LIMIT 1",
      [c.id],
    );
    commentId = m?.external_id;
  }
  let payload: Record<string, string>;
  try {
    payload = buildReplyBody(c.type, body, commentId);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const ch = await tokenFor(c);
  if ("error" in ch) return { error: ch.error };

  let sentId: string | undefined;
  try {
    const res = await fetch(pancakeMessagesUrl(ch.pageId, c.external_id, ch.token), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const raw = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(raw);
    } catch {
      /* không phải JSON */
    }
    if (!res.ok || json.success === false) {
      const why = String(json.message ?? json.message_code ?? raw).slice(0, 300);
      await audit(user.id, "chat_conversation", c.id, "reply_failed", { status: res.status, error: redactToken(why, ch.token) });
      return { error: `Pancake từ chối: ${redactToken(why, ch.token) || `HTTP ${res.status}`}` };
    }
    sentId = typeof json.id === "string" && json.id ? json.id : undefined;
  } catch (e) {
    return { error: `Không gửi được: ${redactToken(String(e).slice(0, 200), ch.token)}` };
  }

  await (await sql()).tx((q) =>
    upsertMessage(
      q,
      c.id,
      { externalId: sentId ?? `app:${randomUUID()}`, fromCustomer: false, senderName: user.name, body, sentAt: new Date().toISOString(), phones: [], emails: [] },
      user.id,
    ),
  );
  await audit(user.id, "chat_conversation", c.id, "reply", { chars: body.length, templateId: templateId || undefined, requestId: c.request_id ?? undefined });
  touch();
  return { ok: true };
}

/** Tải lịch sử tin từ Pancake (tin trước khi nối webhook), tối đa 300 tin gần nhất */
export async function syncChatHistory(conversationId: string): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c) return { error: "Không tìm thấy hội thoại" };
  if (!(await mayView(user, c))) return { error: "Bạn không có quyền" };
  const ch = await tokenFor(c);
  if ("error" in ch) return { error: ch.error };

  const all = new Map<string, ReturnType<typeof parseMessagesResponse>[number]>();
  try {
    for (let page = 0; page < 10; page++) {
      const res = await fetch(pancakeMessagesUrl(ch.pageId, c.external_id, ch.token, all.size || undefined), {
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) return { error: `Pancake trả lỗi HTTP ${res.status}` };
      const list = parseMessagesResponse(await res.json(), ch.pageId);
      const before = all.size;
      for (const m of list) all.set(m.externalId, m);
      if (list.length < 30 || all.size === before) break;
      await new Promise((r) => setTimeout(r, 250)); // giới hạn 5 lần / giây / trang
    }
  } catch (e) {
    return { error: `Không tải được: ${redactToken(String(e).slice(0, 200), ch.token)}` };
  }

  const s = await sql();
  const added = await s.tx(async (q) => {
    let n = 0;
    for (const m of all.values()) if (await upsertMessage(q, c.id, m)) n++;
    // Tính lại số tin / thời điểm tin cuối của khách theo dữ liệu đầy đủ
    await q(
      `UPDATE app.chat_conversation SET history_synced_at = now(), updated_at = now(),
         customer_message_count = (SELECT count(*) FROM app.chat_message WHERE conversation_id = $1 AND from_customer),
         last_customer_message_at = (SELECT max(sent_at) FROM app.chat_message WHERE conversation_id = $1 AND from_customer),
         last_message_at = (SELECT max(sent_at) FROM app.chat_message WHERE conversation_id = $1)
       WHERE id = $1`,
      [c.id],
    );
    return n;
  });
  await audit(user.id, "chat_conversation", c.id, "sync_history", { fetched: all.size, added });
  touch();
  return { ok: true, added };
}
