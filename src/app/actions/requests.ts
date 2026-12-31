"use server";

import { stripThousands } from "@/lib/domain/money-text";
import { toursData } from "@/lib/data/tours";

import { nationalityField } from "@/lib/nationality-field";
import { channelFields, partnerSellField, readChannel } from "@/lib/channel-field";
import { channelSettings } from "@/lib/domain/channel";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { quotesEnabled } from "@/lib/features";
import { copyQuoteTo, opsServicesForQuote } from "@/lib/data/quote-copy";
import { quoteForTrip } from "@/lib/data/quote-source";
import { insertServicesWithForm } from "@/lib/data/booking-form";
import { holdRequest } from "@/lib/data/booking-hold";
import { citiesData } from "@/lib/data/cities";
import { audit, db, dbWithCatalog, getBooking, getRequest, getUser, impersonatorTag, withQuotes } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { writeNewRequest } from "@/lib/data/trip-writes";
import { deleteFollowUpEntry, lockRequest, newBatch, saveState, writeFollowUp } from "@/lib/data/request-state";
import { notifyBookingSales, notifyOps, notifyRequestAssigned, notifySales, notifySharedCustomer } from "@/lib/data/trip-notify";
import { closedAtError, defaultCutOff, holdError, isHolding } from "@/lib/domain/booking-state";
import { bookingCodeError, buildTourCode, codeEq, codeTakenError, isAutoTourCode, salesTag } from "@/lib/domain/code";
import { customerPatch, searchCustomers, tripProfilePatch, withoutContactConflicts } from "@/lib/domain/customer";
import {
  canSeeCustomer, conflictNotice, customerChoice, customerOption, duplicateCustomerError, matchCustomer, openTripSales, resolveCustomer, visibleCustomerIds,
  type CustomerMatch, type CustomerOption,
} from "@/lib/data/customers";
import { ChatTaken, attachChat, attachSamePerson, lockPersonChats } from "@/lib/data/chat-writes";
import { insertDefaultInvoice, invoiceDefaults } from "@/lib/invoice-create";
import { todayISO } from "@/lib/domain/dates";
import { LOST_CODES, lostError } from "@/lib/domain/lost";
import { parsePaxRange } from "@/lib/domain/pax-range";
import { stateAfter } from "@/lib/domain/request-list";
import { BOOKING_CURRENCIES, DOCUMENT_KINDS, FOLLOW_UP_CHANNELS, REQUEST_STATUSES, type Lead } from "@/lib/domain/types";
import { describeBookingChanges } from "@/lib/domain/resources";
import { tripDatesError } from "@/lib/domain/trip-change";
import { FOLLOW_UP_EDIT_HOURS, canEditFollowUpEntry } from "@/lib/domain/follow-up";
import { can, canEditBookingSales, canEditRequest, canLinkTrips, canSeeRequest, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { mayHandleChat } from "@/lib/integrations/leads";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string; /** Nút Mở cạnh câu báo */ noticeHref?: string };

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

/** Số khách: một số hoặc một khoảng "4-6" */
const paxField = opt.refine((v) => parsePaxRange(v) !== null, 'Ghi số, hoặc khoảng "4-6"');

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
  pax: paxField,
  days: optInt,
  source: opt,
  ...channelFields,
  customerNotes: opt,
  receivedAt: optDate,
  adId: opt.refine((v) => !v || /^[A-Za-z0-9_-]{3,40}$/.test(v), "Ads ID không hợp lệ"),
});

/** Ô nhập → cột của request (số khách tách pax / paxMax) */
function requestInput({ pax, ...v }: z.infer<typeof RequestSchema>) {
  return { ...v, ...parsePaxRange(pax) };
}

