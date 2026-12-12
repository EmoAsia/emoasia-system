"use server";

import { codeEq } from "@/lib/domain/code";
import { stripThousands } from "@/lib/domain/money-text";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { IMPORT_COST_DESCRIPTION, isImportCostLine, needsSupplier, selectableSupplier, supplierStatus } from "@/lib/domain/suppliers";
import { describeBookingChanges } from "@/lib/domain/resources";
import { audit, computeView, db, getBooking } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { recordTxn, voidTxns } from "@/lib/data/fin-txn";
import { toRequestedSupplierPayments } from "@/lib/domain/finance/txn";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { canCompleteOps, serviceAmount } from "@/lib/domain/finance";
import {
  BOOKING_STATUSES, PAYMENT_KINDS, SERVICE_CATEGORIES, SERVICE_STATUSES, type Booking, type CloseSnapshot, type OpsService, type User, VAT_OPTIONS, VISA_STATUSES,
} from "@/lib/domain/types";
import {
  txnNeedsConfirm, canChangeCode, canEditBookingPrice, canEditBookingSales, canEditOps, canEditTravellers, canManageFinance, canRecordPayment, canSeeBooking,
  canOperateBooking, canWriteOpsLog, canCloseTour, canReopenTour, canMarkOpsDone, isOpsTeam, isSalesTeam,
} from "@/lib/rbac";
import { tourRevenue } from "@/lib/domain/finance/reports";
import { notifyAccountants, notifyAllBooked, notifyManagers, notifyOps, notifySales } from "@/lib/data/trip-notify";
import { allServicesBooked, describeGuestInfoChanges } from "@/lib/domain/ops";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const optDate = z.string().trim().optional().transform((v) => (v ? v : undefined)).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ");
const money = z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).min(0, "Không âm"));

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
    nationality: nationalityField,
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
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền sửa booking này" };
  const parsed = BookingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  // Đã gửi điều hành: sales vẫn sửa được khách / ngày / số khách (điều hành được báo), còn giá bán + ngày chốt thì khoá
  if (!canEditBookingPrice(user, b)) {
    const locked = [
      ...(["landTourVN", "landTourIntl", "airfare"] as const).filter((k) => Number(v[k]) !== Number(b[k] ?? 0)),
      ...(v.closedAt !== b.closedAt ? (["closedAt"] as const) : []),
    ];
    if (locked.length) return { fieldErrors: Object.fromEntries(locked.map((k) => [k, "Đã khoá sau khi gửi điều hành — nhờ Quản lý sửa"])) };
  }
  if (v.code !== b.code) {
    if (!canChangeCode(user, b)) return { fieldErrors: { code: "Code đã khoá sau khi gửi điều hành" } };
    // Sau khi gửi điều hành chỉ đổi qua "Đổi code" ở Phiếu điều tour (có báo sales / nhắc NCC)
    if (b.opsStatus !== "NOT_SENT") return { fieldErrors: { code: "Đã gửi điều hành — đổi code ở Phiếu điều tour" } };
    if ((await db()).bookings.some((x) => x.id !== b.id && codeEq(x.code, v.code) && x.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng" } };
  }
  if (v.supportSalesId && v.supportSalesId !== b.salesId && v.supportSalesId !== b.supportSalesId) {
    const sp = (await db()).users.find((u) => u.id === v.supportSalesId);
    if (!sp || !isSalesTeam(sp)) return { fieldErrors: { supportSalesId: "Người này không thuộc team Sales" } };
  }
  const patch = nullify({ ...v, supportSalesId: v.supportSalesId && v.supportSalesId !== b.salesId ? v.supportSalesId : undefined }, ["phone", "email", "nationality", "supportSalesId", "note"]);
  await updateRow(await q(), "booking", b.id, patch);
  const changed = Object.fromEntries(
    Object.entries(v).filter(([k, val]) => (b as unknown as Record<string, unknown>)[k] !== val).map(([k, val]) => [k, [(b as unknown as Record<string, unknown>)[k] ?? null, val ?? null]]),
  );
  await audit(user.id, "booking", b.id, "update", changed);
  // Đã gửi điều hành: báo người phụ trách (hoặc mọi điều hành nếu chưa phân công) phần thay đổi ảnh hưởng điều tour
  const diff = describeBookingChanges(b as unknown as Record<string, unknown>, v as unknown as Record<string, unknown>);
  if (v.code !== b.code) diff.unshift(`Code ${b.code} → ${v.code}`);
  if (diff.length) await notifyOps(await q(), b, user, `${user.name} sửa booking: ${diff.join(" · ")}`);
  touch(b.id);
  return { ok: true };
}

export async function setBookingStatus(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !(canEditBookingSales(user, b) || canRecordPayment(user, b))) return { error: "Bạn không có quyền" };
  const s = z.enum(BOOKING_STATUSES).safeParse(form.get("status"));
  if (!s.success) return { error: "Trạng thái không hợp lệ" };
  const query = await q();
  await updateRow(query, "booking", b.id, { status: s.data });
  await audit(user.id, "booking", b.id, "status", { from: b.status, to: s.data });
  // Huỷ / khôi phục booking đã gửi điều hành: chỉ báo điều hành (họ tự huỷ từng dịch vụ với NCC)
  if (s.data !== b.status && (s.data === "CANCELLED" || b.status === "CANCELLED")) {
    const open = (await db()).services.filter((x) => x.bookingId === b.id && x.status !== "CANCELLED" && x.status !== "PENDING").length;
    const text = s.data === "CANCELLED"
      ? `${user.name} HUỶ booking${open ? ` — còn ${open} dịch vụ đã gửi / đã đặt với NCC, cần huỷ và kiểm tra phí huỷ` : ""}`
      : `${user.name} khôi phục booking (trước đó đã huỷ) — kiểm tra lại dịch vụ với NCC`;
    await notifyOps(query, b, user, text);
    await notifySales(query, b, user, text);
  }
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
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", sentToOpsAt: todayISO(), opsOwnerId: owner.id });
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
  originalAmount: z.preprocess(stripThousands, z.coerce.number().positive("Nhập số tiền")),
  fxRate: z.coerce.number().optional(),
  method: opt,
  kind: z.enum(PAYMENT_KINDS),
  note: opt,
  invoiceId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
  accountId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
});

