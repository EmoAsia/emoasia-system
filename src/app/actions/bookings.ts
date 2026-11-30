"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bookingView, db, getBooking, getUser, newId } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { canCompleteOps } from "@/lib/domain/finance";
import {
  BOOKING_STATUSES, PAYMENT_KINDS, SERVICE_CATEGORIES, SERVICE_STATUSES, type Booking,
} from "@/lib/domain/types";
import {
  canChangeCode, canEditBookingSales, canEditOps, canEditTravellers, canRecordPayment, canSeeBooking,
} from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const optDate = z.string().trim().optional().transform((v) => (v ? v : undefined)).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ");
const money = z.coerce.number({ invalid_type_error: "Nhập số" }).min(0, "Không âm");

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function touch(b: Booking) {
  revalidatePath(`/bookings/${b.id}`);
  revalidatePath(`/bookings/${b.id}/ops`);
  revalidatePath("/bookings");
  revalidatePath("/operations");
  revalidatePath("/");
}

async function load(id: string) {
  const user = await requireUser();
  const b = getBooking(id);
  if (!b || !canSeeBooking(user, b)) return { user, b: undefined };
  return { user, b };
}

// ---------------- Booking (phần bán) ----------------

const BookingSchema = z
  .object({
    code: z.string().trim().min(5, "Nhập code"),
    customerName: z.string().trim().min(2, "Nhập tên khách"),
    phone: opt,
    email: opt,
    nationality: opt,
    startDate: date,
    endDate: date,
    closedAt: date,
    adults: z.coerce.number().int().min(1),
    children: z.coerce.number().int().min(0),
    landTourVN: money,
    landTourIntl: money,
    airfare: money,
    supportSalesId: opt,
    note: opt,
  })
  .refine((v) => v.endDate >= v.startDate, { message: "Ngày đi phải sau ngày đến", path: ["endDate"] });

export async function updateBooking(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền sửa booking này (đã gửi điều hành thì chỉ Quản lý sửa được)" };
  const parsed = BookingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  if (v.code !== b.code) {
    if (!canChangeCode(user, b)) return { fieldErrors: { code: "Code đã khoá sau khi gửi điều hành" } };
    if (db().bookings.some((x) => x.id !== b.id && x.code === v.code && x.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng" } };
  }
  Object.assign(b, v, { supportSalesId: v.supportSalesId && v.supportSalesId !== b.salesId ? v.supportSalesId : undefined });
  touch(b);
  return { ok: true };
}

export async function setBookingStatus(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !(canEditBookingSales(user, b) || canRecordPayment(user, b))) return { error: "Bạn không có quyền" };
  const s = z.enum(BOOKING_STATUSES).safeParse(form.get("status"));
  if (!s.success) return { error: "Trạng thái không hợp lệ" };
  b.status = s.data;
  touch(b);
  return { ok: true };
}

/** Sales gửi điều hành → khoá code & giá (D11, mục 5.1) */
export async function sendToOps(id: string): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền" };
  if (b.status === "CANCELLED") return { error: "Booking đã huỷ" };
  b.opsStatus = "IN_PROGRESS";
  b.sentToOpsAt = todayISO();
  db().opsLogs.push({ id: newId("log"), bookingId: b.id, date: todayISO(), content: `Sales gửi điều hành (${user.name})`, byId: user.id });
  touch(b);
  return { ok: true };
}

const PaymentSchema = z.object({
  date,
  currency: z.enum(["VND", "USD"]),
  originalAmount: z.coerce.number().positive("Nhập số tiền"),
  fxRate: z.coerce.number().optional(),
  method: opt,
  kind: z.enum(PAYMENT_KINDS),
  note: opt,
});

/** D10: nhập số tiền khách thực trả */
export async function addPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền ghi thanh toán" };
  const parsed = PaymentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const fx = v.currency === "USD" ? v.fxRate || db().settings.usdRate : 1;
  db().payments.push({
    id: newId("pay"),
    bookingId: b.id,
    date: v.date,
    amount: Math.round(v.originalAmount * fx),
    currency: v.currency,
    originalAmount: v.currency === "USD" ? v.originalAmount : undefined,
    fxRate: v.currency === "USD" ? fx : undefined,
    method: v.method,
    kind: v.kind,
    note: v.note,
  });
  if (b.status === "PENDING" && v.kind === "DEPOSIT") b.status = "RECEIVED";
  touch(b);
  return { ok: true };
}

export async function deletePayment(bookingId: string, paymentId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return;
  const d = db();
  d.payments = d.payments.filter((p) => !(p.id === paymentId && p.bookingId === b.id));
  touch(b);
}

// ---------------- Phiếu điều tour ----------------

const ServiceSchema = z.object({
  category: z.enum(SERVICE_CATEGORIES),
  description: z.string().trim().min(1, "Nhập nội dung"),
  supplierName: opt,
  region: opt,
  date: optDate,
  checkOut: optDate,
  detail: opt,
  status: z.enum(SERVICE_STATUSES),
  bookingRef: opt,
  contactInfo: opt,
  unitPrice: money,
  quantity: z.coerce.number().min(0),
  vat: opt,
  note: opt,
});

