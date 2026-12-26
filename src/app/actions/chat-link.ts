"use server";

import { HOLD_REQUEST_LABEL, isHolding } from "@/lib/domain/booking-state";
import { findRequestByRef } from "@/lib/domain/code";
import { revalidatePath } from "next/cache";
import { ChatTaken, attachChat } from "@/lib/data/chat-writes";
import { audit, db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { fetchPancakeMessages, storeMessages } from "@/lib/integrations/fetch-history";
import { chatPrefill, defaultChatSource, findLinkableChats, type ChatPrefill, type LinkableChat } from "@/lib/integrations/link";
import { parsePancakeConversationRef } from "@/lib/integrations/pancake";
import { channelToken } from "@/lib/integrations/store";
import { mayHandleChat } from "@/lib/integrations/leads";
import { samePhone } from "@/lib/domain/customer";
import { can, canLinkChat, canSeeBooking, canSeeTrip, chatLeadScope } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { tripUrl } from "@/lib/trip-nav";

type Result = { ok?: boolean; error?: string };
const NOT_MINE = "Hội thoại này không gán cho bạn trên Pancake";

function touch() {
  revalidatePath("/", "layout");
}

async function trip(requestId: string | null | undefined): Promise<{ r?: Lead; b?: Booking }> {
  if (!requestId) return {};
  const d = await db();
  const r = d.requests.find((x) => x.id === requestId);
  const b = r?.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  return { r, b };
}

/** Chọn hội thoại lúc tạo request: cùng phạm vi với Pancake Leads (quản lý mọi hội thoại, Sales hội thoại của mình; Marketing không xem chat) */
const pickScope = (u: User) => (can(u, "request.create") ? chatLeadScope(u) : undefined);
const mineOf = (u: User) => (chatLeadScope(u) === "MINE" ? u.id : undefined);

interface ConvRow {
  id: string;
  status: string;
  request_id: string | null;
  customer_name: string | null;
  channel_name: string;
  phone: string | null;
  email: string | null;
}
async function loadConv(id: string): Promise<ConvRow | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [c] = await (await sql()).query<ConvRow>(
    `SELECT c.id, c.status, c.request_id, c.customer_name, c.phone, c.email, ch.name AS channel_name
       FROM app.chat_conversation c JOIN app.integration_channel ch ON ch.id = c.channel_id WHERE c.id = $1::uuid`,
    [id],
  );
  return c;
}

/** Ô "Gắn chat Pancake" của 1 chuyến đi: gợi ý theo SĐT / email của khách + tìm */
export async function searchChatsForRequest(requestId: string, q: string): Promise<{ items?: LinkableChat[]; error?: string }> {
  const user = await requireUser();
  const { r, b } = await trip(requestId);
  if (!r || !canLinkChat(user, r, b)) return { error: "Bạn không có quyền gắn chat cho chuyến đi này" };
  const items = await withRequestInfo(user, await findLinkableChats({ q, ...(await contactsOf(r, b)), excludeRequestId: r.id, mine: mineOf(user) }));
  // Hội thoại trùng khách của chuyến mình phụ trách, chưa gắn đâu: gắn được dù Pancake đang gán người khác
  return { items: items.map((c) => (c.locked && !c.requestId ? { ...c, locked: false } : c)) };
}

/** SĐT / email đã biết của khách chuyến này (request, booking, hồ sơ khách) */
async function contactsOf(r: Lead, b?: Booking) {
  const cus = r.customerId ? (await db()).customers.find((c) => c.id === r.customerId) : undefined;
  return { phones: [r.phone, b?.phone, cus?.phone], emails: [r.email, b?.email, cus?.email] };
}

/** Hội thoại đã gắn: thêm code / sales / trạng thái / link của request đang gắn */
async function withRequestInfo(user: User, items: LinkableChat[]): Promise<LinkableChat[]> {
  if (!items.some((c) => c.requestId)) return items;
  const d = await db();
  return items.map((c) => {
    const r = c.requestId ? d.requests.find((x) => x.id === c.requestId) : undefined;
    // Khách quay lại sau khi chuyến cũ đã đóng (hội thoại về Mới): gắn được vào request mới, không coi là đang gắn
    if (!r || c.status === "NEW") return { ...c, requestId: undefined };
    const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
    return {
      ...c,
      requestCode: b?.code ?? c.requestCode,
      requestHref: canSeeTrip(user, r, b) ? tripUrl(r, b, !!b && canSeeBooking(user, b)) : undefined,
      requestSales: d.users.find((u) => u.id === (b?.salesId ?? r.salesId))?.name,
      requestStatus: b ? (b.status === "CANCELLED" ? "Booking đã huỷ" : isHolding(b) ? HOLD_REQUEST_LABEL : "Đã chốt booking") : REQUEST_STATUS_LABEL[r.status],
    };
  });
}

