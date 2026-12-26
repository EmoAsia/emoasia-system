"use server";

import { stripThousands } from "@/lib/domain/money-text";
import { toursData } from "@/lib/data/tours";

import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { quotesEnabled } from "@/lib/features";
import { copyQuoteTo, opsServicesForQuote } from "@/lib/data/quote-copy";
import { insertServicesWithForm } from "@/lib/data/booking-form";
import { citiesData } from "@/lib/data/cities";
import { audit, db, dbWithCatalog, getBooking, getRequest, getUser } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { writeFollowUp, writeNewRequest } from "@/lib/data/trip-writes";
import { notifyBookingSales, notifyRequestAssigned } from "@/lib/data/trip-notify";
import { closedAtError } from "@/lib/domain/booking-state";
import { buildTourCode, codeEq, salesTag } from "@/lib/domain/code";
import { contactConflictNotice, customerPatch, findCustomer, searchCustomers, tripProfilePatch } from "@/lib/domain/customer";
import { canSeeCustomer, customerOption, resolveCustomer, visibleCustomerIds, type CustomerOption } from "@/lib/data/customers";
import { insertDefaultInvoice, invoiceDefaults } from "@/lib/invoice-create";
import { followUpAfterQuote, todayISO } from "@/lib/domain/dates";
import { BOOKING_CURRENCIES, DOCUMENT_KINDS, FOLLOW_UP_CHANNELS, REQUEST_STATUSES, type Lead } from "@/lib/domain/types";
import { tripDatesError } from "@/lib/domain/trip-change";
import { FOLLOW_UP_EDIT_HOURS, canEditFollowUpEntry } from "@/lib/domain/follow-up";
import { can, canEditBookingSales, canEditRequest, canLinkTrips, canSeeRequest, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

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

const RequestSchema = z.object({
  customerName: z.string().trim().min(2, "Nhập tên khách"),
  salesId: opt,
  code: opt,
  email: opt.refine((v) => !v || /.+@.+\..+/.test(v), "Email không hợp lệ"),
  phone: opt,
  nationality: nationalityField,
  refPackage: opt,
  tourProductId: opt.refine((v) => v === undefined || /^[0-9a-f-]{36}$/i.test(v), "Tour không hợp lệ"),
  travelDateText: opt,
  travelStart: optDate,
  pax: optInt,
  days: optInt,
  source: opt,
  customerNotes: opt,
  receivedAt: optDate,
  adId: opt.refine((v) => !v || /^[A-Za-z0-9_-]{3,40}$/.test(v), "Ads ID không hợp lệ"),
});

function fieldErrors(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function touch(_id?: string) {
  revalidatePath("/", "layout");
}

const OPTIONAL_FIELDS = ["salesId", "code", "email", "phone", "nationality", "refPackage", "tourProductId", "travelDateText", "travelStart", "pax", "days", "source", "customerNotes", "adId"] as const;

export async function createRequest(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!can(user, "request.create")) return { error: "Bạn không có quyền tạo request" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  if (v.tourProductId && !(await toursData()).tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };
  const salesId = can(user, "request.assign") ? v.salesId : user.id;
  const sales = await getUser(salesId);
  if (sales && sales.id !== user.id && !isSalesTeam(sales)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  const code = v.code ?? (sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName, days: v.days, pax: v.pax }) : undefined);
  const s = await sql();
  // Gắn khách hàng: chọn khách có sẵn → dùng khách đó (cập nhật hồ sơ); không chọn → trùng SĐT/email dùng khách cũ, ngược lại tạo mới
  const d = await db();
  const pickedId = String(form.get("customerId") ?? "").trim() || undefined;
  if (pickedId && !canSeeCustomer(user, pickedId, d.requests)) return { error: "Không tìm thấy khách hàng đã chọn" };
  let match = false;
  // Chọn hội thoại Pancake trong form → gắn luôn (chỉ hội thoại chưa gắn request)
  const chatId = String(form.get("chatId") ?? "").trim();
  if (chatId && (!/^[0-9a-f-]{36}$/i.test(chatId) || user.role === "OPERATOR" || user.role === "ACCOUNTANT")) return { error: "Hội thoại Pancake không hợp lệ" };
  let chatTaken = false;
  const id = await s.tx(async (q) => {
    const { salesId: _s, code: _c, nationality, ...input } = v;
    // Khoá hội thoại trước rồi mới tới khoá tạo khách — cùng thứ tự với Tạo lead ở Pancake chat, không thì hai bên chờ nhau
    if (chatId) await q("SELECT 1 FROM app.chat_conversation WHERE id = $1::uuid FOR UPDATE", [chatId]);
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality }, pickedId, form.get("newCustomer") === "1");
    match = cus.matched;
    const rid = await writeNewRequest(q, input, { customerId: cus.id, salesId: sales?.id, code, today: todayISO() });
    await notifyRequestAssigned(q, user, sales?.id, { id: rid, customerName: v.customerName, code }, " mới");
    if (chatId) {
      const rows = await q(
        `UPDATE app.chat_conversation SET status = 'LEAD', request_id = $2::uuid, handled_by_id = $3::uuid, handled_at = now(), updated_at = now()
          WHERE id = $1::uuid AND status IN ('NEW','IGNORED') RETURNING id`,
        [chatId, rid, user.id],
      );
      // Người khác vừa xử lý hội thoại → huỷ cả request (không tạo trùng)
      if (rows.length === 0) {
        chatTaken = true;
        throw new Error("chat_taken");
      }
      // Chưa nhập Ads ID → lấy quảng cáo gần nhất của hội thoại
      if (!v.adId) {
        await q(
          "UPDATE app.request r SET ad_id = c.ad_id FROM app.chat_conversation c WHERE r.id = $1::uuid AND c.id = $2::uuid AND c.ad_id IS NOT NULL",
          [rid, chatId],
        );
      }
    }
    return rid;
  }).catch((e) => {
    if (chatTaken) return null;
    throw e;
  });
  if (!id) return { error: "Hội thoại Pancake vừa được gắn vào request khác — bỏ chọn hoặc chọn hội thoại khác" };
  await audit(user.id, "request", id, "create", { code, returningCustomer: match, pickedCustomer: !!pickedId, fromChat: chatId || undefined });
  touch();
  redirect(`/requests/${id}`);
}