function fieldErrors(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function touch(_id?: string) {
  revalidatePath("/", "layout");
}

const OPTIONAL_FIELDS = ["salesId", "code", "email", "phone", "nationality", "refPackage", "tourProductId", "travelDateText", "travelStart", "pax", "paxMax", "days", "source", "partnerId", "customerNotes", "adId"] as const;

export async function createRequest(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!can(user, "request.create")) return { error: "Bạn không có quyền tạo request" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = requestInput(parsed.data);
  if (v.tourProductId && !(await toursData()).tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };
  const salesId = can(user, "request.assign") ? v.salesId : user.id;
  const sales = await getUser(salesId);
  if (sales && sales.id !== user.id && !isSalesTeam(sales)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  const code = v.code ?? (sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName }) : undefined);
  const s = await sql();
  // Gắn khách hàng: chọn khách có sẵn → dùng khách đó (cập nhật hồ sơ); không chọn → trùng SĐT/email dùng khách cũ, ngược lại tạo mới
  const d = await db();
  const ch = readChannel(v, d.customers);
  if ("error" in ch) return { fieldErrors: { partnerId: ch.error } };
  const taken = codeTakenError(d, code);
  if (taken) return { fieldErrors: { code: taken } };
  const choice = customerChoice(form);
  if (choice.customerId && !canSeeCustomer(user, choice.customerId, d)) return { error: "Không tìm thấy khách hàng đã chọn" };
  let match = false;
  // Chọn hội thoại Pancake trong form → gắn luôn (chỉ hội thoại chưa gắn request)
  const chatId = String(form.get("chatId") ?? "").trim();
  if (chatId && (!/^[0-9a-f-]{36}$/i.test(chatId) || !(await mayHandleChat(user, chatId)))) return { error: "Hội thoại này không gán cho bạn trên Pancake — bỏ chọn rồi lưu lại" };
  const made = await s.tx(async (q) => {
    const { salesId: _s, code: _c, nationality, ...input } = v;
    // Khoá hội thoại trước rồi mới tới khoá tạo khách — cùng thứ tự với Pancake Leads, không thì hai bên chờ nhau
    if (chatId) await lockPersonChats(q, chatId);
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality }, choice);
    match = cus.matched;
    const id = await writeNewRequest(q, { ...input, ...ch }, { customerId: cus.id, salesId: sales?.id, code, today: todayISO() });
    await notifyRequestAssigned(q, user, sales?.id, { id, customerName: v.customerName, code }, " mới");
    await notifySharedCustomer(q, user, sales?.id, { id, customerName: v.customerName }, openTripSales(d, cus.id, todayISO()));
    if (chatId) {
      // Người khác vừa xử lý hội thoại → huỷ cả request (không tạo trùng). Chưa nhập Ads ID → lấy quảng cáo gần nhất của hội thoại
      await attachChat(q, user, { conversationId: chatId, requestId: id, status: "LEAD", from: "OPEN", fill: "ad", notify: false });
      await attachSamePerson(q, user, chatId, id);
    }
    return { id };
  }).catch((e) => {
    if (e instanceof ChatTaken) return { error: "Hội thoại Pancake vừa được gắn vào request khác — bỏ chọn hoặc chọn hội thoại khác" };
    return duplicateCustomerError(e);
  });
  if (!("id" in made)) return made;
  await audit(user.id, "request", made.id, "create", { code, returningCustomer: match, pickedCustomer: !!choice.customerId, fromChat: chatId || undefined });
  touch();
  redirect(`/requests/${made.id}`);
}

/** Code của request đang đúng bằng code app sinh theo sales hiện tại (chưa ai sửa tay) */
async function isAutoCode(r: Pick<Lead, "code" | "salesId" | "travelStart" | "customerName" | "days" | "pax">): Promise<boolean> {
  const owner = r.salesId ? await getUser(r.salesId) : undefined;
  return !!owner && isAutoTourCode(r.code, { start: r.travelStart, tag: salesTag(owner), name: r.customerName, days: r.days, pax: r.pax });
}

/**
 * Sửa request. Form gửi kèm `was` (giá trị các ô lúc mở): chỉ ghi ô người dùng thực sự đổi, người khác vừa sửa ô khác
 * (vd. chia sales) thì giữ nguyên. Không có `was` (AI / MCP) → ghi mọi ô gửi lên.
 */
