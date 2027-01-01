import type { ChatConversationView } from "../integrations/chat";
import type { DirectoryCoverage, DirectoryHit } from "../integrations/directory";
import type { ChatLead, ChatLeadStatus } from "../integrations/leads";
import { canManageChatLeads, canViewChat, chatLeadScope } from "../rbac";
import { leadUrl } from "../trip-nav";
import { maskContacts } from "./mask";
import { FROM_OUTSIDE, ToolError, requestByRef, type ToolCtx } from "./tools";

/**
 * Tool MCP đọc chat Pancake (docs/MCP.md): `list_leads` + `get_chat`.
 * Quyền giống giao diện: trang Pancake Leads theo `chatLeadScope` (Quản lý: mọi hội thoại; Sales: hội thoại Pancake gán cho mình + chat của chuyến mình phụ trách);
 * chat đã gắn request theo `canViewChat` (ai xem được chuyến đi, trừ Marketing).
 * Không trả SĐT / email của khách: bỏ trường liên hệ, che số điện thoại / email trong nội dung tin.
 */
export interface ChatLoaders {
  leads: (f: { status: ChatLeadStatus | "ALL" | "DONE"; assignedTo?: string; q?: string; limit: number }) => Promise<ChatLead[]>;
  conversations: (f: { ids?: string[]; requestId?: string }) => Promise<ChatConversationView[]>;
  /** Tải tin cũ từ Pancake cho hội thoại chưa từng tải; true = có thêm tin (`ensureHistory`) */
  history?: (v: ChatConversationView) => Promise<boolean>;
  /** Hội thoại cũ chưa có trong app: tìm theo tên trong danh bạ, mở (= tải đúng cuộc đó về) bằng link / mã */
  pancake?: {
    search: (name: string, assignedTo?: string) => Promise<{ total: number; hits: DirectoryHit[]; coverage?: DirectoryCoverage }>;
    open: (ref: string, assignedTo?: string) => Promise<{ id: string } | { error: string }>;
  };
  /** Số hội thoại theo trạng thái (như số trên tab trang Pancake Leads) */
  counts?: (assignedTo?: string) => Promise<Record<ChatLeadStatus, number>>;
  /** Hội thoại Pancake gán cho người dùng này, hoặc của chuyến họ phụ trách */
  assignedTo: (conversationId: string, userId: string) => Promise<boolean>;
}

export const LEAD_FILTERS = ["NEW", "DONE", "IGNORED", "ALL"] as const;
const STATUS_LABEL: Record<ChatLeadStatus, string> = { NEW: "Chưa xử lý", LEAD: "Đã tạo request", LINKED: "Đã gắn request", IGNORED: "Bỏ qua" };
const TYPE_LABEL: Record<string, string> = { INBOX: "Tin nhắn", COMMENT: "Bình luận" };

const link = (c: ToolCtx, path: string) => c.baseUrl.replace(/\/$/, "") + path;
const chatUrl = (c: ToolCtx, id: string) => link(c, `/leads?c=${id}`);
const MAX = 50;
/** Trần số hội thoại khớp khi tìm chữ (trần của `listChatLeads`) */
const SEARCH_MAX = 1001;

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
  const q = a.query?.trim();
  const mine = scope === "MINE" ? c.user.id : undefined;
  // Có chữ → tìm trong DB như ô tìm trang Pancake Leads (mọi hội thoại, mọi trạng thái), rồi mới lọc trạng thái nếu người gọi nêu rõ
  const all = await L.leads({ status, assignedTo: mine, q, limit: q ? SEARCH_MAX : limit });
  const hits = q && a.status && a.status !== "ALL"
    ? all.filter((l) => (a.status === "DONE" ? l.status === "LEAD" || l.status === "LINKED" : l.status === a.status))
    : all;
  // Không tìm chữ: `all` đã cắt theo limit → tổng lấy từ số đếm
  const n = q ? undefined : await L.counts?.(mine);
  const total = n ? (status === "DONE" ? n.LEAD + n.LINKED : status === "ALL" ? n.NEW + n.LEAD + n.LINKED + n.IGNORED : n[status]) : hits.length;
  const far = q ? await L.pancake?.search(q, mine) : undefined;
  return {
    notice: FROM_OUTSIDE,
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
        tags: l.tags.length ? l.tags.map((t) => t.text) : undefined,
        fromAd: l.adId ? (l.adName ?? true) : undefined,
        hasContactInApp: !!(l.phone || l.email) || undefined,
        request: l.requestId ? { id: l.requestId, code: l.requestCode, url: link(c, leadUrl({ id: l.requestId })) } : undefined,
        url: chatUrl(c, l.id),
      };
    }),
    onPancake: far && (far.hits.length || far.coverage) ? {
      note: "Hội thoại cũ trùng tên, chưa có trong app. Đúng khách cần tìm thì gọi get_chat với pancakeRef để tải về đọc; nhiều người trùng tên thì hỏi người dùng chọn theo ngày",
      total: far.total,
      results: far.hits.map((h) => ({ pancakeRef: h.ref, customer: h.name, type: TYPE_LABEL[h.type] ?? h.type, channel: h.channelName, lastActivityAt: h.lastAt })),
      coverage: far.coverage ? `Danh bạ có từ ${far.coverage.from}${far.coverage.done ? "" : " (đang tải tiếp về trước)"}; cũ hơn thì cần link hội thoại trên Pancake` : undefined,
    } : undefined,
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
    tags: v.tags.length ? v.tags.map((t) => t.text) : undefined,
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