/** Code của request đang đúng bằng code app sinh theo sales hiện tại (chưa ai sửa tay) */
async function isAutoCode(r: Pick<Lead, "code" | "salesId" | "travelStart" | "customerName" | "days" | "pax">): Promise<boolean> {
  const owner = r.salesId ? await getUser(r.salesId) : undefined;
  return !!owner && codeEq(r.code, buildTourCode({ start: r.travelStart, tag: salesTag(owner), name: r.customerName, days: r.days, pax: r.pax }));
}

export async function updateRequest(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canSeeRequest(user, r) || !canEditRequest(user, r)) return { error: "Bạn không có quyền sửa request này" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  // Đã chốt booking: sales đổi ở booking, không thì hai bên ghi hai người
  const salesId = can(user, "request.assign") && !r.bookingId ? v.salesId : r.salesId;
  if (salesId && salesId !== r.salesId && salesId !== user.id) {
    const to = await getUser(salesId);
    if (!to || !isSalesTeam(to)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  }
  // Request chưa có code (tạo lúc chưa chia sales), hoặc chuyển sales mà code cũ chưa ai sửa tay → sinh code theo sales
  const sales = salesId ? await getUser(salesId) : undefined;
  const keepCode = v.code && (v.code !== r.code || salesId === r.salesId || !(await isAutoCode(r)));
  const code = keepCode ? v.code : sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName, days: v.days, pax: v.pax }) : v.code;
  if (v.tourProductId && !(await toursData()).tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };
  const patch = nullify({ ...v, code, salesId, receivedAt: v.receivedAt ?? r.receivedAt }, [...OPTIONAL_FIELDS]);
  // Form không có ô chọn tour (báo giá đang tắt) → giữ tour đã chọn
  if (!form.has("tourProductId")) delete (patch as Record<string, unknown>).tourProductId;
  // Form không có ô Ads ID (vd. AI / MCP) → giữ nguyên
  if (!form.has("adId")) delete (patch as Record<string, unknown>).adId;
  // Quốc tịch là thông tin của khách hàng → ghi vào hồ sơ khách
  delete (patch as Record<string, unknown>).nationality;
  // SĐT / email sửa ở request → cập nhật hồ sơ khách (ô trống không xoá; trùng khách khác thì bỏ + báo); tên chỉ điền khi hồ sơ trống
  const all = (await db()).customers;
  const cus = r.customerId ? all.find((c) => c.id === r.customerId) : undefined;
  const { patch: cusPatch, conflicts } = cus ? tripProfilePatch(cus, { name: v.customerName, phone: v.phone, email: v.email }, all) : { patch: {}, conflicts: [] };
  await (await sql()).tx(async (q) => {
    await updateRow(q, "request", id, patch);
    if (r.customerId && (Object.keys(cusPatch).length || form.has("nationality")))
      await updateRow(q, "customer", r.customerId, { ...cusPatch, ...(form.has("nationality") ? { nationality: v.nationality ?? null } : {}) });
    // SĐT / email là của cùng một khách: booking đã chốt theo request (ô xoá trắng thì không xoá ở booking)
    const contact = Object.fromEntries((["phone", "email"] as const).filter((k) => v[k] && v[k] !== r[k]).map((k) => [k, v[k]]));
    if (r.bookingId && Object.keys(contact).length) await updateRow(q, "booking", r.bookingId, contact);
    if (salesId !== r.salesId) await notifyRequestAssigned(q, user, salesId, { id, customerName: v.customerName, code });
  });
  await audit(user.id, "request", id, "update", r.code !== code ? { code: [r.code, code] } : undefined);
  touch(id);
  return { ok: true, notice: contactConflictNotice(conflicts) };
}

