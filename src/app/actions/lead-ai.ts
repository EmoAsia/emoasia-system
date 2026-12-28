"use server";

import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { leadKey, readLead } from "@/lib/ai/lead-fill";
import { aiModelFor } from "@/lib/domain/ai-models";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { tourOptions } from "@/lib/data/tours";
import { todayISO } from "@/lib/domain/dates";
import { leadAiInput, leadTranscript, normalizeLeadFill, onlyOne, type LeadFill } from "@/lib/domain/lead-fill";
import { aiAssistEnabled } from "@/lib/features";
import { currentThread } from "@/lib/inbox";
import { chatConversations } from "@/lib/integrations/chat";
import { fetchPancakeMessages, storeMessages } from "@/lib/integrations/fetch-history";
import { findEmails, findPhones } from "@/lib/integrations/pancake";
import { channelToken } from "@/lib/integrations/store";
import { listChatLeads, mayHandleChat } from "@/lib/integrations/leads";
import { requireUser } from "@/lib/session";

/** Số lần gọi AI thật (không tính lần dùng lại kết quả cũ) mỗi người trong 24 giờ */
const DAILY_LIMIT = 100;

export type LeadAiResult = { error?: string; fill?: LeadFill; cached?: boolean };

/**
 * Nút "AI tạo request" ở form tạo request từ chat Pancake: đọc đợt trao đổi hiện tại của hội thoại (đã che liên hệ),
 * trả về các ô gợi ý — không ghi gì vào request. Bấm lại khi chưa có tin mới thì dùng kết quả cũ (không gọi API).
 */
export async function aiFillLead(conversationId: string): Promise<LeadAiResult> {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { error: "Hội thoại không hợp lệ" };
  const d = await db();
  if (!aiAssistEnabled(d.settings)) return { error: "Dùng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" };
  if (!(await mayHandleChat(user, conversationId))) return { error: "Bạn không có quyền xử lý lead" };

  const load = () => Promise.all([listChatLeads({ id: conversationId, status: "ALL" }), chatConversations({ ids: [conversationId] })]);
  let [[lead], [conv]] = await load();
  if (!lead || !conv) return { error: "Không tìm thấy hội thoại" };
  // Webhook chỉ có tin từ lúc nối Pancake: chưa tải tin cũ thì tải trước (không tốn token), không thì AI chỉ thấy phần đuôi hội thoại
  if (!conv.historySyncedAt && (await loadHistory(conversationId, conv.externalId))) [[lead], [conv]] = await load();
  if (!lead || !conv) return { error: "Không tìm thấy hội thoại" };
  const thread = currentThread(conv.messages, lead.handledAt);
  const said = thread.filter((m) => m.fromCustomer && m.body?.trim()).map((m) => m.body!);
  if (!said.length) return { error: "Chưa có tin nhắn của khách để đọc" };
  // SĐT / email lấy thẳng từ chat, không qua AI và không ghi vào nhật ký
  const contacts = { phone: onlyOne([...new Set(said.flatMap((t) => findPhones(t)))]), email: onlyOne([...new Set(said.flatMap((t) => findEmails(t)))]) };

  const today = todayISO();
  const input = { transcript: leadTranscript(thread), postText: conv.postText, adName: lead.adName, tags: lead.tags.map((t) => t.text), tours: await tourOptions(), sources: d.settings.requestSources };
  const { text, refs } = leadAiInput({ today, ...input });
  const model = aiModelFor(d.settings, "lead");
  // Khoá không tính ngày hôm nay: mai bấm lại, khách chưa nhắn thêm thì vẫn dùng kết quả cũ
  const hash = leadKey(leadAiInput({ today: "", ...input }).text, model, [...refs.values()]);
  const s = await sql();
  const [prev] = await s.query<{ detail: { fill?: LeadFill } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'chat' AND entity_id = $1::uuid AND action = 'lead_ai_fill' AND detail->>'hash' = $2 ORDER BY created_at DESC LIMIT 1",
    [conversationId, hash],
  );
  if (prev?.detail?.fill) return { fill: { ...prev.detail.fill, ...contacts }, cached: true };

  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'lead_ai_fill' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt AI tạo request trong 24 giờ, nhập tay hoặc thử lại sau` };

  try {
    const { raw, usage } = await readLead(text, model);
    const fill = normalizeLeadFill(raw, today, refs, d.settings.requestSources);
    await audit(user.id, "chat", conversationId, "lead_ai_fill", { model, ...usage, chars: input.transcript.length, hash, fill });
    return { fill: { ...fill, ...contacts } };
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}

/** Tải tin cũ như nút "Tải tin cũ từ Pancake"; không tải được (preview không có token, Pancake lỗi) thì đọc phần đang có */
async function loadHistory(conversationId: string, externalId: string): Promise<boolean> {
  try {
    const [c] = await (await sql()).query<{ channel_id: string }>("SELECT channel_id FROM app.chat_conversation WHERE id = $1::uuid", [conversationId]);
    const ch = c && (await channelToken(c.channel_id));
    if (!ch) return false;
    const got = await fetchPancakeMessages(ch, externalId);
    if ("error" in got) return false;
    return (await storeMessages(conversationId, got.messages)) > 0;
  } catch {
    return false;
  }
}
