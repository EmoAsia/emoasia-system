"use server";

import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { readLead } from "@/lib/ai/lead-fill";
import { aiModelFor } from "@/lib/domain/ai-models";
import { ScanError, hasClaudeKey } from "@/lib/ai/scan";
import { tourOptions } from "@/lib/data/tours";
import { todayISO } from "@/lib/domain/dates";
import { leadAiInput, leadTranscript, normalizeLeadFill, type LeadFill } from "@/lib/domain/lead-fill";
import { aiAssistEnabled } from "@/lib/features";
import { currentThread } from "@/lib/inbox";
import { chatConversations } from "@/lib/integrations/chat";
import { listChatLeads, mayHandleChat } from "@/lib/integrations/leads";
import { requireUser } from "@/lib/session";

/** Số lần gọi AI thật (không tính lần dùng lại kết quả cũ) mỗi người trong 24 giờ */
const DAILY_LIMIT = 100;

export type LeadAiResult = { error?: string; fill?: LeadFill; cached?: boolean };

/**
 * Nút "Dùng AI" ở form tạo request từ chat Pancake: đọc đợt trao đổi hiện tại của hội thoại (đã che liên hệ),
 * trả về các ô gợi ý — không ghi gì vào request. Bấm lại khi chưa có tin mới thì dùng kết quả cũ (không gọi API).
 */
export async function aiFillLead(conversationId: string): Promise<LeadAiResult> {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { error: "Hội thoại không hợp lệ" };
  const d = await db();
  if (!aiAssistEnabled(d.settings)) return { error: "Dùng AI đang tắt (Quản trị › Tính năng)" };
  if (!hasClaudeKey()) return { error: "Chưa có khoá Claude API (Quản trị › Tích hợp)" };
  if (!(await mayHandleChat(user, conversationId))) return { error: "Bạn không có quyền xử lý lead" };

  const [[lead], [conv]] = await Promise.all([listChatLeads({ id: conversationId, status: "ALL" }), chatConversations({ ids: [conversationId] })]);
  if (!lead || !conv) return { error: "Không tìm thấy hội thoại" };
  const thread = currentThread(conv.messages, lead.handledAt);
  if (!thread.some((m) => m.fromCustomer && m.body?.trim())) return { error: "Chưa có tin nhắn của khách để đọc" };
  const lastMessageId = thread[thread.length - 1].id;

  const s = await sql();
  const [prev] = await s.query<{ detail: { lastMessageId?: string; fill?: LeadFill } }>(
    "SELECT detail FROM app.audit_log WHERE entity = 'chat' AND entity_id = $1::uuid AND action = 'lead_ai_fill' ORDER BY created_at DESC LIMIT 1",
    [conversationId],
  );
  if (prev?.detail?.lastMessageId === lastMessageId && prev.detail.fill) return { fill: prev.detail.fill, cached: true };

  const [{ n }] = await s.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.audit_log WHERE user_id = $1::uuid AND action = 'lead_ai_fill' AND created_at > now() - interval '1 day'",
    [user.id],
  );
  if (n >= DAILY_LIMIT) return { error: `Đã dùng hết ${DAILY_LIMIT} lượt AI tạo request trong 24 giờ, nhập tay hoặc thử lại sau` };

  const today = todayISO();
  try {
    const { text, refs } = leadAiInput({
      today, transcript: leadTranscript(thread), postText: conv.postText, adName: lead.adName, tags: lead.tags.map((t) => t.text), tours: await tourOptions(), sources: d.settings.requestSources,
    });
    const model = aiModelFor(d.settings, "lead");
    const { raw, usage } = await readLead(text, model);
    const fill = normalizeLeadFill(raw, today, refs, d.settings.requestSources);
    await audit(user.id, "chat", conversationId, "lead_ai_fill", { model, ...usage, lastMessageId, fill });
    return { fill };
  } catch (e) {
    if (e instanceof ScanError) return { error: e.message };
    throw e;
  }
}