/** Chia sales nhanh ngay ở Tổng quan request (người có quyền chia) — code chưa có hoặc chưa ai sửa tay thì sinh theo sales mới */
export async function assignRequestSales(id: string, salesId: string | null): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canEditRequest(user, r) || !can(user, "request.assign")) return { error: "Bạn không có quyền chia sales" };
  if (r.bookingId) return { error: "Request đã chốt booking — đổi sales ở booking" };
  if ((salesId ?? null) === (r.salesId ?? null)) return { ok: true };
  const sales = salesId ? await getUser(salesId) : undefined;
  if (salesId && (!sales?.active || (sales.id !== user.id && !isSalesTeam(sales)))) return { error: "Người này không thuộc team Sales" };
  const code = sales && (!r.code || (await isAutoCode(r))) ? buildTourCode({ start: r.travelStart, tag: salesTag(sales), name: r.customerName, days: r.days, pax: r.pax }) : r.code;
  await (await sql()).tx(async (q) => {
    await updateRow(q, "request", id, { salesId: salesId ?? null, code });
    await notifyRequestAssigned(q, user, salesId, { id, customerName: r.customerName, code });
  });
  await audit(user.id, "request", id, "update", { salesId: [r.salesId ?? null, salesId], ...(code !== r.code ? { code: [r.code ?? null, code] } : {}) });
  touch(id);
  return { ok: true };
}

const StatusSchema = z.object({
  status: z.enum(REQUEST_STATUSES),
  lostReason: opt,
  nextFollowUpAt: optDate,
});

export async function setRequestStatus(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  const parsed = StatusSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { status, lostReason, nextFollowUpAt } = parsed.data;
  if (status === "WON" && !r.bookingId) return { error: "Dùng nút \"Chuyển thành booking\" để chốt" };
  if (status === "LOST" && !lostReason) return { fieldErrors: { lostReason: "Nhập lý do không chốt" } };
  // Đã có booking: trạng thái đi theo booking (giao diện cũng ẩn nút) — đổi ở đây thì booking đang chạy mà request lại Không chốt / đang mở
  if (r.bookingId && status !== "WON") return { error: "Request đã chốt booking — không đổi trạng thái ở request" };
  const closed = status === "WON" || status === "LOST";
  await updateRow((await sql()).query, "request", id, {
    status,
    lostReason: status === "LOST" ? lostReason : null,
    quoteSentAt: status === "QUOTED" && !r.quoteSentAt ? todayISO() : undefined,
    nextFollowUpAt: closed
      ? null
      : nextFollowUpAt ?? (status === "QUOTED" && r.status !== "QUOTED" ? followUpAfterQuote(r.nextFollowUpAt, todayISO()) : r.nextFollowUpAt ?? null),
  });
  await audit(user.id, "request", id, "status", { from: r.status, to: status });
  touch(id);
  return { ok: true };
}

const FollowUpSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  feedback: z.string().trim().min(2, "Ghi feedback của khách"),
  nextFollowUpAt: optDate,
  channel: z.enum(FOLLOW_UP_CHANNELS).optional().or(z.literal("").transform(() => undefined)),
  noReply: z.string().optional().transform((v) => v === "1" || v === "on"),
  /** CONTINUE: hẹn lần sau · WON: khách đồng ý → sang chốt booking · LOST: không chốt (feedback = lý do) */
  outcome: z.enum(["CONTINUE", "WON", "LOST"]).default("CONTINUE"),
});

export async function addFollowUp(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(requestId);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  if (r.status === "WON" || r.status === "LOST") return { error: "Request đã đóng" };
  const parsed = FollowUpSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { outcome, ...v } = parsed.data;
  const s = await sql();
  const today = todayISO();
  await s.tx(async (q) => {
    await writeFollowUp(q, user, r, { ...v, nextFollowUpAt: outcome === "WON" ? today : v.nextFollowUpAt }, today);
    if (outcome === "LOST") await updateRow(q, "request", r.id, { status: "LOST", lostReason: v.feedback, nextFollowUpAt: null });
  });
  if (outcome === "LOST") await audit(user.id, "request", r.id, "status", { from: r.status, to: "LOST", via: "follow_up" });
  touch(requestId);
  return { ok: true };
}

const FollowUpEditSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  feedback: z.string().trim().min(2, "Ghi feedback của khách"),
  channel: z.enum(FOLLOW_UP_CHANNELS).optional().or(z.literal("").transform(() => undefined)),
  noReply: z.string().optional().transform((v) => v === "1" || v === "on"),
});

async function ownFollowUp(id: string) {
  const user = await requireUser();
  const f = (await db()).followUps.find((x) => x.id === id);
  if (!f) return { error: "Không tìm thấy" } as const;
  const r = await getRequest(f.requestId);
  if (!r || !canEditRequest(user, r) || !canEditFollowUpEntry(f, user.id)) return { error: `Chỉ người ghi được sửa / xoá trong ${FOLLOW_UP_EDIT_HOURS} giờ` } as const;
  return { user, f } as const;
}

/** Sửa lần follow-up của mình (trong 24 giờ) — ghi audit_log để xem lại bản cũ */
export async function updateFollowUp(id: string, _: FormState, form: FormData): Promise<FormState> {
  const o = await ownFollowUp(id);
  if ("error" in o) return { error: o.error };
  const parsed = FollowUpEditSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  await updateRow((await sql()).query, "follow_up", id, { date: v.date, feedback: v.feedback, channel: v.channel ?? null, noReply: v.noReply });
  await audit(o.user.id, "follow_up", id, "update", { requestId: o.f.requestId, before: { date: o.f.date, feedback: o.f.feedback, channel: o.f.channel, noReply: o.f.noReply } });
  touch();
  return { ok: true };
}

/** Xoá lần follow-up ghi nhầm (người ghi, trong 24 giờ) — bản cũ giữ trong audit_log */
export async function deleteFollowUp(id: string): Promise<FormState> {
  const o = await ownFollowUp(id);
  if ("error" in o) return { error: o.error };
  await (await sql()).query(`DELETE FROM app.follow_up WHERE id = $1`, [id]);
  await audit(o.user.id, "follow_up", id, "delete", { requestId: o.f.requestId, before: { date: o.f.date, feedback: o.f.feedback, channel: o.f.channel, noReply: o.f.noReply } });
  touch();
  return { ok: true };
}

const DocSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  label: opt,
  url: z.string().trim().url("Link không hợp lệ").refine((v) => /^https?:\/\//i.test(v), "Link phải bắt đầu bằng http(s)://"),
});