export async function updateRequest(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canSeeRequest(user, r) || !canEditRequest(user, r)) return { error: "Bạn không có quyền sửa request này" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = requestInput(parsed.data);
  const d = await db();
  // Kênh bán + đối tác đi cùng nhau; không gửi ô kênh (kết nối AI) thì giữ
  const sentChannel = form.has("channel");
  if (sentChannel) {
    const ch = readChannel(v, d.customers);
    if ("error" in ch) return { fieldErrors: { partnerId: ch.error } };
    Object.assign(v, { partnerId: undefined, ...ch });
  }
  type Key = keyof typeof v;
  const was = openedWith(form);
  const differs = (k: Key) => !was || (v[k] ?? null) !== (was[k] ?? null);
  const changed = (k: Key) => (k === "channel" || k === "partnerId" ? sentChannel && (differs("channel") || differs("partnerId")) : differs(k));

  let salesId = r.salesId;
  if (can(user, "request.assign") && changed("salesId") && v.salesId !== r.salesId) {
    if (r.bookingId) return { fieldErrors: { salesId: "Request đã có booking — đổi sales ở booking" } };
    if (was && (was.salesId ?? null) !== (r.salesId ?? null)) return { fieldErrors: { salesId: "Request vừa được chia lại — tải lại trang rồi chọn lại" } };
    if (v.salesId && v.salesId !== user.id) {
      const to = await getUser(v.salesId);
      if (!to || !isSalesTeam(to)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
    }
    salesId = v.salesId;
  }
  // Request chưa có code (tạo lúc chưa chia sales), hoặc chuyển sales mà code cũ chưa ai sửa tay → sinh code theo sales
  const own = changed("code") ? v.code : r.code;
  const typed = own === r.code && salesId !== r.salesId && (await isAutoCode(r)) ? undefined : own;
  const sales = !typed && salesId ? await getUser(salesId) : undefined;
  let code = typed ?? (sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName }) : undefined);
  const taken = code && !codeEq(code, r.code) ? codeTakenError(d, code, { requestId: id, bookingId: r.bookingId }) : undefined;
  if (taken && typed) return { fieldErrors: { code: taken } };
  // Code app tự sinh ngầm mà trùng: giữ code cũ, các ô khác vẫn lưu
  if (taken) code = r.code;
  const { tours } = v.tourProductId || r.tourProductId ? await toursData() : { tours: [] };
  if (v.tourProductId && !tours.some((t) => t.id === v.tourProductId)) return { fieldErrors: { tourProductId: "Không tìm thấy tour" } };

  const input: Record<string, unknown> = nullify({ ...v, code, salesId, receivedAt: v.receivedAt ?? r.receivedAt }, [...OPTIONAL_FIELDS]);
  const patch: Record<string, unknown> = {};
  const diff: Record<string, [unknown, unknown]> = {};
  for (const [k, val] of Object.entries(input)) {
    // Quốc tịch là thông tin của khách hàng → ghi vào hồ sơ khách. Form không có ô chọn tour / Ads ID → giữ nguyên
    if (k === "nationality" || ((k === "tourProductId" || k === "adId") && !form.has(k))) continue;
    if (k !== "code" && k !== "salesId" && !changed(k as Key)) continue;
    const old = (r as unknown as Record<string, unknown>)[k] ?? null;
    if ((val ?? null) === old) continue;
    patch[k] = val;
    const name = (x: unknown) => (k === "tourProductId" && x ? tours.find((t) => t.id === x)?.name ?? null : k === "partnerId" && x ? d.customers.find((c) => c.id === x)?.name ?? null : x);
    diff[k] = [name(old), name(val ?? null)];
  }
  // SĐT / email sửa ở request → cập nhật hồ sơ khách (ô trống không xoá; trùng khách khác thì bỏ + báo); tên chỉ điền khi hồ sơ trống
  const all = d.customers;
  const cus = r.customerId ? all.find((c) => c.id === r.customerId) : undefined;
  const { patch: cusPatch, conflicts } = cus
    ? tripProfilePatch(cus, { name: v.customerName, phone: changed("phone") ? v.phone : undefined, email: changed("email") ? v.email : undefined }, all)
    : { patch: {}, conflicts: [] };
  const nat = cus && form.has("nationality") && changed("nationality") && (v.nationality ?? null) !== (cus.nationality ?? null);
  if (nat) diff.nationality = [cus.nationality ?? null, v.nationality ?? null];
  const bk = r.bookingId ? await getBooking(r.bookingId) : undefined;
  await (await sql()).tx(async (q) => {
    await updateRow(q, "request", id, patch);
    if (cus && (Object.keys(cusPatch).length || nat)) await updateRow(q, "customer", cus.id, { ...cusPatch, ...(nat ? { nationality: v.nationality ?? null } : {}) });
    // SĐT / email là của cùng một khách: booking đã chốt theo request (ô xoá trắng thì không xoá ở booking)
    const contact = Object.fromEntries((["phone", "email"] as const).filter((k) => patch[k] && patch[k] !== bk?.[k]).map((k) => [k, patch[k]]));
    // Kênh bán của booking luôn theo request
    if (bk && ("channel" in patch || "partnerId" in patch)) await updateRow(q, "booking", bk.id, { channel: v.channel, partnerId: v.partnerId ?? null });
    if (bk && Object.keys(contact).length) {
      await updateRow(q, "booking", bk.id, contact);
      const text = `${user.name} sửa liên hệ khách: ${describeBookingChanges({ phone: bk.phone, email: bk.email }, { phone: bk.phone, email: bk.email, ...contact }).join(" · ")}`;
      await notifyOps(q, bk, user, text);
      await notifySales(q, bk, user, text);
    }
    if ("salesId" in patch) await notifyRequestAssigned(q, user, salesId, { id, customerName: v.customerName, code }, "", r.salesId);
  });
  if (Object.keys(diff).length) await audit(user.id, "request", id, "update", diff);
  touch(id);
  const clash = conflictNotice(user, d, conflicts);
  return { ok: true, ...clash, notice: [taken && codeKept(taken), clash.notice].filter(Boolean).join(" · ") || undefined };
}

