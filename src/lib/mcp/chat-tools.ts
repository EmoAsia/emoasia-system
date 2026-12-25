import type { ChatConversationView } from "../integrations/chat";
import type { ChatLead, ChatLeadStatus } from "../integrations/leads";
import { canManageChatLeads, canViewChat, chatLeadScope } from "../rbac";
import { leadUrl } from "../trip-nav";
import { ToolError, plain, requestByRef, type ToolCtx } from "./tools";

/**
 * Tool MCP đọc chat Pancake (docs/MCP.md): `list_leads` + `get_chat`.
 * Quyền giống giao diện: trang Pancake Leads theo `chatLeadScope` (Quản lý: mọi hội thoại; Sales: hội thoại Pancake gán cho mình + chat của chuyến mình phụ trách);
 * chat đã gắn request theo `canViewChat` (ai xem được chuyến đi, trừ Marketing).
 * Không trả SĐT / email của khách: bỏ trường liên hệ, che số điện thoại / email trong nội dung tin.
 */
export interface ChatLoaders {
  leads: (f: { status: ChatLeadStatus | "ALL" | "DONE"; assignedTo?: string; limit: number }) => Promise<ChatLead[]>;
  conversations: (f: { ids?: string[]; requestId?: string }) => Promise<ChatConversationView[]>;
  /** Số hội thoại theo trạng thái (như số trên tab trang Pancake Leads) */
  counts?: (assignedTo?: string) => Promise<Record<ChatLeadStatus, number>>;
  /** Hội thoại Pancake gán cho người dùng này, hoặc của chuyến họ phụ trách */
  assignedTo: (conversationId: string, userId: string) => Promise<boolean>;
}

export const LEAD_FILTERS = ["NEW", "DONE", "IGNORED", "ALL"] as const;
const STATUS_LABEL: Record<ChatLeadStatus, string> = { NEW: "Chưa xử lý", LEAD: "Đã tạo request", LINKED: "Đã gắn request", IGNORED: "Bỏ qua" };
const TYPE_LABEL: Record<string, string> = { INBOX: "Tin nhắn", COMMENT: "Bình luận" };

const PHONE_RE = /\+?\d[\d\s.\-()]{7,16}\d/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Che email / số điện thoại trong nội dung tin (ngày dạng 2027-04-15 / 15.04.2027 giữ nguyên) */
export function maskContacts(text?: string): string | undefined {
  if (!text) return text;
  return text.replace(EMAIL_RE, "[email ẩn]").replace(PHONE_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length < 8 || /^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(m.trim()) || /^\d{1,2}[-./]\d{1,2}[-./]\d{4}$/.test(m.trim())) return m;
    return "[SĐT ẩn]";
  });
}

const link = (c: ToolCtx, path: string) => c.baseUrl.replace(/\/$/, "") + path;
const chatUrl = (c: ToolCtx, id: string) => link(c, `/leads?c=${id}`);
const MAX = 50;

/** Phạm vi chat Pancake của người dùng; không có → lỗi */
function scopeOf(c: ToolCtx): "ALL" | "MINE" {
  const s = chatLeadScope(c.user);
  if (!s) throw new ToolError("Vai trò của bạn không xem được Pancake Leads");
  return s;
}

export async function listLeads(c: ToolCtx, L: ChatLoaders, a: { status?: (typeof LEAD_FILTERS)[number]; query?: string; limit?: number }) {
  const scope = scopeOf(c);
  const limit = Math.min(Math.max(1, Math.round(a.limit ?? 20)), MAX);
  const status = a.status ?? "NEW";
  const words = plain(a.query ?? "").split(/\s+/).filter(Boolean);
  // Tìm theo chữ → nạp rộng hơn rồi lọc
  const mine = scope === "MINE" ? c.user.id : undefined;
  const all = await L.leads({ status, assignedTo: mine, limit: words.length ? 500 : limit });
  const hits = all.filter((l) => {
    if (!words.length) return true;
    const hay = plain([l.customerName, l.requestCode, l.adName, ...l.assignees.map((x) => x.name), ...l.messages.map((m) => m.body)].filter(Boolean).join(" "));
    return words.every((w) => hay.includes(w));
  });
  // Không tìm chữ: `all` đã cắt theo limit → tổng lấy từ số đếm
  const n = words.length ? undefined : await L.counts?.(mine);
  const total = n ? (status === "DONE" ? n.LEAD + n.LINKED : status === "ALL" ? n.NEW + n.LEAD + n.LINKED + n.IGNORED : n[status]) : hits.length;
  return {
    scope: scope === "ALL" ? "mọi hội thoại" : "hội thoại Pancake gán cho bạn + chat của chuyến bạn phụ trách",
    total,
    shown: Math.min(hits.length, limit),
    results: hits.slice(0, limit).map((l) => {
      const last = l.messages.at(-1);
      return {
        conversationId: l.id,
        customer: l.customerName ?? "Khách chưa rõ tên",
        type: TYPE_LABEL[l.type] ?? l.type,
        channel: l.channelName,
        status: STATUS_LABEL[l.status] ?? l.status,
        customerMessages: l.customerMessageCount,
        firstCustomerMessageAt: l.firstCustomerMessageAt,
        lastCustomerMessageAt: l.lastCustomerMessageAt,
        awaitingReply: l.awaiting ?? !!last?.fromCustomer,
        returning: (l.status === "NEW" && !!l.requestId) || undefined,
        lastMessage: last ? { from: last.fromCustomer ? "khách" : "trang", text: maskContacts(last.body) ?? (last.hasAttachment ? "[tệp đính kèm]" : "") } : undefined,
        assignees: l.assignees.map((x) => x.name),
        fromAd: l.adId ? (l.adName ?? true) : undefined,
        hasContactInApp: !!(l.phone || l.email) || undefined,
        request: l.requestId ? { id: l.requestId, code: l.requestCode, url: link(c, leadUrl({ id: l.requestId })) } : undefined,
        url: chatUrl(c, l.id),
      };
    }),
  };
}