const fundId = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);

/** D10: nhập số tiền khách thực trả */
export async function addPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền ghi thanh toán" };
  const parsed = PaymentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = await db();
  const fx = v.currency === "USD" ? v.fxRate || d.settings.usdRate : 1;
  if (v.invoiceId && !d.customerInvoices.some((x) => x.id === v.invoiceId && x.bookingId === b.id)) return { error: "Invoice không thuộc booking này" };
  if (v.accountId && !d.finAccounts.some((x) => x.id === v.accountId && x.active)) return { error: "Quỹ không hợp lệ" };
  const s = await sql();
  await s.tx(async (t) => {
    await recordTxn(t, {
      kind: v.kind === "REFUND" ? "CUSTOMER_REFUND" : "CUSTOMER_IN",
      bookingId: b.id,
      date: v.date,
      amount: Math.round(v.originalAmount * fx),
      currency: v.currency,
      originalAmount: v.currency === "USD" ? v.originalAmount : undefined,
      fxRate: v.currency === "USD" ? fx : undefined,
      method: v.method,
      payKind: v.kind === "REFUND" ? undefined : v.kind,
      note: v.note,
      invoiceId: v.invoiceId,
      accountId: v.accountId,
      createdById: user.id,
      needsConfirm: txnNeedsConfirm(user),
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
  const p = (await db()).payments.find((x) => x.id === paymentId && x.bookingId === b.id);
  if (!p) return;
  await voidTxns(await q(), [p.id], user.id, "Xoá khoản thanh toán");
  await audit(user.id, "payment", b.id, "delete", { paymentId, amount: p.amount, date: p.date });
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
  if (!canOperateBooking(user, b)) return "Chỉ điều hành phụ trách được sửa phiếu điều tour";
  if (b.opsStatus === "NOT_SENT") return "Sales chưa gửi booking cho điều hành";
  if (b.opsStatus === "COMPLETED") return "Tour đã chốt — Kế toán / Quản lý mở lại nếu cần sửa";
  return null;
}

export async function saveService(bookingId: string, serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const parsed = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const cat = await db();
  if (parsed.data.productId && !cat.products.some((x) => x.id === parsed.data.productId)) parsed.data.productId = null;
  // NCC (D22): chọn từ danh sách → tên lưu theo hồ sơ; cần NCC khi gửi yêu cầu / giữ chỗ / xác nhận
  const oldSv = serviceId ? cat.services.find((x) => x.id === serviceId) : undefined;
  const sup = parsed.data.supplierId ? cat.suppliers.find((x) => x.id === parsed.data.supplierId) : undefined;
  if (parsed.data.supplierId && !sup) parsed.data.supplierId = null;
  if (sup) {
    if (!selectableSupplier(sup) && sup.id !== oldSv?.supplierId) return { fieldErrors: { supplierName: `${sup.name} đang ${supplierStatus(sup) === "BLOCKED" ? "bị chặn" : "ngưng dùng"} — chọn NCC khác` } };
    parsed.data.supplierName = sup.name;
  }
  if (!parsed.data.supplierId && needsSupplier({ ...parsed.data, description: parsed.data.description })) {
    return { fieldErrors: { supplierName: "Chọn NCC trong danh sách (hoặc Tạo NCC nhanh) trước khi chuyển sang tình trạng này" } };
  }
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
  await costChangeNotice(b!, user, cat.services.filter((x) => x.bookingId === bookingId), oldSv, { ...parsed.data, id: serviceId ?? undefined });
  const after = [...cat.services.filter((x) => x.bookingId === bookingId).map((x) => (x.id === serviceId ? { status: parsed.data.status } : x)), ...(serviceId ? [] : [{ status: parsed.data.status }])];
  await serviceStatusNotice(b!, user, serviceId ? cat.services.find((x) => x.id === serviceId)?.status : undefined, parsed.data.status, parsed.data.description, after);
  touch(bookingId);
  return { ok: true };
}

/**
 * Báo Kế toán khi chi phí dịch vụ tăng (mọi lần: thêm dịch vụ có tiền, tăng giá / số lượng) và mọi thay đổi sau khi điều hành báo "Điều xong".
 * Gom các tin trong 30 phút thành một thông báo (sendNotice group).
 */
async function costChangeNotice(b: Booking, user: User, before: OpsService[], old: OpsService | undefined, next: { id?: string; description: string; unitPrice: number; quantity: number; status: OpsService["status"] }) {
  const oldAmt = old && old.status !== "CANCELLED" ? serviceAmount(old) : 0;
  const newAmt = next.status === "CANCELLED" ? 0 : serviceAmount(next);
  const fmt = (n: number) => Math.round(n).toLocaleString("vi-VN");
  const totalBefore = before.filter((s) => s.status !== "CANCELLED").reduce((t, s) => t + serviceAmount(s), 0);
  const totalAfter = totalBefore - oldAmt + newAmt;
  const query = await q();
  if (newAmt > oldAmt + 0.5) {
    await notifyAccountants(query, b, user, `${next.description} ${old ? `${fmt(oldAmt)} → ${fmt(newAmt)}đ` : `+${fmt(newAmt)}đ`} (tổng ${fmt(totalBefore)} → ${fmt(totalAfter)}đ)`, { group: "Chi phí tăng" });
  } else if (b.opsDoneAt && (newAmt !== oldAmt || !old)) {
    await notifyAccountants(query, b, user, `${next.description} ${fmt(oldAmt)} → ${fmt(newAmt)}đ`, { group: "Sửa dịch vụ sau Điều xong" });
  }
}

/** Điều hành báo "Điều xong" (chỉ là trạng thái) / bỏ đánh dấu (điều hành hoặc Kế toán trả lại) */
export async function setOpsDone(bookingId: string, done: boolean): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canMarkOpsDone(user, b)) return { error: "Bạn không có quyền" };
  if (b.opsStatus !== "IN_PROGRESS") return { error: b.opsStatus === "COMPLETED" ? "Tour đã chốt" : "Booking chưa gửi điều hành" };
  if (done === !!b.opsDoneAt) return { ok: true };
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, done ? { opsDoneAt: todayISO(), opsDoneById: user.id } : { opsDoneAt: null, opsDoneById: null });
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: done ? `Điều xong (${user.name}) — chờ Kế toán chốt` : `Bỏ đánh dấu Điều xong (${user.name})`, byId: user.id });
    if (done) await notifyAccountants(t, b, user, "Điều hành báo Điều xong — Kế toán rà và chốt tour");
    else if (canManageFinance(user) && !canOperateBooking(user, b)) await notifyOps(t, b, user, "Kế toán trả lại: bỏ đánh dấu Điều xong", { log: false });
  });
  await audit(user.id, "booking", b.id, done ? "ops_done" : "ops_undone", {});
  touch(b.id);
  return { ok: true };
}

