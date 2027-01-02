"use server";

import { channelOfSource } from "@/lib/domain/channel";
import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getUser } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { ChatTaken, attachChat, attachSamePerson, lockPersonChats } from "@/lib/data/chat-writes";
import { notifyRequestAssigned, notifySharedCustomer } from "@/lib/data/trip-notify";
import { sql, type Row } from "@/lib/data/sql";
import { autoTourCode, codeTakenError, findRequestByRef, salesTag } from "@/lib/domain/code";
import { canSeeCustomer, conflictNotice, customerChoice, duplicateCustomerError, openTripSales, resolveCustomer } from "@/lib/data/customers";
import { todayISO } from "@/lib/domain/dates";
import { parsePaxRange } from "@/lib/domain/pax-range";
import { stateAfter } from "@/lib/domain/request-list";
import { lockRequest, saveState } from "@/lib/data/request-state";
import { toursData } from "@/lib/data/tours";
import { canLinkChat, chatLeadScope, isSalesTeam } from "@/lib/rbac";
import { PICK_IGNORE_REASONS, type IgnoreReason } from "@/lib/inbox";
import { SAME_PERSON, hasPancakeStaff, mayHandleChat } from "@/lib/integrations/leads";
import { requireUser } from "@/lib/session";

/** Trùng code tour: bỏ cả transaction, báo ở ô code */
class CodeTaken extends Error {}

export type LeadFormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; requestId?: string; /** Tạo từ chat, còn hoàn tác được */ undoable?: boolean; notice?: string; noticeHref?: string };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const optInt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : undefined))
  .refine((v) => v === undefined || (Number.isInteger(v) && v >= 0), "Phải là số nguyên ≥ 0");
const optDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ");

const LeadSchema = z.object({
  customerName: z.string().trim().min(2, "Nhập tên khách"),
  salesId: z.string().trim().min(1, "Chọn sales phụ trách"),
  code: opt,
  refPackage: opt,
  tourProductId: opt.refine((v) => v === undefined || /^[0-9a-f-]{36}$/i.test(v), "Tour không hợp lệ"),
  email: opt.refine((v) => !v || /.+@.+\..+/.test(v), "Email không hợp lệ"),
  phone: opt,
  nationality: nationalityField,
  travelDateText: opt,
  travelStart: optDate,
  pax: opt.refine((v) => parsePaxRange(v) !== null, 'Ghi số, hoặc khoảng "4-6"'),
  days: optInt,
  source: opt,
  customerNotes: opt,
  /** Ghi chú nội bộ đầu tiên của request (không lưu vào request) */
  note: opt.refine((v) => !v || v.length <= 5000, "Ghi chú tối đa 5000 ký tự"),
  receivedAt: optDate,
  adId: opt.refine((v) => !v || /^[A-Za-z0-9_-]{3,40}$/.test(v), "Ads ID không hợp lệ"),
});