export async function addDocument(target: { requestId?: string; bookingId?: string }, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  // `target` do client gửi: chỉ lấy đúng 2 id đã kiểm quyền, không chép cả object vào câu INSERT
  const r = target?.requestId ? await getRequest(String(target.requestId)) : undefined;
  const b = target?.bookingId ? await getBooking(String(target.bookingId)) : undefined;
  if (!r && !b) return { error: "Bạn không có quyền" };
  if (target.requestId && (!r || !canEditRequest(user, r))) return { error: "Bạn không có quyền" };
  if (target.bookingId && (!b || !canEditBookingSales(user, b))) return { error: "Bạn không có quyền" };
  const parsed = DocSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  await insertRow((await sql()).query, "document_link", { requestId: r?.id, bookingId: b?.id, ...parsed.data, createdAt: todayISO() });
  touch();
  return { ok: true };
}

const ConvertSchema = z
  .object({
    code: z.string().trim().min(5, "Nhập code"),
    customerName: z.string().trim().min(2),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày đến"),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày đi"),
    closedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày chốt"),
    adults: z.coerce.number().int().min(1, "Ít nhất 1 người lớn"),
    children: z.coerce.number().int().min(0),
    landTourVN: z.preprocess(stripThousands, z.coerce.number().min(0)),
    landTourIntl: z.preprocess(stripThousands, z.coerce.number().min(0)),
    airfare: z.preprocess(stripThousands, z.coerce.number().min(0)),
    /** Tiền tệ giá bán (db/0150) — không gửi = VND (MCP / form cũ); giao diện mặc định USD */
    currency: z.enum(BOOKING_CURRENCIES).optional(),
    fxRate: z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập tỷ giá" }).positive("Tỷ giá phải lớn hơn 0").optional()),
    supportSalesId: opt,
    /** Request chưa chia sales → sales phụ trách chọn lúc chốt */
    salesId: opt,
    nationality: nationalityField,
    /** Chốt từ báo giá (D4): giá lấy từ báo giá, tự sinh dòng Phiếu điều tour */
    quoteId: opt,
  })
  .superRefine((v, ctx) => {
    for (const [path, message] of Object.entries(tripDatesError(v, todayISO()) ?? {})) ctx.addIssue({ code: "custom", path: [path], message });
  });

/** Khoá request trong transaction rồi xem đã nối booking chưa — 2 người chốt / nối cùng lúc thì chỉ 1 người được */
async function requestTaken(q: Query, requestId: string): Promise<boolean> {
  const [r] = await q<{ booking_id: string | null }>("SELECT booking_id FROM app.request WHERE id = $1 FOR UPDATE", [requestId]);
  return !r || !!r.booking_id;
}

/** Lỗi trùng code booking ở DB (2 người lưu cùng code cùng lúc, kiểm tra trước đó chưa thấy nhau) */
const isCodeTaken = (e: unknown) => {
  const x = e as { code?: string; constraint?: string; message?: string };
  return x?.code === "23505" && /booking_code_active/.test(`${x.constraint ?? ""} ${x.message ?? ""}`);
};