/** Giá trị các ô lúc mở form (ô ẩn `was`) — đọc bằng đúng schema của form để so được. Ô cũ sai định dạng (dữ liệu import) = coi như trống */
function openedWith(form: FormData) {
  try {
    const raw = JSON.parse(String(form.get("was") ?? ""));
    const x = RequestSchema.safeParse(raw);
    if (x.success) return requestInput(x.data);
    const y = RequestSchema.safeParse({ ...raw, ...Object.fromEntries(x.error.issues.map((i) => [i.path[0], undefined])), customerName: String(raw.customerName ?? "").padEnd(2) });
    return y.success ? requestInput(y.data) : undefined;
  } catch {
    return undefined;
  }
}

/** Code tự sinh bị trùng nên không ghi */
const codeKept = (taken: string) => `${taken}, code tour của request này chưa đổi — sửa trong request`;

/** Chia sales nhanh ngay ở Tổng quan request (người có quyền chia) — code chưa có hoặc chưa ai sửa tay thì sinh theo sales mới */
export async function assignRequestSales(id: string, salesId: string | null): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canEditRequest(user, r) || !can(user, "request.assign")) return { error: "Bạn không có quyền chia sales" };
  if (r.bookingId) return { error: "Request đã có booking — đổi sales ở booking" };
  if ((salesId ?? null) === (r.salesId ?? null)) return { ok: true };
  const sales = salesId ? await getUser(salesId) : undefined;
  if (salesId && (!sales?.active || (sales.id !== user.id && !isSalesTeam(sales)))) return { error: "Người này không thuộc team Sales" };
  let code = sales && (!r.code || (await isAutoCode(r))) ? buildTourCode({ start: r.travelStart, tag: salesTag(sales), name: r.customerName }) : r.code;
  const taken = code && !codeEq(code, r.code) ? codeTakenError(await db(), code, { requestId: id }) : undefined;
  if (taken) code = r.code;
  await (await sql()).tx(async (q) => {
    await updateRow(q, "request", id, { salesId: salesId ?? null, code });
    await notifyRequestAssigned(q, user, salesId, { id, customerName: r.customerName, code }, "", r.salesId);
  });
  await audit(user.id, "request", id, "update", { salesId: [r.salesId ?? null, salesId], ...(code !== r.code ? { code: [r.code ?? null, code] } : {}) });
  touch(id);
  return { ok: true, notice: taken && codeKept(taken) };
}

const PAST_DATE = "Ngày hẹn phải từ hôm nay";
const lostFields = { lostCode: z.enum(LOST_CODES).optional().or(z.literal("").transform(() => undefined)), lostReason: opt };
const StatusSchema = z.object({ status: z.enum(REQUEST_STATUSES), nextFollowUpAt: optDate, ...lostFields });

/** Đổi trạng thái, đóng (kèm lý do), hoặc mở lại request đã đóng. Trả `batch` để hoàn tác */
export async function setRequestStatus(id: string, _: FormState, form: FormData): Promise<FormState & { batch?: string }> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  const parsed = StatusSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { status, ...v } = parsed.data;
  if (status === "WON" && !r.bookingId) return { error: "Dùng nút \"Tạo booking\" để chốt" };
  // Chỉ gửi chữ, không chọn nhóm (AI / MCP) → nhóm Khác
  if (status === "LOST" && !v.lostCode && v.lostReason) v.lostCode = "OTHER";
  const lost = status === "LOST" ? lostError(v.lostCode, v.lostReason) : undefined;
  if (lost) return { fieldErrors: lost };
  const batch = newBatch();
  const log = { userId: user.id, batch, detail: await impersonatorTag() };
  const err = await (await sql()).tx(async (q) => {
    const cur = await lockRequest(q, id);
    if (!cur) return "Không tìm thấy request";
    // Đã có booking: trạng thái đi theo booking (giao diện cũng ẩn nút) — đổi ở đây thì booking đang chạy mà request lại Không chốt / đang mở
    // Booking giữ chỗ: request vẫn đang theo, chỉ Chốt / Huỷ là ở booking. Đã huỷ lúc đang giữ thì theo tiếp hoặc đóng như thường
    const kept = cur.state.status === "WON";
    if (cur.booking && kept && status !== "WON") return "Request đã chốt booking — không đổi trạng thái ở request";
    if (cur.booking === "HOLD" && (status === "WON" || status === "LOST")) return "Booking đang giữ chỗ — bấm Chốt hoặc Huỷ ở booking";
    if (cur.booking === "CANCELLED" && !kept && status === "WON") return "Booking đã huỷ — khôi phục ở booking";
    // Để nguyên ngày đang quá hạn thì được, chọn ngày mới phải từ hôm nay
    if (v.nextFollowUpAt && v.nextFollowUpAt < todayISO() && v.nextFollowUpAt !== cur.state.nextFollowUpAt) return PAST_DATE;
    // Cùng trạng thái = chỉ dời hẹn (nhật ký không ghi "Mới → Mới")
    const action = status === cur.state.status && status !== "LOST" ? "reschedule" : "status";
    await saveState(q, id, cur.state, stateAfter(cur.state, status, v, todayISO()), action, log);
  });
  if (err === PAST_DATE) return { fieldErrors: { nextFollowUpAt: err } };
  if (err) return { error: err };
  touch(id);
  return { ok: true, batch };
}