function fieldErrors(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function touch() {
  revalidatePath("/", "layout");
}

/** Tạo request từ hội thoại Pancake, gán sales, báo cho sales được gán */
export async function createLeadFromChat(conversationId: string, _: LeadFormState, form: FormData): Promise<LeadFormState> {
  const user = await requireUser();
  const scope = await mayHandleChat(user, conversationId);
  if (!scope) return { error: "Bạn không có quyền xử lý lead" };
  const parsed = LeadSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { note, code: manualCode, pax, ...fields } = parsed.data;
  const v = { ...fields, ...parsePaxRange(pax) };
  if (v.tourProductId && !(await toursData()).tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };
  // Sales tự nhận lead của mình: request giao cho chính mình
  const sales = scope === "MINE" ? user : await getUser(v.salesId);
  if (!sales || (scope === "ALL" && !isSalesTeam(sales))) return { fieldErrors: { salesId: "Sales không hợp lệ (cần thuộc team Sales)" } };
  const code = manualCode ?? autoTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName });
  const d = await db();
  const choice = customerChoice(form);
  if (choice.customerId && !canSeeCustomer(user, choice.customerId, d)) return { error: "Không tìm thấy khách hàng đã chọn" };
  const s = await sql();
  let returning = false;
  let clash: ReturnType<typeof conflictNotice> = {};
  let before: ChatBefore[] = [];
  let newCustomerId: string | undefined;
  const made = await s.tx(async (q) => {
    // Khoá hội thoại: chỉ tạo khi còn Mới / Đã bỏ qua (chống bấm 2 lần / 2 người cùng xử lý)
    await lockPersonChats(q, conversationId);
    const [conv] = await q("SELECT id FROM app.chat_conversation WHERE id = $1::uuid AND status IN ('NEW','IGNORED')", [conversationId]);
    if (!conv) throw new ChatTaken();
    const taken = codeTakenError(d, code);
    if (taken) throw new CodeTaken(taken);
    const { nationality, ...rest } = v;
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality }, choice);
    returning = cus.matched;
    clash = conflictNotice(user, d, cus.conflicts);
    const id = await insertRow(q, "request", {
      ...rest,
      channel: channelOfSource(v.source),
      customerId: cus.id,
      salesId: sales.id,
      code,
      receivedAt: v.receivedAt ?? todayISO(),
      status: "NEW",
      legacySource: "2026",
    });
    if (note) await insertRow(q, "internal_note", { requestId: id, authorId: user.id, body: note });
    if (cus.created) newCustomerId = cus.id;
    before = await q<ChatBefore>(
      `SELECT o.id, o.status, o.request_id, o.handled_by_id, o.handled_at::text AS handled_at, o.ignored_reason
         FROM app.chat_conversation c JOIN app.chat_conversation o ON o.id = c.id OR ${SAME_PERSON("c", "o")} WHERE c.id = $1::uuid`,
      [conversationId],
    );
    const from = await attachChat(q, user, { conversationId, requestId: id, status: "LEAD", from: "OPEN", notify: false });
    const more = form.get("samePerson") !== "0" ? await attachSamePerson(q, user, conversationId, id) : [];
    const mine = new Set([conversationId, ...more.map((x) => x.conversationId)]);
    before = before.filter((x) => mine.has(x.id));
    await notifyRequestAssigned(q, user, sales.id, { id, customerName: v.customerName, code }, " mới từ Pancake");
    await notifySharedCustomer(q, user, sales.id, { id, customerName: v.customerName }, openTripSales(d, cus.id, todayISO()));
    return { id, from };
  }).catch((e) => {
    if (e instanceof ChatTaken) return { error: e.message };
    if (e instanceof CodeTaken) return { fieldErrors: { code: e.message } };
    return duplicateCustomerError(e);
  });
  if (!("id" in made)) return made;
  await audit(user.id, "request", made.id, "create_from_chat", { conversationId, code, salesId: sales.id, returningCustomer: returning, pickedCustomer: !!choice.customerId, before, newCustomerId });
  if (made.from.fromRequestId) await audit(user.id, "request", made.from.fromRequestId, "chat.unlink", { conversationId, name: made.from.name, channel: made.from.channel, to: code });
  touch();
  return { ok: true, requestId: made.id, undoable: !note, ...clash };
}

/** Hội thoại trước khi tạo request — để Hoàn tác */
interface ChatBefore extends Row { id: string; status: string; request_id: string | null; handled_by_id: string | null; handled_at: string | null; ignored_reason: string | null }

/**
 * Hoàn tác tạo request vừa bấm (10 phút, đúng người tạo): chỉ khi request còn nguyên, chưa ai làm gì trên đó.
 * Có ghi chú nội bộ thì không hoàn tác (ghi chú không xoá được — db/0003). Xoá request + khách mới tạo kèm, trả hội thoại về đúng trạng thái trước; khách nhắn thêm trong lúc đó vẫn giữ.
 */