export async function convertToBooking(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(requestId);
  if (!r || !canEditRequest(user, r) || user.role === "MARKETING") return { error: "Bạn không có quyền chốt request này" };
  if (r.bookingId) return { error: "Request đã có booking" };
  const parsed = ConvertSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const badDate = closedAtError(v.closedAt, todayISO(), can(user, "booking.edit_any"));
  if (badDate) return { fieldErrors: { closedAt: badDate } };
  // Request chưa chia sales → chọn ngay lúc chốt (người không có quyền chia chỉ tự nhận)
  let salesId = r.salesId;
  if (!salesId) {
    const pick = can(user, "request.assign") ? v.salesId : user.id;
    if (!pick) return { fieldErrors: { salesId: "Chọn sales phụ trách" } };
    const sp = await getUser(pick);
    if (!sp?.active || (sp.id !== user.id && !isSalesTeam(sp))) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
    salesId = sp.id;
  }
  if (v.supportSalesId && v.supportSalesId !== salesId) {
    const sp = await getUser(v.supportSalesId);
    if (!sp || !isSalesTeam(sp)) return { fieldErrors: { supportSalesId: "Người này không thuộc team Sales" } };
  }
  if ((await db()).bookings.some((b) => codeEq(b.code, v.code) && b.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng cho booking khác" } };
  const d = await dbWithCatalog();
  const settings = d.settings;
  // Báo giá trong app tắt → chốt booking nhập tay như cũ, bỏ qua quoteId
  if (v.quoteId && !quotesEnabled(d.settings)) v.quoteId = undefined;
  const quote = v.quoteId ? d.quotes.find((x) => x.id === v.quoteId && x.requestId === r.id) : undefined;
  if (v.quoteId && !quote) return { error: "Không tìm thấy báo giá của request này" };
  // Bản đã gửi khách tự thành khách chốt lúc tạo booking (không phải bấm Khách chốt trước)
  if (quote && quote.status !== "SENT" && quote.status !== "ACCEPTED") return { error: `RV${quote.revision} ${quote.status === "DRAFT" ? "còn là bản nháp — gửi khách trước khi tạo booking" : "đã đánh dấu không dùng"}` };
  const currency = v.currency ?? "VND";
  const fxRate = currency === "USD" ? v.fxRate ?? settings.usdRate : 1;
  const { quoteId: _qid, ...rest } = v;
  const bookingData = { ...rest, currency, fxRate };
  const cities = await citiesData();
  const s = await sql();
  let codeTaken = false;
  const bookingId = await s.tx(async (q) => {
    if (await requestTaken(q, r.id)) return null;
    const id = await insertRow(q, "booking", {
      ...bookingData,
      requestId: r.id,
      salesId,
      supportSalesId: v.supportSalesId && v.supportSalesId !== salesId ? v.supportSalesId : undefined,
      phone: r.phone,
      // Lời nhắn khách gửi kèm lúc xác nhận (ăn chay, loại giường…) → Lưu ý khác: điều hành, phiếu guide đều thấy
      otherNotes: quote?.customerConfirmNote ? `Khách nhắn: ${quote.customerConfirmNote}` : undefined,
      email: r.email,
      status: "ACTIVE",
      opsStatus: "NOT_SENT",
    });
    await updateRow(q, "request", r.id, { bookingId: id, status: "WON", nextFollowUpAt: null, ...(r.salesId ? {} : { salesId }) });
    await notifyBookingSales(q, { id, requestId: r.id, code: v.code }, user, salesId, v.supportSalesId && v.supportSalesId !== salesId ? v.supportSalesId : undefined);
    await q("UPDATE app.document_link SET booking_id = $1 WHERE request_id = $2", [id, r.id]);
    // Hồ sơ khách chưa có quốc tịch → lấy theo booking
    const cus = r.customerId ? d.customers.find((c) => c.id === r.customerId) : undefined;
    if (cus) await updateRow(q, "customer", cus.id, customerPatch(cus, { nationality: v.nationality }, "fill"));
    // Invoice nháp INV1 từ giá booking: lịch thu (cọc + còn lại) để nhắc trên Hôm nay; sales sửa / gửi ở tab Thanh toán
    await insertDefaultInvoice(q, { ...bookingData, id }, invoiceDefaults(settings, quote), { existingNos: d.customerInvoices.map((x) => x.invoiceNo), userId: user.id });
    if (quote) {
      // Báo giá được chốt (lịch sử chào giá của request); các bản đã gửi / từng chốt khác coi như không dùng
      await updateRow(q, "quote", quote.id, { status: "ACCEPTED" });
      await q("UPDATE app.quote SET status = 'DECLINED' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status IN ('SENT', 'ACCEPTED')", [r.id, quote.id]);
      // Chép thành chương trình của booking (bản chính); từ đây sửa chương trình ở booking, request giữ nguyên lịch sử
      const copy = await copyQuoteTo(q, d, { ...quote, status: "ACCEPTED" }, { bookingId: id });
      await updateRow(q, "booking", id, { acceptedQuoteId: copy.id });
      // Bản giá tay không có dịch vụ danh mục → không sinh dòng Phiếu điều tour
      if (quote.pricingMode !== "MANUAL") {
        const services = opsServicesForQuote(d, quote, copy.lines, v.startDate, v.adults + v.children, cities);
        await insertServicesWithForm(q, id, services);
      }
    }
    return id;
  }).catch((e) => {
    if (!isCodeTaken(e)) throw e;
    codeTaken = true;
    return null;
  });
  if (codeTaken) return { fieldErrors: { code: "Code đã được dùng cho booking khác" } };
  if (!bookingId) return { error: "Request đã có booking" };
  await audit(user.id, "booking", bookingId, "create", { code: v.code, fromRequest: r.id, fromQuote: quote?.revision, manual: quote?.pricingMode === "MANUAL" || undefined });
  touch(requestId);
  redirect(`/bookings/${bookingId}?created=1`);
}

/** Tra khách cũ theo SĐT/email (chỉ trả tên + số chuyến, không lộ thông tin khác) */
export async function lookupCustomer(phone: string, email: string): Promise<{ name: string; trips: number } | null> {
  const user = await requireUser();
  if (!can(user, "request.create")) return null;
  const d = await db();
  const c = findCustomer(d.customers, { phone, email });
  if (!c) return null;
  return { name: c.name, trips: d.requests.filter((r) => r.customerId === c.id).length };
}

/** Nối request với booking (cả 2 đang chưa nối): request → WON, tài liệu của request chuyển sang booking */
export async function linkRequestBooking(requestId: string, bookingId: string): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!canLinkTrips(user)) return { error: "Bạn không có quyền" };
  const d = await db();
  const r = d.requests.find((x) => x.id === requestId);
  const b = d.bookings.find((x) => x.id === bookingId);
  if (!r || !b) return { error: "Không tìm thấy request / booking" };
  if (r.bookingId) return { error: "Request đã nối với booking khác" };
  if (b.requestId) return { error: "Booking đã nối với request khác" };
  const linked = await (await sql()).tx(async (q) => {
    if (await requestTaken(q, r.id)) return false;
    const [free] = await q("SELECT 1 FROM app.booking WHERE id = $1 AND request_id IS NULL FOR UPDATE", [b.id]);
    if (!free) return false;
    await updateRow(q, "booking", b.id, { requestId: r.id });
    await updateRow(q, "request", r.id, { bookingId: b.id, status: "WON", lostReason: null, nextFollowUpAt: null });
    await q("UPDATE app.document_link SET booking_id = $1 WHERE request_id = $2 AND booking_id IS NULL", [b.id, r.id]);
    return true;
  });
  if (!linked) return { error: "Request / booking vừa được nối với bản khác — tải lại trang" };
  await audit(user.id, "request", r.id, "link_booking", { bookingId: b.id, code: b.code, fromStatus: r.status });
  touch();
  return { ok: true };
}