const followUpFields = {
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  /** Trống = đã liên hệ, khách chưa phản hồi */
  feedback: z.string().trim().max(5000, "Tối đa 5000 ký tự").default(""),
  channel: z.enum(FOLLOW_UP_CHANNELS).optional().or(z.literal("").transform(() => undefined)),
  noReply: z.string().optional().transform((v) => v === "1" || v === "on"),
};
const FollowUpSchema = z.object({
  ...followUpFields,
  nextFollowUpAt: optDate,
  /** CONTINUE: hẹn lần sau · WON: khách đồng ý → sang chốt booking · LOST: không chốt (feedback = ghi chú của lý do) */
  outcome: z.enum(["CONTINUE", "WON", "LOST"]).default("CONTINUE"),
  lostCode: lostFields.lostCode,
});

export async function addFollowUp(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = await getRequest(requestId);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  const parsed = FollowUpSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { outcome, lostCode, ...v } = parsed.data;
  const lost = outcome === "LOST" ? lostError(lostCode, v.feedback) : undefined;
  if (lost) return { fieldErrors: { ...lost, ...(lost.lostReason ? { feedback: lost.lostReason } : {}) } };
  const today = todayISO();
  if (v.nextFollowUpAt && v.nextFollowUpAt < today && outcome === "CONTINUE") return { fieldErrors: { nextFollowUpAt: PAST_DATE } };
  if (outcome === "LOST" && r.bookingId && isHolding((await getBooking(r.bookingId))!)) return { error: "Booking đang giữ chỗ — huỷ booking trước rồi đóng request" };
  const batch = newBatch(), tag = await impersonatorTag();
  const done = await (await sql()).tx(async (q) => {
    const fu = await writeFollowUp(q, user, r.id, { ...v, nextFollowUpAt: outcome === "WON" ? today : v.nextFollowUpAt }, today, { batch, detail: tag });
    if (fu && outcome === "LOST")
      await saveState(q, r.id, fu.state, stateAfter(fu.state, "LOST", { lostCode, lostReason: v.feedback || undefined }, today), "status", { userId: user.id, detail: tag }, { via: "follow_up" });
    return !!fu;
  });
  if (!done) return { error: "Request đã đóng" };
  touch(requestId);
  return { ok: true };
}

const FollowUpEditSchema = z.object(followUpFields);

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

