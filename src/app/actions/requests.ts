"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, getRequest, getUser, newId } from "@/lib/data/repo";
import { buildTourCode, salesTag } from "@/lib/domain/code";
import { addDays, todayISO } from "@/lib/domain/dates";
import { DOCUMENT_KINDS, REQUEST_STATUSES, type Booking, type Lead } from "@/lib/domain/types";
import { can, canEditRequest, canSeeRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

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
  nationality: opt,
  refPackage: opt,
  travelDateText: opt,
  travelStart: optDate,
  pax: optInt,
  days: optInt,
  source: opt,
  customerNotes: opt,
  leadNotes: opt,
  receivedAt: optDate,
});

function fieldErrors(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

export async function createRequest(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!can(user, "request.create")) return { error: "Bạn không có quyền tạo request" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  // Sales chỉ tạo cho chính mình; Marketing/Quản lý được chia sales
  const salesId = can(user, "request.assign") ? v.salesId : user.id;
  const sales = getUser(salesId);
  const lead: Lead = {
    id: newId("req"),
    ...v,
    salesId,
    receivedAt: v.receivedAt ?? todayISO(),
    status: "NEW",
    legacySource: "2026",
  };
  lead.code = v.code ?? (sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: v.customerName, days: v.days, pax: v.pax }) : undefined);
  db().requests.unshift(lead);
  revalidatePath("/requests");
  redirect(`/requests/${lead.id}`);
}

export async function updateRequest(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = getRequest(id);
  if (!r || !canSeeRequest(user, r) || !canEditRequest(user, r)) return { error: "Bạn không có quyền sửa request này" };
  const parsed = RequestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  Object.assign(r, v, { salesId: can(user, "request.assign") ? v.salesId : r.salesId, receivedAt: v.receivedAt ?? r.receivedAt });
  revalidatePath(`/requests/${id}`);
  revalidatePath("/requests");
  return { ok: true };
}

const StatusSchema = z.object({
  status: z.enum(REQUEST_STATUSES),
  lostReason: opt,
  nextFollowUpAt: optDate,
});

export async function setRequestStatus(id: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = getRequest(id);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  const parsed = StatusSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { status, lostReason, nextFollowUpAt } = parsed.data;
  if (status === "WON" && !r.bookingId) return { error: "Dùng nút \"Chuyển thành booking\" để chốt" };
  if (status === "LOST" && !lostReason) return { fieldErrors: { lostReason: "Nhập lý do không chốt" } };
  r.status = status;
  r.lostReason = status === "LOST" ? lostReason : undefined;
  if (status === "QUOTED" && !r.quoteSentAt) r.quoteSentAt = todayISO();
  r.nextFollowUpAt = ["WON", "LOST"].includes(status) ? undefined : nextFollowUpAt ?? r.nextFollowUpAt;
  revalidatePath(`/requests/${id}`);
  revalidatePath("/requests");
  return { ok: true };
}

const FollowUpSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
  feedback: z.string().trim().min(2, "Ghi feedback của khách"),
  nextFollowUpAt: optDate,
});

export async function addFollowUp(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = getRequest(requestId);
  if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  const parsed = FollowUpSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  db().followUps.push({ id: newId("fu"), requestId, date: v.date, feedback: v.feedback, byId: user.id });
  if (["NEW", "CONTACTED", "QUOTED"].includes(r.status)) r.status = "FOLLOW_UP";
  r.nextFollowUpAt = v.nextFollowUpAt ?? addDays(v.date, 3);
  revalidatePath(`/requests/${requestId}`);
  revalidatePath("/follow-ups");
  revalidatePath("/requests");
  return { ok: true };
}

const DocSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  label: opt,
  url: z.string().trim().url("Link không hợp lệ"),
});

export async function addDocument(target: { requestId?: string; bookingId?: string }, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (target.requestId) {
    const r = getRequest(target.requestId);
    if (!r || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  }
  const parsed = DocSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  db().documents.push({ id: newId("doc"), ...target, ...parsed.data, createdAt: todayISO() });
  if (target.requestId) revalidatePath(`/requests/${target.requestId}`);
  if (target.bookingId) revalidatePath(`/bookings/${target.bookingId}`);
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
    landTourVN: z.coerce.number().min(0),
    landTourIntl: z.coerce.number().min(0),
    airfare: z.coerce.number().min(0),
    supportSalesId: opt,
    nationality: opt,
  })
  .refine((v) => v.endDate >= v.startDate, { message: "Ngày đi phải sau ngày đến", path: ["endDate"] });

export async function convertToBooking(requestId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const r = getRequest(requestId);
  if (!r || !canEditRequest(user, r) || user.role === "MARKETING") return { error: "Bạn không có quyền chốt request này" };
  if (r.bookingId) return { error: "Request đã có booking" };
  if (!r.salesId) return { error: "Request chưa được chia cho sales" };
  const parsed = ConvertSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  if (db().bookings.some((b) => b.code === v.code && b.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng cho booking khác" } };
  const b: Booking = {
    id: newId("bkg"),
    requestId: r.id,
    salesId: r.salesId,
    phone: r.phone,
    email: r.email,
    status: "PENDING",
    opsStatus: "NOT_SENT",
    ...v,
    supportSalesId: v.supportSalesId && v.supportSalesId !== r.salesId ? v.supportSalesId : undefined,
  };
  db().bookings.unshift(b);
  r.bookingId = b.id;
  r.status = "WON";
  r.nextFollowUpAt = undefined;
  // chuyển link tài liệu sang booking
  db().documents.filter((d) => d.requestId === r.id).forEach((d) => (d.bookingId = b.id));
  revalidatePath("/requests");
  revalidatePath("/bookings");
  redirect(`/bookings/${b.id}`);
}
