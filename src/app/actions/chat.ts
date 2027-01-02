"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { buildReplyBody, pancakeConversationTagsUrl, pancakeMessagesUrl, redactToken, tagIdList } from "@/lib/integrations/pancake";
import { ensureHistory, fetchPancakeMessages, storeMessages } from "@/lib/integrations/fetch-history";
import { upsertMessage } from "@/lib/integrations/process";
import { channelToken } from "@/lib/integrations/store";
import { canManageChatLeads, canReplyChat, canViewChat, chatLeadScope } from "@/lib/rbac";
import { chatConversations } from "@/lib/integrations/chat";
import { chatTagTotals, isMyChat, listChatLeads } from "@/lib/integrations/leads";
import { pancakeTagMap, tagOptions } from "@/lib/integrations/tags";
import { tagChange } from "@/lib/domain/chat-tags";
import { requireUser } from "@/lib/session";
import { aiAssistEnabled, chatReplyEnabled } from "@/lib/features";
import { draftReply, replyKey } from "@/lib/ai/chat-reply";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { toursData } from "@/lib/data/tours";
import { aiModelFor } from "@/lib/domain/ai-models";
import { cleanDraft, contactInChat, draftWarnings, replyAiInput, replyFacts, type ReplyFacts } from "@/lib/domain/chat-reply";
import { diffDays } from "@/lib/domain/dates";
import { headCount } from "@/lib/domain/guests";
import { leadTranscript } from "@/lib/domain/lead-fill";
import { paxText } from "@/lib/domain/pax-range";
import { currentThread } from "@/lib/inbox";
import { maskContacts } from "@/lib/mcp/mask";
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

/** Sales: hội thoại chưa gắn chuyến nào mà Pancake đang gán cho mình */
async function mineOnPancake(user: User, c: ConvRow): Promise<boolean> {
  return chatLeadScope(user) === "MINE" && (await isMyChat(c.id, user.id));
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

  // Giữ chỗ tin trước khi gọi Pancake: bấm gửi 2 lần (mạng chậm, 2 tab) thì lần sau thấy tin đang gửi, khách không nhận 2 tin giống nhau
  const s = await sql();
  const pendingId = `app:${randomUUID()}`;
  const reserved = await s.tx(async (q) => {
    await q("SELECT 1 FROM app.chat_conversation WHERE id = $1::uuid FOR UPDATE", [c.id]);
    const rows = await q(
      `INSERT INTO app.chat_message (conversation_id, external_id, from_customer, sender_name, body, sent_at, sent_by_id)
       SELECT $1::uuid, $2, false, $3, $4, now(), $5::uuid
        WHERE NOT EXISTS (SELECT 1 FROM app.chat_message WHERE conversation_id = $1::uuid AND sent_by_id = $5::uuid AND body = $4 AND sent_at > now() - interval '15 seconds')
       RETURNING id`,
      [c.id, pendingId, user.name, body, user.id],
    );
    return rows.length > 0;
  });
  if (!reserved) return { error: "Tin giống hệt vừa được gửi" };
  const release = () => s.query("DELETE FROM app.chat_message WHERE conversation_id = $1::uuid AND external_id = $2", [c.id, pendingId]);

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
      await release();
      await audit(user.id, "chat_conversation", c.id, "reply_failed", { status: res.status, error: redactToken(why, ch.token) });
      return { error: `Pancake từ chối: ${redactToken(why, ch.token) || `HTTP ${res.status}`}` };
    }
    sentId = typeof json.id === "string" && json.id ? json.id : undefined;
  } catch (e) {
    await release();
    return { error: `Không gửi được: ${redactToken(String(e).slice(0, 200), ch.token)}` };
  }

  await s.tx(async (q) => {
    // Có id thật của Pancake → thay tin giữ chỗ (webhook báo lại cùng id có thể đã đến trước)
    if (sentId) await q("DELETE FROM app.chat_message WHERE conversation_id = $1::uuid AND external_id = $2", [c.id, pendingId]);
    await upsertMessage(q, c.id, { externalId: sentId ?? pendingId, fromCustomer: false, senderName: user.name, body, sentAt: new Date().toISOString(), phones: [], emails: [] }, user.id);
  });
  await audit(user.id, "chat_conversation", c.id, "reply", { chars: body.length, templateId: templateId || undefined, requestId: c.request_id ?? undefined });
  touch();
  return { ok: true };
}