export async function undoCreateLead(requestId: string): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!chatLeadScope(user) || !/^[0-9a-f-]{36}$/i.test(requestId)) return { error: "Bạn không có quyền xử lý lead" };
  const gone = "Request đã có người xử lý, không hoàn tác được";
  const done = await (await sql()).tx(async (q) => {
    const [log] = await q<{ detail: { before?: ChatBefore[]; newCustomerId?: string; code?: string } }>(
      `SELECT detail FROM app.audit_log WHERE entity = 'request' AND entity_id = $1::uuid AND action = 'create_from_chat' AND user_id = $2::uuid
          AND created_at > now() - interval '10 minutes' ORDER BY created_at DESC LIMIT 1`,
      [requestId, user.id],
    );
    const chats = log?.detail?.before;
    if (!chats?.length) return { error: "Đã quá 10 phút, không hoàn tác được" };
    // Cùng thứ tự khoá với attachChat: hội thoại trước, request sau
    const linked = await q<{ id: string }>("SELECT id FROM app.chat_conversation WHERE id = ANY($1::uuid[]) OR request_id = $2::uuid ORDER BY id FOR UPDATE", [chats.map((c) => c.id), requestId]);
    const [r] = await q<{ customer_name: string; customer_id: string | null }>(
      `SELECT r.customer_name, r.customer_id FROM app.request r WHERE r.id = $1::uuid AND r.booking_id IS NULL AND r.status = 'NEW' FOR UPDATE`,
      [requestId],
    );
    const [used] = await q<{ n: number }>(
      `SELECT (SELECT count(*) FROM app.follow_up WHERE request_id = $1::uuid) + (SELECT count(*) FROM app.quote WHERE request_id = $1::uuid)
            + (SELECT count(*) FROM app.document_link WHERE request_id = $1::uuid) + (SELECT count(*) FROM app.message_log WHERE request_id = $1::uuid)
            + (SELECT count(*) FROM app.email_log WHERE request_id = $1::uuid) + (SELECT count(*) FROM app.ai_quote_run WHERE request_id = $1::uuid)
            + (SELECT count(*) FROM app.work_task WHERE request_id = $1::uuid) + (SELECT count(*) FROM app.booking WHERE request_id = $1::uuid)
            + (SELECT count(*) FROM app.internal_note WHERE request_id = $1::uuid)
            + (SELECT count(*) FROM app.audit_log WHERE entity = 'request' AND entity_id = $1::uuid AND action <> 'create_from_chat')
            + (SELECT count(*) FROM app.chat_conversation WHERE request_id = $1::uuid AND NOT (id = ANY($2::uuid[])))
            + (SELECT count(*) FROM app.chat_conversation WHERE request_id IS DISTINCT FROM $1::uuid AND id = ANY($2::uuid[])) AS n`,
      [requestId, chats.map((c) => c.id)],
    );
    if (!r || Number(used.n) > 0 || linked.length !== chats.length) return { error: gone };
    for (const c of chats) {
      await q(
        `UPDATE app.chat_conversation SET status = $2, request_id = $3::uuid, handled_by_id = $4::uuid, handled_at = $5::timestamptz, ignored_reason = $6, updated_at = now() WHERE id = $1::uuid`,
        [c.id, c.status, c.request_id, c.handled_by_id, c.handled_at, c.ignored_reason],
      );
      // Khách quay lại: chuyến cũ lại xem được cả hội thoại
      if (c.request_id) await q("UPDATE app.chat_conversation_request SET until = NULL WHERE conversation_id = $1::uuid AND request_id = $2::uuid", [c.id, c.request_id]);
    }
    await q("DELETE FROM app.request WHERE id = $1::uuid", [requestId]);
    const made = log.detail.newCustomerId;
    if (made && made === r.customer_id)
      await q(
        `DELETE FROM app.customer c WHERE c.id = $1::uuid AND NOT c.agency AND NOT EXISTS (SELECT 1 FROM app.request x WHERE x.customer_id = c.id OR x.partner_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM app.booking b WHERE b.partner_id = c.id)`,
        [made],
      );
    return { name: r.customer_name, code: log.detail.code };
  });
  if ("error" in done) return done;
  await audit(user.id, "request", requestId, "undo_create_from_chat", done);
  touch();
  return { ok: true };
}

/**
 * Gắn hội thoại vào request có sẵn (khách cũ nhắn lại / trùng) — nhập code request hoặc chọn từ gợi ý.
 * Request đang Không chốt thì mở lại (khách hỏi tiếp chuyến đó), không thì request nằm ngoài mọi danh sách việc.
 */