/** Chưa từng tải tin cũ thì tải trước khi đọc — chỉ gọi sau khi đã kiểm quyền. Pancake lỗi → đọc phần đang có */
async function withHistory(L: ChatLoaders, list: ChatConversationView[], reload: () => Promise<ChatConversationView[]>): Promise<ChatConversationView[]> {
  let more = false;
  for (const v of list) if (!v.historySyncedAt && !v.moved && (await L.history?.(v))) more = true;
  return more ? reload() : list;
}

/** Xem nội dung chat: theo id hội thoại, hoặc mọi hội thoại đã gắn 1 request */
export async function getChat(c: ToolCtx, L: ChatLoaders, a: { conversationId?: string; pancakeRef?: string; requestIdOrCode?: string; maxMessages?: number }) {
  const max = Math.min(Math.max(1, Math.round(a.maxMessages ?? 300)), 300);
  const tripOf = (requestId?: string) => {
    const r = requestId ? c.d.requests.find((x) => x.id === requestId) : undefined;
    return { r, b: r?.bookingId ? c.d.bookings.find((x) => x.id === r.bookingId) : undefined };
  };
  if (a.requestIdOrCode) {
    const key = a.requestIdOrCode.trim();
    const r = requestByRef(c, key, (x) => canViewChat(c.user, x, tripOf(x.id).b) || canManageChatLeads(c.user));
    if (!r) throw new ToolError(`Không tìm thấy request "${key}" (hoặc bạn không xem được chat của request này)`);
    const load = () => L.conversations({ requestId: r.id });
    const convs = await withHistory(L, await load(), load);
    return { notice: FROM_OUTSIDE, request: { id: r.id, code: r.code, url: link(c, leadUrl(r)) }, conversations: convs.map((v) => view(c, v, max)) };
  }
  let id = a.conversationId?.trim() ?? "";
  if (!id && a.pancakeRef?.trim()) {
    const mine = scopeOf(c) === "MINE" ? c.user.id : undefined;
    const got = await L.pancake?.open(a.pancakeRef.trim(), mine);
    if (!got) throw new ToolError("Không tải được hội thoại từ Pancake ở môi trường này");
    if ("error" in got) throw new ToolError(got.error);
    id = got.id;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError("Cần conversationId (id hội thoại, lấy từ list_leads hoặc ?c= trên link /leads), pancakeRef (link / mã hội thoại Pancake) hoặc requestIdOrCode");
  const load = () => L.conversations({ ids: [id] });
  const [v] = await load();
  const notFound = new ToolError(`Không tìm thấy hội thoại "${id}" (hoặc bạn không xem được)`);
  if (!v) throw notFound;
  const { r, b } = tripOf(v.requestId);
  const ok = r
    ? canViewChat(c.user, r, b) || canManageChatLeads(c.user)
    : canManageChatLeads(c.user) || (chatLeadScope(c.user) === "MINE" && (await L.assignedTo(v.id, c.user.id)));
  if (!ok) throw notFound;
  const [full] = await withHistory(L, [v], load);
  return { notice: FROM_OUTSIDE, ...view(c, full ?? v, max) };
}