/**
 * Ô chọn chat trong form "Request mới": hội thoại chưa gắn (chọn được) + đã gắn request khác (chỉ xem, để tránh tạo trùng).
 */
export async function searchChatsForNewRequest(q: string, phone?: string, email?: string): Promise<LinkableChat[]> {
  const user = await requireUser();
  if (!pickScope(user)) return [];
  return withRequestInfo(user, await findLinkableChats({ q, phones: [phone], emails: [email], mine: mineOf(user) }));
}

/** Form "Request mới": khách đang nhắn trên Pancake (trùng SĐT / email)? — kể cả chat đã gắn request khác */
export async function matchChatsByContact(phone: string, email: string): Promise<LinkableChat[]> {
  const user = await requireUser();
  if (!pickScope(user) || (!phone.trim() && !email.trim())) return [];
  return withRequestInfo(user, (await findLinkableChats({ phones: [phone], emails: [email], limit: 5, mine: mineOf(user) })).filter((c) => c.matched));
}

/** Dữ liệu điền sẵn form "Request mới" khi chọn 1 hội thoại */
export async function getChatPrefill(id: string): Promise<{ prefill?: ChatPrefill & { source: string }; error?: string }> {
  const user = await requireUser();
  if (!pickScope(user) || !(await mayHandleChat(user, id))) return { error: NOT_MINE };
  const p = await chatPrefill(id);
  if (!p) return { error: "Không tìm thấy hội thoại" };
  if (p.status !== "NEW" && p.status !== "IGNORED") return { error: "Hội thoại này đã gắn với request khác" };
  return { prefill: { ...p, source: defaultChatSource((await db()).settings.requestSources, p.platform) } };
}

/**
 * Gắn hội thoại vào request. Hội thoại đang gắn request khác → chuyển (cần quyền ở cả request cũ).
 * Ghi nhật ký vào cả 2 request (hiện trong Hoạt động).
 */
export async function linkChat(conversationId: string, requestId: string): Promise<Result> {
  return attach(conversationId, requestId);
}

/** `pasted`: người dùng dán link Pancake, tức đã mở được hội thoại đó trên Pancake */
async function attach(conversationId: string, requestId: string, pasted = false): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c) return { error: "Không tìm thấy hội thoại" };
  const { r, b } = await trip(requestId);
  if (!r || !canLinkChat(user, r, b)) return { error: "Bạn không có quyền gắn chat cho chuyến đi này" };
  // Đang gắn đúng request này; khách quay lại (về Mới) thì gắn lại là đã xử lý
  if (c.request_id === r.id && c.status !== "NEW") return { ok: true };
  const from = await trip(c.request_id);
  if (from.r && !canLinkChat(user, from.r, from.b)) return { error: `Hội thoại đang gắn với request ${from.r.code ?? from.r.customerName} — chỉ sales phụ trách hoặc quản lý chuyển được` };
  if (!from.r && !pasted && !(await mayHandleChat(user, c.id))) {
    // Khách của chuyến mình phụ trách thì gắn được dù Pancake đang gán người khác
    const { phones, emails } = await contactsOf(r, b);
    if (!phones.some((p) => samePhone(p, c.phone)) && !(c.email && emails.some((e) => e?.trim().toLowerCase() === c.email!.toLowerCase()))) return { error: NOT_MINE };
  }
  const done = await (await sql()).tx((q) => attachChat(q, user, { conversationId: c.id, requestId: r.id, status: "LINKED", from: c.request_id, fill: "all" })).catch((e) => {
    if (e instanceof ChatTaken) return { error: e.message };
    throw e;
  });
  if ("error" in done) return done;
  const info = { conversationId: c.id, name: c.customer_name ?? undefined, channel: c.channel_name };
  await audit(user.id, "request", r.id, "chat.link", { ...info, from: from.r && from.r.id !== r.id ? from.r.code ?? from.r.customerName : undefined, filled: done.filled.length ? done.filled : undefined });
  if (from.r && from.r.id !== r.id) await audit(user.id, "request", from.r.id, "chat.unlink", { ...info, to: r.code ?? r.customerName });
  touch();
  return { ok: true };
}