/** Xoá lần follow-up ghi nhầm (người ghi, trong 24 giờ): lịch hẹn + trạng thái về như trước lần đó, bản cũ giữ trong audit_log */
export async function deleteFollowUp(id: string): Promise<FormState> {
  const o = await ownFollowUp(id);
  if ("error" in o) return { error: o.error };
  await (await sql()).tx((q) => deleteFollowUpEntry(q, o.user, o.f));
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
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày về"),
    closedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày chốt"),
    adults: z.coerce.number().int().min(1, "Ít nhất 1 người lớn"),
    children: z.coerce.number().int().min(0),
    /** Không gửi (kết nối AI) = theo báo giá */
    infants: z.preprocess((x) => (x === "" || x == null ? undefined : x), z.coerce.number().int().min(0).optional()),
    landTourVN: z.preprocess(stripThousands, z.coerce.number().min(0)),
    landTourIntl: z.preprocess(stripThousands, z.coerce.number().min(0)),
    airfare: z.preprocess(stripThousands, z.coerce.number().min(0)),
    /** Tiền tệ giá bán (db/0150) — không gửi = VND (MCP / form cũ); giao diện mặc định USD */
    currency: z.enum(BOOKING_CURRENCIES).optional(),
    fxRate: z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập tỷ giá" }).positive("Tỷ giá phải lớn hơn 0").optional()),
    supportSalesId: opt,
    partnerSell: partnerSellField,
    /** Request chưa chia sales → sales phụ trách chọn lúc chốt */
    salesId: opt,
    nationality: nationalityField,
    /** Chốt từ báo giá (D4): giá lấy từ báo giá, tự sinh dòng Phiếu điều tour */
    quoteId: opt,
    /** Giữ chỗ tới ngày: chưa phải booking chốt (db/0187); trống = chốt luôn */
    holdUntil: optDate,
  })
  .superRefine((v, ctx) => {
    const hold = v.holdUntil && holdError(v.holdUntil, todayISO(), v.startDate);
    if (hold) ctx.addIssue({ code: "custom", path: ["holdUntil"], message: hold });
    for (const [path, message] of Object.entries(tripDatesError(v, todayISO()) ?? {})) ctx.addIssue({ code: "custom", path: [path], message });
  })
  // Ô giá trống đọc thành 0: không chặn thì booking ra đời "không còn phải thu", invoice tổng 0
  .refine((v) => v.landTourVN + v.landTourIntl + v.airfare + (v.partnerSell ?? 0) > 0, { message: "Nhập giá bán", path: ["landTourVN"] });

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
  // Giữ chỗ chưa có ngày chốt: tạm ghi ngày bắt đầu giữ, chốt xong ghi lại (closeHold)
  if (v.holdUntil) v.closedAt = todayISO();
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
  const taken = bookingCodeError(await db(), v.code, { requestId: r.id });
  if (taken) return { fieldErrors: { code: taken } };
  const d0 = await withQuotes(await dbWithCatalog(), [v.quoteId]);
  const settings = channelSettings(d0.settings, r.channel), d = { ...d0, settings };
  // Báo giá trong app tắt → chốt booking nhập tay như cũ, bỏ qua quoteId
  if (v.quoteId && !quotesEnabled(d.settings)) v.quoteId = undefined;
  const quote = v.quoteId ? d.quotes.find((x) => x.id === v.quoteId && x.requestId === r.id) : undefined;
  if (v.quoteId && !quote) return { error: "Không tìm thấy báo giá của request này" };
  // Bản đã gửi khách tự thành khách chốt lúc tạo booking (không phải bấm Khách chốt trước)
  if (quote && quote.status !== "SENT" && quote.status !== "ACCEPTED") return { error: `RV${quote.revision} ${quote.status === "DRAFT" ? "còn là bản nháp — gửi khách trước khi tạo booking" : "đã đánh dấu không dùng"}` };
  const currency = v.currency ?? "VND";
  const fxRate = currency === "USD" ? v.fxRate ?? settings.usdRate : 1;
  const { quoteId: _qid, ...rest } = v;
  const bookingData = { ...rest, infants: v.infants ?? quote?.infants ?? 0, childFrom: quote?.childFrom, adultFrom: quote?.adultFrom, currency, fxRate };
  // Số khách / ngày đến lúc chốt khác báo giá → dịch vụ, giá vốn, số khách miễn phí tính lại theo chuyến thật
  const trip = quote && quoteForTrip(d, quote, { adults: v.adults, children: v.children, infants: bookingData.infants, startDate: v.startDate }, bookingData);
  const cities = await citiesData();
  const s = await sql();
  let codeTaken = false;
  const bookingId = await s.tx(async (q) => {
    if (await requestTaken(q, r.id)) return null;
    const id = await insertRow(q, "booking", {
      ...bookingData,
      requestId: r.id,
      channel: r.channel,
      partnerId: r.partnerId,
      salesId,
      supportSalesId: v.supportSalesId && v.supportSalesId !== salesId ? v.supportSalesId : undefined,
      phone: r.phone,
      // Lời nhắn khách gửi kèm lúc xác nhận (ăn chay, loại giường…) → Lưu ý khác: điều hành, phiếu guide đều thấy
      otherNotes: quote?.customerConfirmNote ? `Khách nhắn: ${quote.customerConfirmNote}` : undefined,
      email: r.email,
      cutOffDate: defaultCutOff(v.startDate, todayISO(), settings.serviceCutoffDays),
      status: "ACTIVE",
      opsStatus: "NOT_SENT",
    });
    await updateRow(q, "request", r.id, { bookingId: id, ...(r.code ? {} : { code: v.code }), ...(v.holdUntil ? {} : { status: "WON", lostCode: null, lostReason: null, lostAt: null, nextFollowUpAt: null }), ...(r.salesId ? {} : { salesId }) });
    if (v.holdUntil) await holdRequest(q, r.id, v.holdUntil, user.id);
    await notifyBookingSales(q, { id, requestId: r.id, code: v.code, holdUntil: v.holdUntil }, user, salesId, v.supportSalesId && v.supportSalesId !== salesId ? v.supportSalesId : undefined);
    await q("UPDATE app.document_link SET booking_id = $1 WHERE request_id = $2", [id, r.id]);
    // Hồ sơ khách chưa có quốc tịch → lấy theo booking
    const cus = r.customerId ? d.customers.find((c) => c.id === r.customerId) : undefined;
    if (cus) await updateRow(q, "customer", cus.id, customerPatch(cus, { nationality: v.nationality }, "fill"));
    // Invoice nháp INV1 từ giá booking: lịch thu (cọc + còn lại) để nhắc trên Hôm nay; sales sửa / gửi ở tab Thanh toán
    // Đại lý ăn chia trả theo số quyết toán, giá còn đổi theo chi phí → không lập sẵn invoice
    if (!v.partnerSell) await insertDefaultInvoice(q, { ...bookingData, id }, invoiceDefaults(settings, trip?.quote), { existingNos: d.customerInvoices.map((x) => x.invoiceNo), userId: user.id, depositDue: v.holdUntil });
    if (quote && trip) {
      // Báo giá được chốt (lịch sử chào giá của request); các bản đã gửi / từng chốt khác coi như không dùng
      await updateRow(q, "quote", quote.id, { status: "ACCEPTED" });
      await q("UPDATE app.quote SET status = 'DECLINED' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status IN ('SENT', 'ACCEPTED')", [r.id, quote.id]);
      // Chép thành chương trình của booking (bản chính); từ đây sửa chương trình ở booking, request giữ nguyên lịch sử
      const copy = await copyQuoteTo(q, d, { ...trip.quote, status: "ACCEPTED" }, { bookingId: id }, trip.lines);
      await updateRow(q, "booking", id, { acceptedQuoteId: copy.id });
      // Bản giá tay không có dịch vụ danh mục → không sinh dòng Phiếu điều tour
      if (quote.pricingMode !== "MANUAL") {
        const services = opsServicesForQuote(d, trip.quote, copy.lines, v.startDate, v.adults + v.children, cities);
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
  await audit(user.id, "booking", bookingId, "create", { code: v.code, fromRequest: r.id, fromQuote: quote?.revision, holdUntil: v.holdUntil, manual: quote?.pricingMode === "MANUAL" || undefined });
  touch(requestId);
  redirect(`/bookings/${bookingId}?created=1`);
}

/** Tra khách trùng SĐT / email với thông tin đang nhập: là ai, chuyến nào còn chạy, ai đang theo (không kèm tiền / liên hệ) */
export async function lookupCustomer(phone: string, email: string): Promise<CustomerMatch | null> {
  const user = await requireUser();
  if (!can(user, "request.create")) return null;
  return matchCustomer(user, await db(), { phone, email }, todayISO()) ?? null;
}

/** Nối request với booking (cả 2 đang chưa nối): request → WON (booking giữ chỗ: vẫn đang theo), tài liệu của request chuyển sang booking */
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
    // Một bên đã ghi kênh thì hai bên theo bên đó
    const ch = b.channel && b.channel !== "B2C" ? b : r, channel = { channel: ch.channel ?? "B2C", partnerId: ch.partnerId ?? null };
    await updateRow(q, "booking", b.id, { requestId: r.id, ...channel });
    // Request chưa chia sales → tính cho sales chính của booking (tỷ lệ chốt theo sales)
    const hold = isHolding(b) ? b.holdUntil : undefined;
    await updateRow(q, "request", r.id, { bookingId: b.id, ...channel, ...(hold ? {} : { status: "WON", lostCode: null, lostReason: null, lostAt: null, nextFollowUpAt: null }), ...(r.salesId ? {} : { salesId: b.salesId }) });
    if (hold) await holdRequest(q, r.id, hold, user.id);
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
  ...channelFields,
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
  if (v.holdUntil) v.closedAt = todayISO();
  const badDate = closedAtError(v.closedAt, todayISO(), can(user, "booking.edit_any"));
  if (badDate) return { fieldErrors: { closedAt: badDate } };
  const d = await db();
  const taken = bookingCodeError(d, v.code);
  if (taken) return { fieldErrors: { code: taken } };
  const salesId = can(user, "request.assign") && v.salesId ? v.salesId : user.id;
  const sales = await getUser(salesId);
  if (!sales?.active) return { fieldErrors: { salesId: "Chọn sales" } };
  if (sales.id !== user.id && !isSalesTeam(sales)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  const ch = readChannel(v, d.customers);
  if ("error" in ch) return { fieldErrors: { partnerId: ch.error } };
  const choice = customerChoice(form);
  if (choice.customerId && !canSeeCustomer(user, choice.customerId, d)) return { error: "Không tìm thấy khách hàng đã chọn" };
  const s = await sql();
  let newCustomerId: string | undefined;
  let match = false;
  const made = await s.tx(async (q) => {
    const cus = await resolveCustomer(q, d.customers, { name: v.customerName, phone: v.phone, email: v.email, nationality: v.nationality }, choice);
    if (cus.created) newCustomerId = cus.id;
    match = cus.matched;
    // Chưa ghi code: hai người tạo cùng lúc không chặn nhau vì request ẩn; chốt xong request nhận code của booking
    const id = await insertRow(q, "request", {
      customerName: v.customerName, phone: v.phone, email: v.email, source: v.source, ...ch,
      customerId: cus.id, salesId: sales.id, receivedAt: v.closedAt, travelStart: v.startDate,
      pax: v.adults + v.children, status: "CONTACTED", legacySource: "2026",
    });
    await notifySharedCustomer(q, user, sales.id, { id, customerName: v.customerName }, openTripSales(d, cus.id, todayISO()));
    return { id };
  }).catch(duplicateCustomerError);
  if (!("id" in made)) return made;
  const requestId = made.id;
  await audit(user.id, "request", requestId, "create", { code: v.code, direct: true, returningCustomer: match, pickedCustomer: !!choice.customerId });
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
  const ids = visibleCustomerIds(user, d);
  const pool = ids ? d.customers.filter((c) => ids.has(c.id)) : d.customers;
  return searchCustomers(pool, query).map((c) => customerOption(c, d));
}

/**
 * Đổi khách hàng của request: request (và booking nếu có) lấy tên / SĐT / email theo hồ sơ khách mới. Hồ sơ mới thiếu ô nào
 * thì giữ của chuyến và điền luôn vào hồ sơ (không để mất SĐT đang dùng để liên hệ), trừ khi SĐT / email đó là của hồ sơ khác.
 * `deleteOld` → xoá hồ sơ khách cũ khi không còn chuyến nào.
 */
export async function changeRequestCustomer(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const d = await db();
  const r = d.requests.find((x) => x.id === requestId);
  // Đã chốt: đổi khách ghi đè cả tên / liên hệ của booking → theo người phụ trách booking (có thể đã bàn giao, khác sales của request)
  const b = r?.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (b && !canEditBookingSales(user, b)) return { error: "Request đã chốt booking — người phụ trách booking đổi khách" };
  if (!r || (!b && !(canSeeRequest(user, r) && canEditRequest(user, r)))) return { error: "Bạn không có quyền sửa request này" };
  const toId = String(form.get("customerId") ?? "").trim();
  const to = d.customers.find((c) => c.id === toId);
  if (!to || !canSeeCustomer(user, to.id, d)) return { fieldErrors: { customerId: "Chọn khách hàng" } };
  if (to.id === r.customerId) return { fieldErrors: { customerId: "Request đang gắn khách này" } };
  const old = r.customerId ? d.customers.find((c) => c.id === r.customerId) : undefined;
  const phone = b?.phone ?? r.phone, email = b?.email ?? r.email;
  const contact = { customerName: to.name, phone: to.phone ?? phone, email: to.email ?? email };
  let deleted = false;
  const { conflicts } = await (await sql()).tx(async (q) => {
    if (old) await q("SELECT 1 FROM app.customer WHERE id = $1 FOR UPDATE", [old.id]);
    await updateRow(q, "request", r.id, { customerId: to.id, ...contact });
    if (b) await updateRow(q, "booking", b.id, { ...contact, nationality: to.nationality ?? b.nationality });
    if (old && form.get("deleteOld") === "1")
      deleted = (await q("DELETE FROM app.customer c WHERE c.id = $1 AND NOT c.agency AND NOT EXISTS (SELECT 1 FROM app.request x WHERE x.customer_id = c.id) RETURNING c.id", [old.id])).length > 0;
    // SĐT của chính hồ sơ cũ vừa xoá thì hồ sơ mới nhận được
    const fill = withoutContactConflicts(customerPatch(to, { phone, email, nationality: b?.nationality ?? old?.nationality }, "fill"), to.id, d.customers.filter((c) => !deleted || c.id !== old!.id));
    await updateRow(q, "customer", to.id, fill.patch);
    if (b && to.name !== b.customerName) await notifyOps(q, b, user, `${user.name} đổi khách của booking: ${b.customerName} → ${to.name}`);
    // SĐT / email của chính hồ sơ cũ (đổi vì gắn nhầm người) không phải trùng khách
    return { conflicts: fill.conflicts.filter((c) => c.ownerId !== old?.id) };
  });
  await audit(user.id, "request", r.id, "change_customer", {
    from: old ? { id: old.id, name: old.name } : undefined,
    to: { id: to.id, name: to.name },
    contact: { customerName: r.customerName, phone: r.phone, email: r.email },
    // Hồ sơ cũ bị xoá: lưu lại để khôi phục được
    deleted: deleted ? { name: old!.name, phone: old!.phone, email: old!.email, nationality: old!.nationality, note: old!.note } : undefined,
  });
  touch();
  return { ok: true, ...conflictNotice(user, d, conflicts) };
}