const DirectSchema = z.object({
  phone: opt,
  email: z.string().trim().toLowerCase().email("Email không hợp lệ").optional().or(z.literal("")).transform((v) => v || undefined),
  source: z.string().trim().min(1, "Chọn nguồn"),
  salesId: opt,
});

/**
 * Tạo booking không qua request (khách quen, B2B, giới thiệu…): app tạo request ẩn (giữ nguồn + khách) rồi chốt luôn,
 * để booking vẫn có request gốc và vào thống kê convert.
 */
export async function createDirectBooking(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!can(user, "request.create") || user.role === "MARKETING") return { error: "Bạn không có quyền" };
  const extra = DirectSchema.safeParse(Object.fromEntries(form));
  const main = ConvertSchema.safeParse(Object.fromEntries(form));
  if (!extra.success || !main.success) return { fieldErrors: { ...(extra.success ? {} : fieldErrors(extra.error)), ...(main.success ? {} : fieldErrors(main.error)) } };
  const v = { ...main.data, ...extra.data };
  const badDate = closedAtError(v.closedAt, todayISO(), can(user, "booking.edit_any"));
  if (badDate) return { fieldErrors: { closedAt: badDate } };
  const d = await db();
  if (d.bookings.some((b) => codeEq(b.code, v.code) && b.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng cho booking khác" } };
  const salesId = can(user, "request.assign") && v.salesId ? v.salesId : user.id;
  const sales = await getUser(salesId);
  if (!sales?.active) return { fieldErrors: { salesId: "Chọn sales" } };
  if (sales.id !== user.id && !isSalesTeam(sales)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  const pickedId = String(form.get("customerId") ?? "").trim() || undefined;
  if (pickedId && !canSeeCustomer(user, pickedId, d.requests)) return { error: "Không tìm thấy khách hàng đã chọn" };
  const s = await sql();
  let newCustomerId: string | undefined;
  let match = false;
  const requestId = await s.tx(async (q) => {
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality: v.nationality }, pickedId, form.get("newCustomer") === "1");
    if (cus.created) newCustomerId = cus.id;
    match = cus.matched;
    const customerId = cus.id;
    return insertRow(q, "request", {
      customerName: v.customerName, phone: v.phone, email: v.email, source: v.source,
      customerId, salesId: sales.id, code: v.code, receivedAt: v.closedAt, travelStart: v.startDate,
      pax: v.adults + v.children, status: "CONTACTED", legacySource: "2026",
    });
  });
  await audit(user.id, "request", requestId, "create", { code: v.code, direct: true, returningCustomer: match, pickedCustomer: !!pickedId });
  // Chốt luôn bằng luồng chuẩn (lịch thanh toán, nối request ↔ booking…). Thành công → convertToBooking redirect sang chuyến đi;
  // lỗi → xoá request (và khách) vừa tạo
  const r = await convertToBooking(requestId, {}, form);
  await s.query("DELETE FROM app.request WHERE id = $1", [requestId]);
  if (newCustomerId) await s.query("DELETE FROM app.customer WHERE id = $1", [newCustomerId]);
  return r;
}