/**
 * Báo sales khi điều hành đổi tình trạng dịch vụ:
 * NCC hết chỗ / chờ chỗ (sales cần báo khách phương án thay thế) và khi đã đặt xong toàn bộ (sales gửi xác nhận cuối).
 */
async function serviceStatusNotice(b: Booking, user: User, before: string | undefined, after: string, description: string, services: { status: OpsService["status"] }[]) {
  if (before === after) return;
  const query = await q();
  if (after === "DECLINED" || after === "WAITLIST") {
    await notifySales(query, b, user, `${description}: ${after === "DECLINED" ? "NCC hết chỗ / từ chối" : "NCC báo chờ chỗ"} — điều hành đang tìm phương án thay thế, sales báo khách nếu cần`, { kind: "SUPPLIER_REPLY" });
  }
  // Chỉ khi 1 dịch vụ có sẵn chuyển sang Đã đặt — tạo mới ở trạng thái Đã đặt thường là đang nhập dần (Chốt tour vẫn báo sales)
  if (before !== undefined && after === "BOOKED" && allServicesBooked(services)) await notifyAllBooked(query, b, user);
}

/** Đổi code sau khi gửi điều hành: Quản lý / điều hành (sales không đổi được) — điều hành không mở được form sửa booking */
export async function changeBookingCode(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canChangeCode(user, b)) return { error: "Bạn không có quyền đổi code" };
  const code = String(form.get("code") ?? "").trim();
  if (code.length < 5) return { fieldErrors: { code: "Nhập code" } };
  if (code === b.code) return { ok: true };
  if ((await db()).bookings.some((x) => x.id !== b.id && codeEq(x.code, code) && x.status !== "CANCELLED")) return { fieldErrors: { code: "Code đã được dùng" } };
  const query = await q();
  await updateRow(query, "booking", b.id, { code });
  await audit(user.id, "booking", b.id, "update", { code: [b.code, code] });
  const text = `${user.name} đổi code ${b.code} → ${code}`;
  await notifyOps(query, b, user, text);
  await notifySales(query, b, user, text);
  touch(b.id);
  return { ok: true };
}

