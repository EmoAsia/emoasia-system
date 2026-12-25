"use server";

import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getUser } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { notifyRequestAssigned } from "@/lib/data/trip-notify";
import { sql } from "@/lib/data/sql";
import { buildTourCode, findRequestByRef, salesTag } from "@/lib/domain/code";
import { canSeeCustomer, resolveCustomer } from "@/lib/data/customers";
import { todayISO } from "@/lib/domain/dates";
import { parsePaxRange } from "@/lib/domain/pax-range";
import { contactConflictNotice } from "@/lib/domain/customer";
import { toursData } from "@/lib/data/tours";
import { chatLeadScope, isSalesTeam } from "@/lib/rbac";
import { isChatAssignedTo } from "@/lib/integrations/leads";
import type { User } from "@/lib/domain/types";
import { requireUser } from "@/lib/session";

export type LeadFormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; requestId?: string; notice?: string };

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

/** Được xử lý hội thoại này không: quản lý → mọi hội thoại; Sales → chỉ hội thoại Pancake gán cho mình */
async function mayHandle(user: User, conversationId: string): Promise<"ALL" | "MINE" | undefined> {
  const scope = chatLeadScope(user);
  if (scope === "MINE" && !(await isChatAssignedTo(conversationId, user.id))) return undefined;
  return scope;
}

function touch() {
  revalidatePath("/", "layout");
}

/** Tạo request từ hội thoại Pancake, gán sales, báo cho sales được gán */
export async function createLeadFromChat(conversationId: string, _: LeadFormState, form: FormData): Promise<LeadFormState> {
  const user = await requireUser();
  const scope = await mayHandle(user, conversationId);
  if (!scope) return { error: "Bạn không có quyền xử lý lead" };
  const parsed = LeadSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { note, code: manualCode, pax, ...fields } = parsed.data;
  const v = { ...fields, ...parsePaxRange(pax) };
  if (v.tourProductId && !(await toursData()).tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };
  // Sales tự nhận lead của mình: request giao cho chính mình
  const sales = scope === "MINE" ? user : await getUser(v.salesId);
  if (!sales || (scope === "ALL" && !isSalesTeam(sales))) return { fieldErrors: { salesId: "Sales không hợp lệ (cần thuộc team Sales)" } };
  const code = manualCode ?? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName, days: v.days, pax: v.pax });
  const d = await db();
  const pickedId = String(form.get("customerId") ?? "").trim() || undefined;
  if (pickedId && !canSeeCustomer(user, pickedId, d.requests)) return { error: "Không tìm thấy khách hàng đã chọn" };
  const s = await sql();
  let returning = false;
  let notice: string | undefined;
  const result = await s.tx(async (q) => {
    // Khoá hội thoại: chỉ tạo lead khi còn "mới" / "đã bỏ qua" (chống bấm 2 lần / 2 người cùng xử lý)
    const [conv] = await q<{ id: string }>(
      "SELECT id FROM app.chat_conversation WHERE id = $1::uuid AND status IN ('NEW','IGNORED') FOR UPDATE",
      [conversationId],
    );
    if (!conv) return null;
    const { nationality, ...rest } = v;
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality }, pickedId, form.get("newCustomer") === "1");
    returning = cus.matched;
    notice = contactConflictNotice(cus.conflicts ?? []);
    const requestId = await insertRow(q, "request", {
      ...rest,
      customerId: cus.id,
      salesId: sales.id,
      code,
      receivedAt: v.receivedAt ?? todayISO(),
      status: "NEW",
      legacySource: "2026",
    });
    if (note) await insertRow(q, "internal_note", { requestId, authorId: user.id, body: note });
    await q(
      "UPDATE app.chat_conversation SET status = 'LEAD', request_id = $2::uuid, handled_by_id = $3::uuid, handled_at = now(), updated_at = now() WHERE id = $1::uuid",
      [conversationId, requestId, user.id],
    );
    await notifyRequestAssigned(q, user, sales.id, { id: requestId, customerName: v.customerName, code }, " mới từ Pancake");
    return requestId;
  });
  if (!result) return { error: "Hội thoại này đã được xử lý — tải lại trang" };
  await audit(user.id, "request", result, "create_from_chat", { conversationId, code, salesId: sales.id, returningCustomer: returning, pickedCustomer: !!pickedId });
  touch();
  return { ok: true, requestId: result, notice };
}

/** Gắn hội thoại vào request có sẵn (khách cũ nhắn lại / trùng) — nhập code request hoặc chọn từ gợi ý */
export async function linkChatToRequest(conversationId: string, requestRef: string): Promise<{ error?: string; ok?: boolean; requestId?: string }> {
  const user = await requireUser();
  const scope = await mayHandle(user, conversationId);
  if (!scope) return { error: "Bạn không có quyền xử lý lead" };
  const ref = requestRef.trim().replace(/^.*\/(requests|bookings)\//, "").replace(/[/?#].*$/, "");
  if (!ref) return { error: "Nhập code request" };
  const d = await db();
  const r = findRequestByRef(d.requests, d.bookings, ref);
  if (r === "AMBIGUOUS") return { error: `Code "${ref}" trùng nhiều request — dán link request hoặc nhập số booking` };
  if (!r || (scope === "MINE" && r.salesId !== user.id)) return { error: `Không tìm thấy request "${ref}"` };
  const rows = await (await sql()).query(
    "UPDATE app.chat_conversation SET status = 'LINKED', request_id = $2::uuid, handled_by_id = $3::uuid, handled_at = now(), updated_at = now() WHERE id = $1::uuid AND status IN ('NEW','IGNORED') RETURNING id",
    [conversationId, r.id, user.id],
  );
  if (rows.length === 0) return { error: "Hội thoại này đã được xử lý — tải lại trang" };
  await audit(user.id, "chat_conversation", conversationId, "link", { requestId: r.id, code: r.code });
  touch();
  return { ok: true, requestId: r.id };
}

/** Bỏ qua (spam, hỏi vu vơ…) hoặc khôi phục về "mới" */
export async function setChatIgnored(conversationId: string, ignored: boolean): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!(await mayHandle(user, conversationId))) return { error: "Bạn không có quyền xử lý lead" };
  const rows = await (await sql()).query(
    ignored
      ? "UPDATE app.chat_conversation SET status = 'IGNORED', handled_by_id = $2::uuid, handled_at = now(), updated_at = now() WHERE id = $1::uuid AND status = 'NEW' RETURNING id"
      : "UPDATE app.chat_conversation SET status = 'NEW', handled_by_id = NULL, handled_at = NULL, updated_at = now() WHERE id = $1::uuid AND status = 'IGNORED' RETURNING id",
    ignored ? [conversationId, user.id] : [conversationId],
  );
  if (rows.length === 0) return { error: "Hội thoại đã đổi trạng thái — tải lại trang" };
  await audit(user.id, "chat_conversation", conversationId, ignored ? "ignore" : "restore");
  touch();
  return { ok: true };
}