/** `tagIds`: tag đang gắn thật trên Pancake sau khi làm (kể cả khi lỗi giữa chừng); `added` / `removed`: việc đã làm được, để hoàn tác */
export type TagResult = { error?: string; tagIds?: number[]; added?: number[]; removed?: number[] };

/** Bấm 1 tag ở thanh tag. Nhóm chọn một (Tình trạng, Follow-up, Lost, Chương trình): tag cũ cùng nhóm được gỡ theo */
export async function setChatTag(conversationId: string, tagId: number, on: boolean): Promise<TagResult> {
  return changeTags(conversationId, (options, attached) => tagChange(options, attached, tagId, on));
}

/** Hoàn tác: gắn lại / gỡ lại đúng các tag vừa đổi */
export async function restoreChatTags(conversationId: string, add: number[], remove: number[]): Promise<TagResult> {
  return changeTags(conversationId, () => ({ add: tagIdList(add).slice(0, 10), remove: tagIdList(remove).slice(0, 10) }));
}

/** Gắn / gỡ tag trên Pancake rồi mới ghi vào app. Gắn trước, gỡ sau: lỗi giữa chừng thì thừa tag chứ không mất tag */
async function changeTags(conversationId: string, plan: (options: ReturnType<typeof tagOptions>, attached: number[]) => { add: number[]; remove: number[] }): Promise<TagResult> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c || !(await mayReply(user, c))) return { error: "Bạn không có quyền gắn tag cho khách này" };
  const s = await sql();
  const [row] = await s.query<{ tag_ids: unknown }>("SELECT tag_ids FROM app.chat_conversation WHERE id = $1::uuid", [c.id]);
  const options = tagOptions((await pancakeTagMap()).get(c.channel_id));
  let now = tagIdList(Array.isArray(row?.tag_ids) ? row.tag_ids : []);
  const { add, remove } = plan(options, now);
  const steps = [...add.filter((id) => !now.includes(id)).map((id) => ({ action: "add" as const, id })), ...remove.filter((id) => now.includes(id)).map((id) => ({ action: "remove" as const, id }))];
  if (!steps.length) return { tagIds: now, added: [], removed: [] };
  if (steps.some((x) => !options.some((t) => t.id === x.id))) return { error: "Tag không còn trên Pancake — tải lại trang", tagIds: now };
  const ch = await tokenFor(c);
  if ("error" in ch) return { error: ch.error, tagIds: now };

  const added: number[] = [], removed: number[] = [];
  let error: string | undefined;
  for (const { action, id } of steps) {
    try {
      const res = await fetch(pancakeConversationTagsUrl(ch.pageId, c.external_id, ch.token), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, tag_id: String(id) }),
        signal: AbortSignal.timeout(10_000),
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
        error = `Pancake từ chối: ${redactToken(String(json.message ?? raw).slice(0, 200), ch.token) || `HTTP ${res.status}`}`;
        break;
      }
      now = Array.isArray(json.data) ? tagIdList(json.data) : action === "add" ? [...now, id] : now.filter((x) => x !== id);
      (action === "add" ? added : removed).push(id);
    } catch (e) {
      error = `Chưa chắc đã ${action === "add" ? "gắn" : "gỡ"} được tag, kiểm tra trên Pancake: ${redactToken(String(e).slice(0, 150), ch.token)}`;
      break;
    }
  }
  if (added.length || removed.length) {
    // meta_at: webhook cũ hơn đến muộn không ghi đè tag vừa đổi (Pancake ghi thời điểm theo giây)
    await s.query(
      "UPDATE app.chat_conversation SET tag_ids = $2::jsonb, meta_at = GREATEST(COALESCE(meta_at, '-infinity'), date_trunc('second', now())), updated_at = now() WHERE id = $1::uuid",
      [c.id, JSON.stringify(now)],
    );
    const name = (id: number) => options.find((t) => t.id === id)?.text ?? String(id);
    await audit(user.id, "chat_conversation", c.id, "tags", { added: added.map(name), removed: removed.map(name), error });
    touch();
  }
  return { error, tagIds: now, added, removed };
}

