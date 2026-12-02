"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { IMPORT_COST_DESCRIPTION } from "@/lib/domain/suppliers";
import { describeBookingChanges } from "@/lib/domain/resources";
import { audit, computeView, db, getBooking } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { financeLockError, periodLockError } from "@/lib/data/finance-guard";
import { settlementEnabled } from "@/lib/features";
import { sql } from "@/lib/data/sql";
import { addDays, todayISO } from "@/lib/domain/dates";
import { suggestSchedule } from "@/lib/domain/schedule";
import { canCompleteOps } from "@/lib/domain/finance";
import {
  BOOKING_STATUSES, PAYMENT_KINDS, SERVICE_CATEGORIES, SERVICE_STATUSES, type Booking, type User, VAT_OPTIONS,
} from "@/lib/domain/types";
import {
  canChangeCode, canEditBookingSales, canEditOps, canEditTravellers, canManageFinance, canRecordPayment, canSeeBooking, isOpsTeam,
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

function touch(_id: string) {
  revalidatePath("/", "layout");
}

async function load(id: string): Promise<{ user: User; b?: Booking }> {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) return { user };
  return { user, b };
}

async function q() {
  return (await sql()).query;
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
  const lock = financeLockError(await db(), b);
  if (lock) return { error: lock };
  const parsed = BookingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  if (v.code !== b.code) {
    if (!canChangeCode(user, b)) return { fieldErrors: { code: "Code đã khoá sau khi gửi điều hành" } };
    if ((await db()).bookings.some((x) => x.id !== b.id && x.code === v.code && x.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng" } };
  }
  const patch = nullify({ ...v, supportSalesId: v.supportSalesId && v.supportSalesId !== b.salesId ? v.supportSalesId : undefined }, ["phone", "email", "nationality", "supportSalesId", "note"]);
  await updateRow(await q(), "booking", b.id, patch);
  const changed = Object.fromEntries(
    Object.entries(v).filter(([k, val]) => (b as unknown as Record<string, unknown>)[k] !== val).map(([k, val]) => [k, [(b as unknown as Record<string, unknown>)[k] ?? null, val ?? null]]),
  );
  await audit(user.id, "booking", b.id, "update", changed);
  // Đã gửi điều hành: báo người phụ trách (hoặc mọi điều hành nếu chưa phân công) phần thay đổi ảnh hưởng điều tour
  if (b.opsStatus !== "NOT_SENT") {
    const diff = describeBookingChanges(b as unknown as Record<string, unknown>, v as unknown as Record<string, unknown>);
    if (diff.length) {
      const text = `${user.name} sửa booking: ${diff.join(" · ")}`;
      const to = b.opsOwnerId ? [b.opsOwnerId] : (await db()).users.filter(isOpsTeam).map((u) => u.id);
      const query = await q();
      await insertRow(query, "ops_log", { bookingId: b.id, date: todayISO(), content: text, byId: user.id });
      for (const uid of to.filter((x) => x !== user.id)) await insertRow(query, "notification", { userId: uid, actorId: user.id, kind: "BOOKING_CHANGED", bookingId: b.id, requestId: b.requestId, text });
    }
  }
  touch(b.id);
  return { ok: true };
}

export async function setBookingStatus(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !(canEditBookingSales(user, b) || canRecordPayment(user, b))) return { error: "Bạn không có quyền" };
  const s = z.enum(BOOKING_STATUSES).safeParse(form.get("status"));
  if (!s.success) return { error: "Trạng thái không hợp lệ" };
  const lock = financeLockError(await db(), b);
  if (lock) return { error: lock };
  await updateRow(await q(), "booking", b.id, { status: s.data });
  await audit(user.id, "booking", b.id, "status", { from: b.status, to: s.data });
  touch(b.id);
  return { ok: true };
}

/** Sales gửi điều hành → khoá code & giá (D11, mục 5.1); bắt buộc chọn 1 người team Ops phụ trách và báo cho người đó */
export async function sendToOps(id: string, ownerId: string): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền" };
  if (b.status === "CANCELLED") return { error: "Booking đã huỷ" };
  if (b.opsStatus !== "NOT_SENT") return { error: "Booking đã gửi điều hành" };
  const d = await db();
  const owner = d.users.find((u) => u.id === ownerId);
  if (!owner || !isOpsTeam(owner)) return { error: "Chọn 1 người trong team Ops" };
  const svs = d.services.filter((x) => x.bookingId === b.id && x.status !== "CANCELLED");
  const hasBudget = d.budgets.some((x) => x.bookingId === b.id);
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", sentToOpsAt: todayISO(), opsOwnerId: owner.id });
    // Dự toán: chụp giá bán + chi phí lúc gửi điều hành (so với thực tế khi quyết toán)
    if (!hasBudget) {
      const view = computeView(d, b);
      await insertRow(t, "booking_budget", {
        bookingId: b.id,
        price: view.finance.price,
        cost: view.finance.cost,
        lines: JSON.stringify(svs.map((x) => ({ category: x.category, description: x.description, supplierName: x.supplierName, amount: x.unitPrice * x.quantity }))),
        source: "SEND_TO_OPS",
        createdById: user.id,
      });
    }
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Sales gửi điều hành (${user.name}) · phụ trách: ${owner.name}`, byId: user.id });
    if (owner.id !== user.id) {
      await insertRow(t, "notification", {
        userId: owner.id, actorId: user.id, kind: "OPS_ASSIGNED", bookingId: b.id, requestId: b.requestId,
        text: `Booking mới gửi điều hành: ${b.code} — ${b.customerName}, khởi hành ${b.startDate.split("-").reverse().join("/")} (từ ${user.name})`,
      });
    }
  });
  await audit(user.id, "booking", b.id, "send_to_ops", { owner: owner.name });
  touch(b.id);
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
  accountId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
  fee: z.coerce.number().min(0, "Không âm").optional().default(0),
  collectedByResourceId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
});

/** D10: nhập số tiền khách thực trả */
export async function addPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền ghi thanh toán" };
  const parsed = PaymentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = await db();
  const lock = financeLockError(d, b, v.date);
  if (lock) return { error: lock };
  const fin = settlementEnabled(d.settings);
  const account = fin && v.accountId ? d.finAccounts.find((a) => a.id === v.accountId) : undefined;
  const collector = fin && v.collectedByResourceId ? d.resources.find((r) => r.id === v.collectedByResourceId) : undefined;
  const fx = v.currency === "USD" ? v.fxRate || d.settings.usdRate : 1;
  const s = await sql();
  await s.tx(async (t) => {
    await insertRow(t, "payment", {
      bookingId: b.id,
      date: v.date,
      amount: Math.round(v.originalAmount * fx),
      currency: v.currency,
      originalAmount: v.currency === "USD" ? v.originalAmount : undefined,
      fxRate: v.currency === "USD" ? fx : undefined,
      method: v.method ?? account?.name,
      kind: v.kind,
      note: v.note,
      accountId: collector ? undefined : account?.id,
      fee: fin ? Math.round(v.fee) : 0,
      collectedByResourceId: collector?.id,
      collectedByUserId: fin && !collector && account?.kind === "CASH" ? user.id : undefined,
    });
    if (b.status === "PENDING" && v.kind === "DEPOSIT") await updateRow(t, "booking", b.id, { status: "RECEIVED" });
  });
  await audit(user.id, "payment", b.id, "create", { amount: v.originalAmount, currency: v.currency, kind: v.kind });
  touch(b.id);
  return { ok: true };
}

export async function deletePayment(bookingId: string, paymentId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return;
  const d = await db();
  if (financeLockError(d, b, d.payments.find((p) => p.id === paymentId)?.date)) return;
  await (await q())("DELETE FROM app.payment WHERE id = $1 AND booking_id = $2", [paymentId, b.id]);
  await audit(user.id, "payment", b.id, "delete", { paymentId });
  touch(b.id);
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
  vat: z.union([z.literal(""), z.enum(VAT_OPTIONS)]).optional().transform((v) => (v ? v : undefined)),
  note: opt,
  productId: z.string().trim().optional().transform((v) => v || null),
  supplierId: z.string().trim().optional().transform((v) => v || null),
  holdUntil: optDate,
  depositDue: optDate,
});

function opsGuard(user: User, b?: Booking): string | null {
  if (!b) return "Không tìm thấy booking";
  if (!canEditOps(user)) return "Chỉ điều hành được sửa phiếu điều tour";
  if (b.opsStatus === "NOT_SENT") return "Sales chưa gửi booking cho điều hành";
  if (b.opsStatus === "COMPLETED") return "Booking đã Điều xong — bấm \"Mở lại\" để sửa";
  return null;
}

export async function saveService(bookingId: string, serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b) ?? financeLockError(await db(), b);
  if (err) return { error: err };
  const parsed = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const cat = await db();
  if (parsed.data.productId && !cat.products.some((x) => x.id === parsed.data.productId)) parsed.data.productId = null;
  if (parsed.data.supplierId && !cat.suppliers.some((x) => x.id === parsed.data.supplierId)) parsed.data.supplierId = null;
  const query = await q();
  if (serviceId) {
    const exists = (await db()).services.some((x) => x.id === serviceId && x.bookingId === bookingId);
    if (!exists) return { error: "Không tìm thấy dịch vụ" };
    const old = (await db()).services.find((x) => x.id === serviceId)!;
    await updateRow(query, "ops_service", serviceId, {
      ...nullify(parsed.data, ["supplierName", "region", "date", "checkOut", "detail", "bookingRef", "contactInfo", "vat", "note", "holdUntil", "depositDue"]),
      ...(parsed.data.status === "BOOKED" && old.status !== "BOOKED" ? { confirmedAt: new Date() } : {}),
      ...(parsed.data.status === "REQUESTED" && !old.requestedAt ? { requestedAt: new Date() } : {}),
    });
  } else {
    await insertRow(query, "ops_service", { bookingId, ...parsed.data, confirmedAt: parsed.data.status === "BOOKED" ? new Date() : undefined });
    // Dịch vụ chi tiết đầu tiên thay cho dòng tổng chi phí import (tránh tính chi phí 2 lần)
    if (form.get("replaceImportCost") === "on") {
      const removed = await query<{ id: string }>("DELETE FROM app.ops_service WHERE booking_id = $1 AND description = $2 RETURNING id", [bookingId, IMPORT_COST_DESCRIPTION]);
      if (removed.length) await audit(user.id, "ops_service", bookingId, "replace_import_cost", { removed: removed.length });
    }
  }
  await audit(user.id, "ops_service", bookingId, serviceId ? "update" : "create", { description: parsed.data.description, amount: parsed.data.unitPrice * parsed.data.quantity });
  touch(bookingId);
  return { ok: true };
}

export async function deleteService(bookingId: string, serviceId: string) {
  const { user, b } = await load(bookingId);
  if (opsGuard(user, b) || financeLockError(await db(), b)) return;
  await (await q())("DELETE FROM app.ops_service WHERE id = $1 AND booking_id = $2", [serviceId, bookingId]);
  await audit(user.id, "ops_service", bookingId, "delete", { serviceId });
  touch(bookingId);
}

export async function paySupplier(bookingId: string, serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !(canEditOps(user) || canManageFinance(user))) return { error: "Bạn không có quyền" };
  if (!(await db()).services.some((s) => s.id === serviceId && s.bookingId === bookingId)) return { error: "Không tìm thấy dịch vụ" };
  const parsed = z
    .object({ date, amount: z.coerce.number().positive("Nhập số tiền"), note: opt, method: opt, accountId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined) })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const d = await db();
  const lock = periodLockError(d, parsed.data.date);
  if (lock) return { error: lock };
  const account = settlementEnabled(d.settings) ? d.finAccounts.find((a) => a.id === parsed.data.accountId) : undefined;
  await insertRow(await q(), "supplier_payment", { opsServiceId: serviceId, ...parsed.data, accountId: account?.id, method: parsed.data.method ?? account?.name, createdById: user.id });
  await audit(user.id, "supplier_payment", bookingId, "create", parsed.data);
  touch(bookingId);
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
  room: opt,
});

export async function addTraveller(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  await insertRow(await q(), "traveller", { bookingId, ...parsed.data, name: parsed.data.name.toUpperCase() });
  touch(b.id);
  return { ok: true };
}

export async function deleteTraveller(bookingId: string, travellerId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return;
  await (await q())("DELETE FROM app.traveller WHERE id = $1 AND booking_id = $2", [travellerId, bookingId]);
  touch(b.id);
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
  await updateRow(await q(), "booking", b.id, nullify(parsed.data, ["bkkStatus", "cutOffDate", "flightsInfo", "visaInfo", "dietary", "otherNotes", "vatNote"]));
  touch(b.id);
  return { ok: true };
}

export async function addOpsLog(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const content = String(form.get("content") ?? "").trim();
  if (!content) return { fieldErrors: { content: "Nhập nội dung" } };
  await insertRow(await q(), "ops_log", { bookingId, date: todayISO(), content, byId: user.id });
  touch(b.id);
  return { ok: true };
}

/** Điều hành xác nhận "Điều xong" (D11). Chốt snapshot hoa hồng nếu tour đã kết thúc. */
export async function completeOps(bookingId: string): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const d = await db();
  const check = canCompleteOps(d.services.filter((s) => s.bookingId === b.id));
  if (!check.ok) return { error: check.reason };
  const v = computeView(d, { ...b, opsStatus: "COMPLETED" });
  const snapshot = v.finance.ended
    ? {
        finalizedAt: todayISO(),
        profit: v.commission.profit,
        mainRate: v.commission.main.rate,
        mainAmount: v.commission.main.amount,
        supportRate: v.commission.support?.rate ?? 0,
        supportAmount: v.commission.support?.amount ?? 0,
      }
    : undefined;
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "COMPLETED", opsCompletedAt: todayISO(), opsCompletedById: user.id, commissionSnapshot: snapshot });
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Xác nhận Điều xong (${user.name})`, byId: user.id });
  });
  await audit(user.id, "booking", b.id, "ops_completed", { cost: v.finance.cost, profit: v.finance.profit, snapshot: !!snapshot });
  touch(b.id);
  return { ok: true };
}