/** Chuyển hội thoại sang request khác: nhập code / link request */
export async function moveChat(conversationId: string, requestRef: string): Promise<Result> {
  await requireUser();
  const ref = requestRef.trim().replace(/^.*\/(requests|bookings)\//, "").replace(/[/?#].*$/, "");
  if (!ref) return { error: "Nhập code hoặc link request" };
  const d = await db();
  const r = findRequestByRef(d.requests, d.bookings, ref);
  if (r === "AMBIGUOUS") return { error: `Code "${ref}" trùng nhiều chuyến đi — dán link request / booking hoặc nhập số booking` };
  if (!r) return { error: `Không tìm thấy request "${ref}"` };
  return linkChat(conversationId, r.id);
}

/** Gỡ hội thoại khỏi chuyến đi → quay về "Mới" ở Pancake Leads */
export async function unlinkChat(conversationId: string): Promise<Result> {
  const user = await requireUser();
  const c = await loadConv(conversationId);
  if (!c) return { error: "Không tìm thấy hội thoại" };
  const { r, b } = await trip(c.request_id);
  if (!r) return { error: "Hội thoại chưa gắn chuyến đi nào" };
  if (!canLinkChat(user, r, b)) return { error: "Bạn không có quyền gỡ chat của chuyến đi này" };
  await (await sql()).tx(async (q) => {
    await q("UPDATE app.chat_conversation SET status = 'NEW', request_id = NULL, handled_by_id = NULL, handled_at = NULL, updated_at = now() WHERE id = $1::uuid", [c.id]);
    await q("DELETE FROM app.chat_conversation_request WHERE conversation_id = $1::uuid AND request_id = $2::uuid", [c.id, r.id]);
  });
  await audit(user.id, "request", r.id, "chat.unlink", { conversationId: c.id, name: c.customer_name ?? undefined, channel: c.channel_name });
  touch();
  return { ok: true };
}

/**
 * Dán link / mã hội thoại Pancake: đã có trong app → gắn; chưa có (chat cũ trước khi nối webhook) → tải từ API Pancake rồi gắn.
 */
export async function importChatToRequest(requestId: string, input: string): Promise<Result & { added?: number }> {
  const user = await requireUser();
  const { r, b } = await trip(requestId);
  if (!r || !canLinkChat(user, r, b)) return { error: "Bạn không có quyền gắn chat cho chuyến đi này" };
  const ref = parsePancakeConversationRef(input);
  if (!ref) return { error: "Không đọc được link / mã hội thoại Pancake" };
  const s = await sql();
  const channels = await s.query<{ id: string; page_id: string; name: string }>("SELECT id, page_id, name FROM app.integration_channel WHERE active");
  const ch = ref.pageId ? channels.find((x) => x.page_id === ref.pageId) : channels.length === 1 ? channels[0] : undefined;
  if (!ch) return { error: ref.pageId ? `Trang Pancake ${ref.pageId} chưa được nối (Quản trị › Tích hợp)` : "Không biết hội thoại thuộc trang nào — dán link đầy đủ từ Pancake" };

  const [existing] = await s.query<{ id: string }>("SELECT id FROM app.chat_conversation WHERE channel_id = $1::uuid AND external_id = $2", [ch.id, ref.conversationId]);
  if (existing) return attach(existing.id, r.id, true);

  let tok: { pageId: string; token: string } | null;
  try {
    tok = await channelToken(ch.id);
  } catch {
    return { error: "Không giải mã được token ở môi trường này (chỉ bản production có khoá)" };
  }
  if (!tok) return { error: "Trang Pancake chưa có token — Quản trị nhập ở Quản trị › Tích hợp" };
  const got = await fetchPancakeMessages(tok, ref.conversationId);
  if ("error" in got) return { error: got.status === 404 || got.status === 400 ? "Pancake không tìm thấy hội thoại này" : got.error };
  if (got.messages.length === 0) return { error: "Pancake không trả tin nào cho hội thoại này — kiểm tra lại link" };

  const firstCustomer = got.messages.filter((m) => m.fromCustomer).sort((a, c) => a.sentAt.localeCompare(c.sentAt))[0];
  // Hội thoại inbox: mã = <page_id>_<id khách>; khác → comment
  const type = ref.conversationId.startsWith(`${ch.page_id}_`) ? "INBOX" : "COMMENT";
  const [row] = await s.query<{ id: string }>(
    `INSERT INTO app.chat_conversation (channel_id, external_id, type, customer_name) VALUES ($1::uuid, $2, $3, $4) ON CONFLICT (channel_id, external_id) DO NOTHING RETURNING id`,
    [ch.id, ref.conversationId, type, firstCustomer?.senderName ?? null],
  );
  if (!row) return { error: "Hội thoại vừa được thêm — thử lại" };
  const added = await storeMessages(row.id, got.messages);
  const { filled } = await s.tx((q) => attachChat(q, user, { conversationId: row.id, requestId: r.id, status: "LINKED", from: "OPEN", fill: "all" }));
  await audit(user.id, "request", r.id, "chat.link", { conversationId: row.id, name: firstCustomer?.senderName, channel: ch.name, imported: added, filled: filled.length ? filled : undefined });
  touch();
  return { ok: true, added };
}