export async function deleteService(bookingId: string, serviceId: string) {
  const { user, b } = await load(bookingId);
  if (opsGuard(user, b)) return;
  const d = await db();
  const old = d.services.find((x) => x.id === serviceId && x.bookingId === bookingId);
  await (await q())("DELETE FROM app.ops_service WHERE id = $1 AND booking_id = $2", [serviceId, bookingId]);
  await audit(user.id, "ops_service", bookingId, "delete", { serviceId });
  if (old && b!.opsDoneAt) {
    await notifyAccountants(await q(), b!, user, `${old.description} · xoá ${Math.round(serviceAmount(old)).toLocaleString("vi-VN")}đ`, { group: "Sửa dịch vụ sau Điều xong" });
  }
  touch(bookingId);
}

export async function paySupplier(bookingId: string, serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Bạn không có quyền" };
  const sv = (await db()).services.find((s) => s.id === serviceId && s.bookingId === bookingId);
  if (!sv) return { error: "Không tìm thấy dịch vụ" };
  if (!sv.supplierId && sv.category !== "CANCELLATION" && !isImportCostLine(sv)) return { error: "Gắn dịch vụ vào một NCC trong danh sách trước khi trả (sửa dịch vụ → chọn NCC)" };
  const parsed = z
    .object({ date, amount: z.preprocess(stripThousands, z.coerce.number().positive("Nhập số tiền")), note: opt, method: opt, accountId: fundId })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const d = await db();
  // Không ghi quá phần còn phải trả (tính cả khoản đang chờ Kế toán duyệt — tránh trả trùng)
  const requested = toRequestedSupplierPayments(d.finTxns).filter((x) => x.opsServiceId === sv.id).reduce((t, x) => t + x.amount, 0);
  const left = serviceAmount(sv) - requested;
  if (parsed.data.amount > left + 0.5) return { fieldErrors: { amount: left > 0.5 ? `Dịch vụ chỉ còn ${Math.round(left).toLocaleString("vi-VN")}đ chưa trả / chưa đề nghị` : "Dịch vụ đã trả / đề nghị trả đủ" } };
  const unverified = await unverifiedBankSuppliers([sv.supplierId]);
  if (unverified.length && form.get("confirmUnverified") !== "on") return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
  if (parsed.data.accountId && !d.finAccounts.some((x) => x.id === parsed.data.accountId && x.active)) return { error: "Quỹ không hợp lệ" };
  await recordTxn(await q(), { kind: "SUPPLIER_PAY", opsServiceId: serviceId, bookingId, ...parsed.data, createdById: user.id, needsConfirm: txnNeedsConfirm(user) });
  await audit(user.id, "supplier_payment", bookingId, "create", { ...parsed.data, ...(unverified.length ? { unverifiedBank: unverified } : {}) });
  if (unverified.length) await notifyUnverifiedPay(await q(), b, user.id, [d.suppliers.find((x) => x.id === sv.supplierId)?.name ?? ""], parsed.data.amount);
  touch(bookingId);
  return { ok: true };
}

const TravellerSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên"),
  sex: opt,
  dob: opt,
  passportNo: opt,
  nationality: nationalityField,
  passportExpiry: opt,
  note: opt,
  room: opt,
  visaStatus: z.union([z.literal(""), z.enum(VISA_STATUSES)]).optional().transform((v) => (v ? v : undefined)),
});

const TRAVELLER_GROUP = "Danh sách khách";

export async function addTraveller(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const name = parsed.data.name.toUpperCase();
  const query = await q();
  await insertRow(query, "traveller", { bookingId, ...parsed.data, name });
  await audit(user.id, "traveller", b.id, "create", { name });
  await notifyOps(query, b, user, `${user.name} thêm ${name}`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
  return { ok: true };
}

/** Sửa 1 khách (giữ nguyên phòng nếu form không gửi ô phòng) */
export async function updateTraveller(bookingId: string, travellerId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const old = (await db()).travellers.find((t) => t.id === travellerId && t.bookingId === bookingId);
  if (!old) return { error: "Không tìm thấy khách" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = { ...parsed.data, name: parsed.data.name.toUpperCase() };
  const keys = ["name", "sex", "dob", "passportNo", "nationality", "passportExpiry", "note", "visaStatus", ...(form.has("room") ? ["room"] : [])] as const;
  const patch = nullify(Object.fromEntries(keys.map((k) => [k, v[k as keyof typeof v]])), keys.filter((k) => k !== "name") as never);
  const changed = keys.filter((k) => (old[k as keyof typeof old] ?? "") !== (v[k as keyof typeof v] ?? ""));
  if (changed.length === 0) return { ok: true };
  const query = await q();
  await updateRow(query, "traveller", travellerId, patch);
  await audit(user.id, "traveller", b.id, "update", { name: v.name, fields: changed });
  const LABEL: Record<string, string> = { name: "họ tên", sex: "giới tính", dob: "ngày sinh", passportNo: "hộ chiếu", nationality: "quốc tịch", passportExpiry: "hạn hộ chiếu", note: "ghi chú", room: "phòng", visaStatus: "visa" };
  await notifyOps(query, b, user, `${user.name} sửa ${v.name} (${changed.map((k) => LABEL[k]).join(", ")})`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
  return { ok: true };
}

export async function deleteTraveller(bookingId: string, travellerId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return;
  const query = await q();
  const gone = await query<{ name: string }>("DELETE FROM app.traveller WHERE id = $1 AND booking_id = $2 RETURNING name", [travellerId, bookingId]);
  if (!gone.length) return;
  await audit(user.id, "traveller", b.id, "delete", { name: gone[0].name });
  await notifyOps(query, b, user, `${user.name} xoá ${gone[0].name}`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
}

const GuestInfoSchema = z.object({ flightsInfo: opt, visaInfo: opt, dietary: opt, otherNotes: opt });

/** Chuyến bay / visa / ăn uống: sales (người lấy thông tin từ khách) và điều hành cùng sửa; báo bên còn lại */
export async function updateGuestInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = GuestInfoSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const diff = describeGuestInfoChanges(b, parsed.data);
  if (diff.length === 0) return { ok: true };
  const query = await q();
  await updateRow(query, "booking", b.id, nullify(parsed.data, ["flightsInfo", "visaInfo", "dietary", "otherNotes"]));
  await audit(user.id, "booking", b.id, "guest_info", parsed.data);
  const text = `${user.name} cập nhật ${diff.join(" · ")}`;
  await notifyOps(query, b, user, text);
  if (canEditOps(user)) await notifySales(query, b, user, text);
  touch(b.id);
  return { ok: true };
}

const OpsInfoSchema = z.object({
  bkkStatus: opt,
  cutOffDate: optDate,
  vatNote: opt,
});

export async function updateOpsInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  const parsed = OpsInfoSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  await updateRow(await q(), "booking", b.id, nullify(parsed.data, ["bkkStatus", "cutOffDate", "vatNote"]));
  await audit(user.id, "booking", b.id, "ops_info", parsed.data);
  touch(b.id);
  return { ok: true };
}

export async function addOpsLog(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canWriteOpsLog(user, b)) return { error: "Bạn không có quyền" };
  const content = String(form.get("content") ?? "").trim();
  if (!content) return { fieldErrors: { content: "Nhập nội dung" } };
  const query = await q();
  await insertRow(query, "ops_log", { bookingId, date: todayISO(), content, byId: user.id });
  // Sales ghi (chuyển yêu cầu của khách) → báo điều hành; điều hành ghi thì không báo (dùng @tên ở Hoạt động nếu cần)
  if (!canEditOps(user)) await notifyOps(query, b, user, `${user.name} ghi nhật ký điều hành: ${content.slice(0, 200)}`, { log: false });
  touch(b.id);
  return { ok: true };
}

/** Chốt tour (thay "Điều xong" cũ): chụp số liệu, chốt hoa hồng, khoá giá / chi phí — Kế toán, Ops Manager, Quản lý */
export async function completeOps(bookingId: string): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canCloseTour(user)) return { error: "Chỉ Kế toán / Quản lý được chốt tour — điều hành bấm Điều xong" };
  if (b.opsStatus !== "IN_PROGRESS") return { error: b.opsStatus === "COMPLETED" ? "Tour đã chốt" : "Booking chưa gửi điều hành" };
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
  const revenue = tourRevenue(b, v.finance);
  const closeSnapshot: CloseSnapshot = {
    closedAt: new Date().toISOString(), revenue, cost: v.finance.cost, profit: revenue - v.finance.cost, paid: v.finance.paid, supplierPaid: v.finance.supplierPaid,
  };
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "COMPLETED", opsCompletedAt: todayISO(), opsCompletedById: user.id, commissionSnapshot: snapshot, closeSnapshot: JSON.stringify(closeSnapshot) });
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Chốt tour (${user.name})`, byId: user.id });
    await notifySales(t, b, user, `${user.name} đã chốt tour${snapshot ? " — hoa hồng đã chốt" : ""}`);
    if (b.opsOwnerId && b.opsOwnerId !== user.id) await notifyOps(t, b, user, `${user.name} đã chốt tour`);
  });
  await audit(user.id, "booking", b.id, "ops_completed", { revenue, cost: v.finance.cost, profit: closeSnapshot.profit, snapshot: !!snapshot });
  touch(b.id);
  return { ok: true };
}

/** Mở lại để sửa chi phí → hoa hồng quay về Tạm tính, ghi log, báo quản lý */
export async function reopenOps(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canReopenTour(user)) return { error: "Chỉ Kế toán / Quản lý được mở lại tour đã chốt" };
  if (b.opsStatus !== "COMPLETED") return { error: "Tour chưa chốt" };
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { fieldErrors: { reason: "Nhập lý do mở lại" } };
  const hadSnapshot = !!b.commissionSnapshot;
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", opsCompletedAt: null, opsCompletedById: null, commissionSnapshot: null, closeSnapshot: null });
    await insertRow(t, "ops_log", {
      bookingId: b.id,
      date: todayISO(),
      content: `Mở lại tour đã chốt: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}, đã báo Quản lý (${user.name})`,
      byId: user.id,
    });
    const text = `${user.name} mở lại tour đã chốt: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}`;
    await notifyManagers(t, b, user, text);
    if (hadSnapshot) await notifySales(t, b, user, text);
    await notifyOps(t, b, user, text);
  });
  await audit(user.id, "booking", b.id, "ops_reopened", { reason, hadSnapshot });
  touch(b.id);
  return { ok: true };
}
