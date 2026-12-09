"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { buildReplyBody, pancakeMessagesUrl, redactToken } from "@/lib/integrations/pancake";
import { fetchPancakeMessages, storeMessages } from "@/lib/integrations/fetch-history";
import { upsertMessage } from "@/lib/integrations/process";
import { channelToken } from "@/lib/integrations/store";
import { canManageChatLeads, canReplyChat, canViewChat, chatLeadScope } from "@/lib/rbac";
import { isChatAssignedTo } from "@/lib/integrations/leads";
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

/** Sales: hội thoại chưa gắn request mà Pancake đang gán cho mình */
async function mineOnPancake(user: User, c: ConvRow): Promise<boolean> {
  return chatLeadScope(user) === "MINE" && (await isChatAssignedTo(c.id, user.id));
}

async function mayView(user: User, c: ConvRow): Promise<boolean> {
  const { r, b } = await tripOf(c);
  if (r) return canViewChat(user, r, b) || canManageChatLeads(user);
  return canManageChatLeads(user) || (await mineOnPancake(user, c));
}

async function mayReply(user: User, c: ConvRow): Promise<boolean> {
  const { r, b } = await tripOf(c);
  return canReplyChat(user, r, b) || (!r && (await mineOnPancake(user, c)));
}

async function tokenFor(c: ConvRow): Promise<{ pageId: string; token: string } | { error: string }> {
  try {
    const ch = await channelToken(c.channel_id);
    return ch ?? { error: "Trang Pancake chưa có token — Quản trị nhập ở Quản trị › Tích hợp" };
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
  if (!chatReplyEnabled((await db()).settings)) return { error: "Gửi tin từ app đang tắt (Quản trị › Tính năng) — trả lời khách trên Pancake" };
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

  const got = await fetchPancakeMessages(ch, c.external_id);
  if ("error" in got) return { error: got.error };
  const added = await storeMessages(c.id, got.messages);
  await audit(user.id, "chat_conversation", c.id, "sync_history", { fetched: got.messages.length, added });
  touch();
  return { ok: true, added };
}