function opsGuard(user: Awaited<ReturnType<typeof requireUser>>, b?: Booking): string | null {
  if (!b) return "Không tìm thấy booking";
  if (!canEditOps(user)) return "Chỉ điều hành được sửa phiếu điều tour";
  if (b.opsStatus === "NOT_SENT") return "Sales chưa gửi booking cho điều hành";
  if (b.opsStatus === "COMPLETED") return "Booking đã Điều xong — bấm \"Mở lại\" để sửa";
  return null;
}

export async function saveService(bookingId: string, serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const parsed = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const d = db();
  if (serviceId) {
    const s = d.services.find((x) => x.id === serviceId && x.bookingId === bookingId);
    if (!s) return { error: "Không tìm thấy dịch vụ" };
    Object.assign(s, parsed.data);
  } else {
    d.services.push({ id: newId("svc"), bookingId, ...parsed.data });
  }
  touch(b!);
  return { ok: true };
}

export async function deleteService(bookingId: string, serviceId: string) {
  const { user, b } = await load(bookingId);
  if (opsGuard(user, b)) return;
  const d = db();
  d.services = d.services.filter((s) => !(s.id === serviceId && s.bookingId === bookingId));
  d.supplierPayments = d.supplierPayments.filter((p) => p.opsServiceId !== serviceId);
  touch(b!);
}

export async function paySupplier(bookingId: string, serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const parsed = z.object({ date, amount: z.coerce.number().positive("Nhập số tiền"), note: opt }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  db().supplierPayments.push({ id: newId("sp"), opsServiceId: serviceId, ...parsed.data });
  touch(b);
  return { ok: true };
}

const TravellerSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên"),
  sex: opt,
  dob: opt,
  passportNo: opt,
  nationality: opt,
  passportExpiry: opt,
  note: opt,
});

export async function addTraveller(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  db().travellers.push({ id: newId("tr"), bookingId, ...parsed.data, name: parsed.data.name.toUpperCase() });
  touch(b);
  return { ok: true };
}

export async function deleteTraveller(bookingId: string, travellerId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return;
  const d = db();
  d.travellers = d.travellers.filter((t) => !(t.id === travellerId && t.bookingId === bookingId));
  touch(b);
}

const OpsInfoSchema = z.object({
  bkkStatus: opt,
  cutOffDate: optDate,
  flightsInfo: opt,
  visaInfo: opt,
  dietary: opt,
  otherNotes: opt,
  vatNote: opt,
});

export async function updateOpsInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const parsed = OpsInfoSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  Object.assign(b, parsed.data);
  touch(b);
  return { ok: true };
}

export async function addOpsLog(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const content = String(form.get("content") ?? "").trim();
  if (!content) return { fieldErrors: { content: "Nhập nội dung" } };
  db().opsLogs.push({ id: newId("log"), bookingId, date: todayISO(), content, byId: user.id });
  touch(b);
  return { ok: true };
}

/** Điều hành xác nhận "Điều xong" (D11). Chốt snapshot hoa hồng nếu tour đã kết thúc. */
export async function completeOps(bookingId: string): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const services = db().services.filter((s) => s.bookingId === b.id);
  const check = canCompleteOps(services);
  if (!check.ok) return { error: check.reason };
  b.opsStatus = "COMPLETED";
  b.opsCompletedAt = todayISO();
  b.opsCompletedById = user.id;
  const v = bookingView(b);
  if (v.finance.ended) {
    b.commissionSnapshot = {
      finalizedAt: todayISO(),
      profit: v.commission.profit,
      mainRate: v.commission.main.rate,
      mainAmount: v.commission.main.amount,
      supportRate: v.commission.support?.rate ?? 0,
      supportAmount: v.commission.support?.amount ?? 0,
    };
  }
  db().opsLogs.push({ id: newId("log"), bookingId: b.id, date: todayISO(), content: `Xác nhận Điều xong (${user.name})`, byId: user.id });
  touch(b);
  return { ok: true };
}

/** Mở lại để sửa chi phí → hoa hồng quay về Tạm tính, ghi log, báo quản lý */
export async function reopenOps(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !(canEditOps(user))) return { error: "Bạn không có quyền" };
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { fieldErrors: { reason: "Nhập lý do mở lại" } };
  const hadSnapshot = !!b.commissionSnapshot;
  b.opsStatus = "IN_PROGRESS";
  b.opsCompletedAt = undefined;
  b.opsCompletedById = undefined;
  b.commissionSnapshot = undefined;
  db().opsLogs.push({
    id: newId("log"),
    bookingId: b.id,
    date: todayISO(),
    content: `Mở lại phiếu điều tour: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính, đã báo Quản lý" : ""} (${getUser(user.id)?.name})`,
    byId: user.id,
  });
  touch(b);
  return { ok: true };
}