export async function linkChatToRequest(conversationId: string, requestRef: string): Promise<{ error?: string; ok?: boolean; requestId?: string; reopened?: boolean }> {
  const user = await requireUser();
  if (!(await mayHandleChat(user, conversationId))) return { error: "Bạn không có quyền xử lý lead" };
  const ref = requestRef.trim().replace(/^.*\/(requests|bookings)\//, "").replace(/[/?#].*$/, "");
  if (!ref) return { error: "Nhập code request" };
  const d = await db();
  const r = findRequestByRef(d.requests, d.bookings, ref);
  if (r === "AMBIGUOUS") return { error: `Code "${ref}" trùng nhiều request — dán link request hoặc nhập số booking` };
  if (!r || !canLinkChat(user, r, r.bookingId ? d.bookings.find((b) => b.id === r.bookingId) : undefined)) return { error: `Không tìm thấy request "${ref}"` };
  let reopened = false;
  const done = await (await sql()).tx(async (q) => {
    await lockPersonChats(q, conversationId);
    const chat = await attachChat(q, user, { conversationId, requestId: r.id, status: "LINKED", from: "OPEN", fill: "all" });
    await attachSamePerson(q, user, conversationId, r.id);
    const now = await lockRequest(q, r.id);
    if (now?.state.status === "LOST" && !now.bookingId) {
      await saveState(q, r.id, now.state, stateAfter(now.state, "CONTACTED", {}, todayISO()), "status", { userId: user.id });
      reopened = true;
    }
    return chat;
  }).catch((e) => {
    if (e instanceof ChatTaken) return { error: e.message };
    throw e;
  });
  if ("error" in done) return done;
  const info = { conversationId, name: done.name, channel: done.channel };
  await audit(user.id, "request", r.id, "chat.link", { ...info, filled: done.filled.length ? done.filled : undefined });
  if (done.fromRequestId) await audit(user.id, "request", done.fromRequestId, "chat.unlink", { ...info, to: r.code ?? r.customerName });
  touch();
  return { ok: true, requestId: r.id, reopened };
}

/**
 * Bỏ qua (spam, hỏi vu vơ…) hoặc khôi phục về Mới — 1 hoặc nhiều hội thoại. Khách quay lại (hội thoại Mới còn gắn chuyến cũ) mà bỏ qua
 * thì trở về chuyến cũ. Hội thoại người khác vừa xử lý, hoặc không phải của mình, thì bỏ khỏi lượt này.
 */
export async function setChatIgnored(conversationIds: string | string[], ignored: boolean, reason?: IgnoreReason): Promise<{ error?: string; ok?: boolean; count?: number }> {
  const user = await requireUser();
  if (reason !== undefined && !PICK_IGNORE_REASONS.includes(reason)) return { error: "Lý do không hợp lệ" };
  const ids: string[] = [];
  for (const id of [...new Set([conversationIds].flat())].slice(0, 500)) if (/^[0-9a-f-]{36}$/i.test(id) && (await mayHandleChat(user, id))) ids.push(id);
  if (!ids.length) return { error: "Bạn không có quyền xử lý lead" };
  const rows = await (await sql()).query<{ id: string }>(
    ignored
      ? `UPDATE app.chat_conversation SET status = CASE WHEN request_id IS NULL THEN 'IGNORED' ELSE 'LINKED' END, ignored_reason = CASE WHEN request_id IS NULL THEN $3 END,
           handled_by_id = $2::uuid, handled_at = now(), updated_at = now() WHERE id = ANY($1::uuid[]) AND status = 'NEW' RETURNING id`
      : `UPDATE app.chat_conversation SET status = 'NEW', ignored_reason = NULL, handled_by_id = NULL, handled_at = CASE WHEN request_id IS NOT NULL THEN last_customer_message_at - interval '1 second' END, updated_at = now()
          WHERE id = ANY($1::uuid[]) AND (status = 'IGNORED' OR (status = 'LINKED' AND handled_by_id = $2::uuid AND handled_at > now() - interval '10 minutes')) RETURNING id`,
    ignored ? [ids, user.id, reason ?? null] : [ids, user.id],
  );
  if (rows.length === 0) return { error: "Hội thoại đã đổi trạng thái — tải lại trang" };
  for (const r of rows) await audit(user.id, "chat_conversation", r.id, ignored ? "ignore" : "restore", ignored && reason ? { reason } : undefined);
  touch();
  return { ok: true, count: rows.length };
}

/** Khách đang có chuyến mà hỏi thêm chuyến khác: đưa hội thoại về Mới để tạo request mới, chuyến cũ giữ đoạn chat tới lúc này */
export async function startNewTrip(conversationId: string): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(conversationId) || !(await mayHandleChat(user, conversationId))) return { error: "Bạn không có quyền xử lý lead" };
  const rows = await (await sql()).query(
    "UPDATE app.chat_conversation SET status = 'NEW', handled_by_id = $2::uuid, handled_at = now(), updated_at = now() WHERE id = $1::uuid AND status IN ('LEAD','LINKED') RETURNING id",
    [conversationId, user.id],
  );
  if (!rows.length) return { error: "Hội thoại đã đổi trạng thái — tải lại trang" };
  await audit(user.id, "chat_conversation", conversationId, "new_trip");
  touch();
  return { ok: true };
}

/** Sales chưa được ghép với nhân viên Pancake → báo Quản trị ghép (1 thông báo chưa đọc / người) */
export async function askPancakeMapping(): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (chatLeadScope(user) !== "MINE" || (await hasPancakeStaff(user.id))) return { error: "Tài khoản đã được ghép — tải lại trang" };
  await (await sql()).query(
    `INSERT INTO app.notification (user_id, actor_id, kind, text, link)
     SELECT u.id, $1::uuid, 'LEAD_ASSIGNED', $2, '/admin/integrations' FROM app.app_user u
      WHERE u.active AND u.role = 'ADMIN' AND NOT EXISTS (SELECT 1 FROM app.notification n WHERE n.user_id = u.id AND n.actor_id = $1::uuid AND n.link = '/admin/integrations' AND n.read_at IS NULL)`,
    [user.id, `${user.name} chưa được ghép với nhân viên Pancake — không thấy hội thoại được gán`],
  );
  return { ok: true };
}