/** Số hội thoại theo từng tag, tải khi mở nút Lọc */
export async function chatTagCounts(): Promise<{ tags: Record<string, number>; untagged: number }> {
  const user = await requireUser();
  const scope = chatLeadScope(user);
  if (!scope) return { tags: {}, untagged: 0 };
  return chatTagTotals(scope === "MINE" ? user.id : undefined);
}

/** Số lần gọi AI thật mỗi người trong 24 giờ */
const DRAFT_LIMIT = 200;

export type DraftResult = { error?: string; draft?: string; note?: string; warnings?: string[]; /** Không có khi đã chốt booking */ facts?: ReplyFacts };

/**
 * Nút "AI soạn tin" ở ô trả lời: AI viết nháp tin kế tiếp từ đoạn chat (đã che liên hệ), thông tin chuyến và tên tour mẫu.
 * Chỉ trả chữ cho ô trả lời — không gửi gì; sales sửa rồi tự bấm Gửi. `again`: bấm lại khi nháp chưa sửa = muốn cách viết khác.
 */
export async function draftChatReply(conversationId: string, again = false): Promise<DraftResult> {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { error: "Hội thoại không hợp lệ" };
  const d = await db();
  if (!aiAssistEnabled(d.settings)) return { error: "Dùng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" };
  const c = await loadConv(conversationId);
  if (!c || !(await mayReply(user, c))) return { error: "Bạn không có quyền trả lời khách" };

  let [conv] = await chatConversations({ ids: [c.id] });
  if (conv && (await ensureHistory(conv))) [conv] = await chatConversations({ ids: [c.id] });
  const thread = conv ? currentThread(conv.messages) : [];
  if (!conv || !thread.some((m) => m.fromCustomer && (m.body?.trim() || m.attachments.length))) return { error: "Chưa có tin nhắn của khách để trả lời" };
  const { r, b } = await tripOf(c);
  const tours = await toursData();
  const [lead] = await listChatLeads({ id: c.id, status: "ALL" });
  const s = await sql();
  const [last] = again
    ? await s.query<{ draft: string | null }>("SELECT detail->>'draft' AS draft FROM app.audit_log WHERE entity = 'chat' AND entity_id = $1::uuid AND action = 'chat_ai_reply' ORDER BY created_at DESC LIMIT 1", [c.id])
    : [];
  const transcript = leadTranscript(thread);
  const hasContact = !!(r?.phone || r?.email || b?.phone || b?.email || conv.phone || conv.email) || contactInChat(transcript);
  const trip = r || b ? { pax: (b ? String(headCount(b)) : paxText(r!)) || undefined, days: b ? diffDays(b.startDate, b.endDate) + 1 : r?.days, dates: b?.startDate ?? r?.travelStart ?? r?.travelDateText, booked: !!b } : undefined;
  const text = replyAiInput({
    transcript,
    hasContact,
    comment: conv.type === "COMMENT",
    customerName: b?.customerName ?? r?.customerName ?? conv.customerName,
    postText: maskContacts(conv.postText),
    adName: lead?.adName,
    quietDays: Math.max(0, Math.floor((Date.now() - Date.parse(thread[thread.length - 1].sentAt)) / 86_400_000)),
    trip,
    tours: tours.tours,
    chosen: r?.tourProductId ? { id: r.tourProductId, days: tours.days.filter((x) => x.tourProductId === r.tourProductId).sort((x, y) => x.dayNo - y.dayNo) } : undefined,
    templates: d.messageTemplates,
    previous: last?.draft ?? undefined,
  });
  const model = aiModelFor(d.settings, "reply");
  const hash = replyKey(text, model);
  type Found = Parameters<typeof replyFacts>[0];
  const done = (draft: string, note: string | undefined, found: Found): DraftResult => ({ draft, note, warnings: draftWarnings(draft, text), facts: b ? undefined : replyFacts(found, hasContact, trip) });
  const [prev] = await s.query<{ draft: string | null; note: string | null; found: Found | null }>(
    "SELECT detail->>'draft' AS draft, detail->>'note' AS note, detail->'found' AS found FROM app.audit_log WHERE entity = 'chat' AND entity_id = $1::uuid AND action = 'chat_ai_reply' AND detail->>'hash' = $2 ORDER BY created_at DESC LIMIT 1",
    [c.id, hash],
  );
  if (prev?.draft) return done(prev.draft, prev.note ?? undefined, prev.found ?? {});
  const [{ n }] = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'chat_ai_reply' AND created_at > now() - interval '1 day'", [user.id]);
  if (n >= DRAFT_LIMIT) return { error: `Đã dùng hết ${DRAFT_LIMIT} lượt AI soạn tin trong 24 giờ` };
  try {
    const { raw, usage } = await draftReply(text, model);
    const draft = cleanDraft(raw.reply), note = raw.note?.trim().slice(0, 200) || undefined;
    const found: Found = { dates: raw.dates, days: raw.days, pax: raw.pax, flights: raw.flights };
    if (!draft) return { error: "AI chưa soạn được tin, thử lại hoặc viết tay" };
    await audit(user.id, "chat", c.id, "chat_ai_reply", { model, ...usage, hash, draft, note, found });
    return done(draft, note, found);
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}

/** Khách nhắn cuối nhưng không cần trả lời ("Ok, thanks!") hoặc đã trả lời ngoài Pancake (WhatsApp, gọi điện) → bỏ dấu chờ trả lời */
export async function markChatAnswered(conversationId: string): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c || !(await mayReply(user, c))) return { error: "Bạn không có quyền trả lời khách" };
  const [t] = await (await sql()).query<{ was: string | null; at: string }>(
    `UPDATE app.chat_conversation c SET last_reply_at = now(), updated_at = now() FROM (SELECT id, last_reply_at FROM app.chat_conversation WHERE id = $1::uuid FOR UPDATE) o
      WHERE c.id = o.id RETURNING o.last_reply_at::text AS was, c.last_reply_at::text AS at`,
    [c.id],
  );
  await audit(user.id, "chat_conversation", c.id, "answered", t);
  touch();
  return { ok: true };
}

/** Hoàn tác "Đã trả lời" vừa bấm (10 phút); trong lúc đó đã có người trả lời thật thì giữ nguyên */
export async function undoChatAnswered(conversationId: string): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c || !(await mayReply(user, c))) return { error: "Bạn không có quyền trả lời khách" };
  const rows = await (await sql()).query(
    `UPDATE app.chat_conversation c SET last_reply_at = (l.detail->>'was')::timestamptz, updated_at = now()
       FROM (SELECT detail FROM app.audit_log WHERE entity = 'chat_conversation' AND entity_id = $1::uuid AND action = 'answered' AND user_id = $2::uuid
                AND created_at > now() - interval '10 minutes' ORDER BY created_at DESC LIMIT 1) l
      WHERE c.id = $1::uuid AND c.last_reply_at = (l.detail->>'at')::timestamptz RETURNING c.id`,
    [c.id, user.id],
  );
  if (!rows.length) return { error: "Hội thoại đã có tin trả lời mới, không hoàn tác được" };
  await audit(user.id, "chat_conversation", c.id, "answered_undo");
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