/** Mở lại để sửa chi phí → hoa hồng quay về Tạm tính, ghi log, báo quản lý */
export async function reopenOps(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditOps(user)) return { error: "Bạn không có quyền" };
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { fieldErrors: { reason: "Nhập lý do mở lại" } };
  const lock = financeLockError(await db(), b);
  if (lock) return { error: lock };
  if (b.settlementStatus === "SUBMITTED") return { error: "Đang chờ kế toán duyệt quyết toán — rút lại trước khi mở phiếu" };
  const hadSnapshot = !!b.commissionSnapshot;
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", opsCompletedAt: null, opsCompletedById: null, commissionSnapshot: null });
    await insertRow(t, "ops_log", {
      bookingId: b.id,
      date: todayISO(),
      content: `Mở lại phiếu điều tour: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính, đã báo Quản lý" : ""} (${user.name})`,
      byId: user.id,
    });
  });
  await audit(user.id, "booking", b.id, "ops_reopened", { reason, hadSnapshot });
  touch(b.id);
  return { ok: true };
}

// ---------------- Lịch thanh toán dự kiến ----------------

const DueSchema = z.object({
  label: z.string().trim().min(1, "Nhập tên đợt"),
  dueDate: date,
  amount: z.coerce.number().positive("Nhập số tiền"),
});

export async function addPaymentDue(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền" };
  const parsed = DueSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  await insertRow(await q(), "payment_due", { bookingId: b.id, ...parsed.data });
  await audit(user.id, "payment_due", b.id, "create", parsed.data);
  touch(b.id);
  return { ok: true };
}

export async function deletePaymentDue(bookingId: string, dueId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return;
  await (await q())("DELETE FROM app.payment_due WHERE id = $1 AND booking_id = $2", [dueId, b.id]);
  await audit(user.id, "payment_due", b.id, "delete", { dueId });
  touch(b.id);
}

/** Thay lịch hiện tại bằng lịch gợi ý (cọc X% land + 100% vé MB; còn lại ngày đến) */
export async function applySuggestedSchedule(bookingId: string): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền" };
  const pct = (await db()).settings.depositPercent ?? 30;
  const s = await sql();
  await s.tx(async (t) => {
    await t("DELETE FROM app.payment_due WHERE booking_id = $1", [b.id]);
    for (const d of suggestSchedule(b, pct, addDays)) await insertRow(t, "payment_due", { bookingId: b.id, ...d });
  });
  await audit(user.id, "payment_due", b.id, "apply_suggested", { depositPercent: pct });
  touch(b.id);
  return { ok: true };
}