/** Ô chọn khách hàng: tìm theo tên / SĐT / email trong số khách người dùng được xem */
export async function findCustomers(query: string): Promise<CustomerOption[]> {
  const user = await requireUser();
  if (!can(user, "request.create")) return [];
  const d = await db();
  const ids = visibleCustomerIds(user, d.requests);
  const pool = ids ? d.customers.filter((c) => ids.has(c.id)) : d.customers;
  return searchCustomers(pool, query).map((c) => customerOption(c, d));
}

/**
 * Đổi khách hàng của request: request (và booking nếu có) lấy tên / SĐT / email theo hồ sơ khách mới.
 * `deleteOld` → xoá hồ sơ khách cũ khi không còn chuyến nào.
 */
export async function changeRequestCustomer(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const d = await db();
  const r = d.requests.find((x) => x.id === requestId);
  if (!r || !canSeeRequest(user, r) || !canEditRequest(user, r)) return { error: "Bạn không có quyền sửa request này" };
  const toId = String(form.get("customerId") ?? "").trim();
  const to = d.customers.find((c) => c.id === toId);
  if (!to || !canSeeCustomer(user, to.id, d.requests)) return { fieldErrors: { customerId: "Chọn khách hàng" } };
  if (to.id === r.customerId) return { fieldErrors: { customerId: "Request đang gắn khách này" } };
  const old = r.customerId ? d.customers.find((c) => c.id === r.customerId) : undefined;
  const deleteOld = form.get("deleteOld") === "1" && !!old && !d.requests.some((x) => x.customerId === old.id && x.id !== r.id);
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  const contact = { customerName: to.name, phone: to.phone ?? null, email: to.email ?? null };
  await (await sql()).tx(async (q) => {
    await updateRow(q, "request", r.id, { customerId: to.id, ...contact });
    if (b) await updateRow(q, "booking", b.id, { ...contact, nationality: to.nationality ?? b.nationality });
    if (deleteOld) await q("DELETE FROM app.customer WHERE id = $1", [old!.id]);
  });
  await audit(user.id, "request", r.id, "change_customer", {
    from: old ? { id: old.id, name: old.name } : undefined,
    to: { id: to.id, name: to.name },
    contact: { customerName: r.customerName, phone: r.phone, email: r.email },
    // Hồ sơ cũ bị xoá: lưu lại để khôi phục được
    deleted: deleteOld ? { name: old!.name, phone: old!.phone, email: old!.email, nationality: old!.nationality, note: old!.note } : undefined,
  });
  touch();
  return { ok: true };
}