function view(c: ToolCtx, v: ChatConversationView, maxMessages: number) {
  const r = v.requestId ? c.d.requests.find((x) => x.id === v.requestId) : undefined;
  const msgs = v.messages.slice(-maxMessages);
  return {
    conversationId: v.id,
    customer: v.customerName ?? "Khách chưa rõ tên",
    type: TYPE_LABEL[v.type] ?? v.type,
    channel: v.channelName,
    status: STATUS_LABEL[v.status as ChatLeadStatus] ?? v.status,
    postText: maskContacts(v.postText),
    assignees: v.assignees.map((x) => x.name),
    hasContactInApp: !!(v.phone || v.email) || undefined,
    request: r ? { id: r.id, code: r.code, url: link(c, leadUrl(r)) } : undefined,
    historySyncedAt: v.historySyncedAt,
    totalMessages: v.messages.length,
    shownMessages: msgs.length,
    messages: msgs.map((m) => ({
      at: m.sentAt,
      from: m.fromCustomer ? "khách" : "trang",
      staff: m.fromCustomer ? undefined : m.sentByName,
      text: maskContacts(m.body),
      attachments: m.attachments.length ? m.attachments.map((x) => x.type ?? "tệp") : undefined,
    })),
    url: chatUrl(c, v.id),
  };
}

/** Xem nội dung chat: theo id hội thoại, hoặc mọi hội thoại đã gắn 1 request */
export async function getChat(c: ToolCtx, L: ChatLoaders, a: { conversationId?: string; requestIdOrCode?: string; maxMessages?: number }) {
  const max = Math.min(Math.max(1, Math.round(a.maxMessages ?? 100)), 300);
  const tripOf = (requestId?: string) => {
    const r = requestId ? c.d.requests.find((x) => x.id === requestId) : undefined;
    return { r, b: r?.bookingId ? c.d.bookings.find((x) => x.id === r.bookingId) : undefined };
  };
  if (a.requestIdOrCode) {
    const key = a.requestIdOrCode.trim();
    const r = requestByRef(c, key, (x) => canViewChat(c.user, x, tripOf(x.id).b) || canManageChatLeads(c.user));
    if (!r) throw new ToolError(`Không tìm thấy request "${key}" (hoặc bạn không xem được chat của request này)`);
    const convs = await L.conversations({ requestId: r.id });
    return { request: { id: r.id, code: r.code, url: link(c, leadUrl(r)) }, conversations: convs.map((v) => view(c, v, max)) };
  }
  const id = a.conversationId?.trim() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError("Cần conversationId (id hội thoại, lấy từ list_leads hoặc ?c= trên link /leads) hoặc requestIdOrCode");
  const [v] = await L.conversations({ ids: [id] });
  const notFound = new ToolError(`Không tìm thấy hội thoại "${id}" (hoặc bạn không xem được)`);
  if (!v) throw notFound;
  const { r, b } = tripOf(v.requestId);
  const ok = r
    ? canViewChat(c.user, r, b) || canManageChatLeads(c.user)
    : canManageChatLeads(c.user) || (chatLeadScope(c.user) === "MINE" && (await L.assignedTo(v.id, c.user.id)));
  if (!ok) throw notFound;
  return view(c, v, max);
}
