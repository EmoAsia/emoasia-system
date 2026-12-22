"use server";

import { codeEq } from "@/lib/domain/code";
import { stripThousands } from "@/lib/domain/money-text";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sendFormVersion } from "@/lib/data/booking-form";
import { GUIDE_PAYEE_CATEGORIES, IMPORT_COST_DESCRIPTION, guideIdOf, isImportCostLine, missingPayee, needsSupplier, selectableSupplier, supplierStatus } from "@/lib/domain/suppliers";
import { describeBookingChanges } from "@/lib/domain/resources";
import { audit, computeView, db, dbWithCatalog, getBooking } from "@/lib/data/repo";
import { insertRow, nullify, updateRow } from "@/lib/data/rows";
import { recordTxn, voidTxns } from "@/lib/data/fin-txn";
import { sql } from "@/lib/data/sql";
import { contactConflictNotice, tripProfilePatch } from "@/lib/domain/customer";
import { addDays, diffDays, todayISO } from "@/lib/domain/dates";
import { BOOKING_CURRENCIES } from "@/lib/domain/types";
import { canCompleteOps, serviceAmount } from "@/lib/domain/finance";
import {
  BOOKING_STATUSES, PAYMENT_KINDS, SERVICE_CATEGORIES, SERVICE_STATUSES, type Booking, type CloseSnapshot, type OpsService, type User, VAT_OPTIONS, VISA_STATUSES,
} from "@/lib/domain/types";
import {
  canChangeCode, canEditBookingPrice, canEditBookingSales, canEditOps, canEditTravellers, canManageFinance, canRecordPayment, canSeeBooking,
  canOperateBooking, canWriteOpsLog, isOpsTeam, isSalesTeam,
} from "@/lib/rbac";
import { tourRevenue } from "@/lib/domain/finance/reports";
import { notifyAllBooked, notifyFinance, notifyManagers, notifyOps, notifySales, sendNotice } from "@/lib/data/trip-notify";
import { allServicesBooked, describeGuestInfoChanges } from "@/lib/domain/ops";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string };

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
    currency: z.enum(BOOKING_CURRENCIES).optional(),
    fxRate: z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập tỷ giá" }).positive("Tỷ giá phải lớn hơn 0").optional()),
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
  // Tiền tệ giá bán: không gửi lên → giữ như cũ; VND → tỷ giá 1
  v.currency = v.currency ?? b.currency ?? "VND";
  v.fxRate = v.currency === "USD" ? v.fxRate ?? (b.currency === "USD" ? b.fxRate : undefined) : 1;
  if (v.currency === "USD" && !v.fxRate) return { fieldErrors: { fxRate: "Nhập tỷ giá" } };
  // Đã gửi điều hành: sales vẫn sửa được khách / ngày / số khách (điều hành được báo), còn giá bán + ngày chốt thì khoá
  if (!canEditBookingPrice(user, b)) {
    const locked = [
      ...(["landTourVN", "landTourIntl", "airfare"] as const).filter((k) => Number(v[k]) !== Number(b[k] ?? 0)),
      ...(v.currency !== (b.currency ?? "VND") ? (["currency"] as const) : []),
      ...(Number(v.fxRate) !== Number(b.fxRate ?? 1) ? (["fxRate"] as const) : []),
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
  // Hồ sơ khách (qua request của booking): SĐT / email / quốc tịch như sửa request; tên chỉ điền khi hồ sơ trống
  const d = await db();
  const customerId = b.requestId ? d.requests.find((x) => x.id === b.requestId)?.customerId : undefined;
  const cus = customerId ? d.customers.find((c) => c.id === customerId) : undefined;
  const { patch: cusPatch, conflicts } = cus
    ? tripProfilePatch(cus, { name: v.customerName, phone: v.phone, email: v.email, nationality: v.nationality }, d.customers)
    : { patch: {}, conflicts: [] };
  await (await sql()).tx(async (tq) => {
    await updateRow(tq, "booking", b.id, patch);
    if (cus && Object.keys(cusPatch).length) await updateRow(tq, "customer", cus.id, cusPatch);
    // Thêm / đổi sales hỗ trợ → báo người mới
    const sup = patch.supportSalesId as string | null | undefined;
    if (sup && sup !== b.supportSalesId) await sendNotice(tq, b, user.id, [sup], `${user.name} thêm bạn làm sales hỗ trợ booking ${v.code}`, "BOOKING_CHANGED");
  });
  const changed = Object.fromEntries(
    Object.entries(v).filter(([k, val]) => (b as unknown as Record<string, unknown>)[k] !== val).map(([k, val]) => [k, [(b as unknown as Record<string, unknown>)[k] ?? null, val ?? null]]),
  );
  await audit(user.id, "booking", b.id, "update", changed);
  // Đã gửi điều hành: báo người phụ trách (hoặc mọi điều hành nếu chưa phân công) phần thay đổi ảnh hưởng điều tour
  const diff = describeBookingChanges(b as unknown as Record<string, unknown>, v as unknown as Record<string, unknown>);
  if (v.code !== b.code) diff.unshift(`Code ${b.code} → ${v.code}`);
  if (diff.length) await notifyOps(await q(), b, user, `${user.name} sửa booking: ${diff.join(" · ")}`);
  touch(b.id);
  return { ok: true, notice: contactConflictNotice(conflicts) };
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
    // D24: Booking form v1 — điều hành làm theo bản đã gửi
    await sendFormVersion(t, b, user.id, { services: d.services, supplierPayments: d.supplierPayments, quoteLines: d.quoteLines });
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
  const confirmNeeded = !canManageFinance(user);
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
      // D26: sales ghi tiền khách → chờ Kế toán xác nhận tiền về; Kế toán / Quản lý ghi → tính ngay
      ...(confirmNeeded ? { needsConfirm: true } : { confirmedAt: new Date().toISOString(), confirmedById: user.id }),
    });
    if (confirmNeeded) await notifyFinance(t, b, user, `${user.name} báo khách trả ${v.originalAmount.toLocaleString("vi-VN")} ${v.currency} (${b.bookingNo}) — chờ xác nhận tiền về`);
    if (b.status === "PENDING" && v.kind === "DEPOSIT") await updateRow(t, "booking", b.id, { status: "RECEIVED" });
  });
  await audit(user.id, "payment", b.id, "create", { amount: v.originalAmount, currency: v.currency, kind: v.kind });
  touch(b.id);
  return { ok: true };
}

export async function deletePayment(bookingId: string, paymentId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canRecordPayment(user, b)) return;
  const p = (await db()).finTxns.find((x) => x.id === paymentId && x.bookingId === b.id && !x.voidedAt && (x.kind === "CUSTOMER_IN" || x.kind === "CUSTOMER_REFUND"));
  if (!p) return;
  // D26: khoản đã xác nhận tiền về chỉ Kế toán / Quản lý huỷ; sales huỷ được khoản mình báo còn chờ xác nhận
  if (!p.needsConfirm && !canManageFinance(user)) return;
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
  if (b.opsStatus === "COMPLETED") return "Tour đã hoàn tất — điều hành phụ trách / Quản lý mở lại nếu cần sửa";
  return null;
}

export async function saveService(bookingId: string, serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const parsed = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const cat = await dbWithCatalog();
  if (parsed.data.productId && !cat.products.some((x) => x.id === parsed.data.productId)) parsed.data.productId = null;
  // NCC (D22): chọn từ danh sách → tên lưu theo hồ sơ; cần NCC khi gửi yêu cầu / giữ chỗ / xác nhận
  const oldSv = serviceId ? cat.services.find((x) => x.id === serviceId) : undefined;
  // Guide làm / mua hộ: ô NCC gửi `guide:<id danh bạ>` → nối danh bạ guide, không cần hồ sơ NCC
  const guideId = guideIdOf(parsed.data.supplierId);
  const guide = guideId ? cat.resources.find((x) => x.id === guideId && x.kind === "GUIDE") : undefined;
  if (guideId && (!guide || (oldSv?.resourceId !== guide.id && (!guide.active || !GUIDE_PAYEE_CATEGORIES.includes(parsed.data.category))))) return { fieldErrors: { supplierName: "Guide này không chọn được cho loại dịch vụ này" } };
  if (guide) Object.assign(parsed.data, { supplierId: null, supplierName: guide.name });
  const resourceId = guide?.id ?? null;
  const sup = parsed.data.supplierId ? cat.suppliers.find((x) => x.id === parsed.data.supplierId) : undefined;
  if (parsed.data.supplierId && !sup) parsed.data.supplierId = null;
  if (sup) {
    if (!selectableSupplier(sup) && sup.id !== oldSv?.supplierId) return { fieldErrors: { supplierName: `${sup.name} đang ${supplierStatus(sup) === "BLOCKED" ? "bị chặn" : "ngưng dùng"} — chọn NCC khác` } };
    parsed.data.supplierName = sup.name;
  }
  if (!parsed.data.supplierId && needsSupplier({ ...parsed.data, resourceId })) {
    return { fieldErrors: { supplierName: "Chọn NCC trong danh sách (hoặc Tạo NCC nhanh) trước khi chuyển sang tình trạng này" } };
  }
  const query = await q();
  if (serviceId) {
    const exists = (await db()).services.some((x) => x.id === serviceId && x.bookingId === bookingId);
    if (!exists) return { error: "Không tìm thấy dịch vụ" };
    const old = (await db()).services.find((x) => x.id === serviceId)!;
    await updateRow(query, "ops_service", serviceId, {
      ...nullify(parsed.data, ["supplierName", "region", "date", "checkOut", "detail", "bookingRef", "contactInfo", "vat", "note", "holdUntil", "depositDue"]),
      resourceId,
      ...(parsed.data.status === "BOOKED" && old.status !== "BOOKED" ? { confirmedAt: new Date() } : {}),
      ...(parsed.data.status === "REQUESTED" && !old.requestedAt ? { requestedAt: new Date() } : {}),
    });
  } else {
    await insertRow(query, "ops_service", { bookingId, ...parsed.data, resourceId, confirmedAt: parsed.data.status === "BOOKED" ? new Date() : undefined });
    // Dịch vụ chi tiết đầu tiên thay cho dòng tổng chi phí import (tránh tính chi phí 2 lần)
    if (form.get("replaceImportCost") === "on") {
      const removed = await query<{ id: string }>("DELETE FROM app.ops_service WHERE booking_id = $1 AND description = $2 RETURNING id", [bookingId, IMPORT_COST_DESCRIPTION]);
      if (removed.length) await audit(user.id, "ops_service", bookingId, "replace_import_cost", { removed: removed.length });
    }
  }
  await audit(user.id, "ops_service", bookingId, serviceId ? "update" : "create", { description: parsed.data.description, amount: parsed.data.unitPrice * parsed.data.quantity });
  const after = [...cat.services.filter((x) => x.bookingId === bookingId).map((x) => (x.id === serviceId ? { status: parsed.data.status } : x)), ...(serviceId ? [] : [{ status: parsed.data.status }])];
  await serviceStatusNotice(b!, user, serviceId ? cat.services.find((x) => x.id === serviceId)?.status : undefined, parsed.data.status, parsed.data.description, after);
  touch(bookingId);
  return { ok: true };
}

const PatchSchema = z.object({
  status: z.enum(SERVICE_STATUSES),
  quantity: z.number().min(0, "Số lượng không hợp lệ").max(100_000),
  unitPrice: z.number().min(0, "Đơn giá không hợp lệ").max(1e12),
  note: z.string().trim().max(2000).transform((v) => v || null),
  holdUntil: z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  depositDue: z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
}).partial().strict();

/**
 * Sửa ngay trên bảng phiếu điều tour (1 dòng: SL, đơn giá, ghi chú, hạn, tình trạng) hoặc đổi tình trạng nhiều dòng.
 * Dòng chưa gắn NCC / guide thì không chuyển sang tình trạng cần NCC được — bỏ qua dòng đó, trả về tên để báo.
 */
export async function patchServices(bookingId: string, ids: string[], input: z.input<typeof PatchSchema>): Promise<{ error?: string; count?: number; skipped?: string[] }> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const p = PatchSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const patch = p.data;
  if (Object.keys(patch).length === 0) return { count: 0 };
  // Nhiều dòng một lúc chỉ đổi tình trạng — số tiền / ghi chú là của từng dòng
  if (ids.length > 1 && Object.keys(patch).some((k) => k !== "status")) return { error: "Chỉ đổi tình trạng được cho nhiều dòng" };
  const all = (await db()).services.filter((x) => x.bookingId === bookingId);
  const rows = all.filter((x) => ids.includes(x.id));
  if (!rows.length) return { error: "Không tìm thấy dịch vụ" };
  const blocked = rows.filter((x) => patch.status && patch.status !== x.status && !x.supplierId && needsSupplier({ ...x, status: patch.status }));
  const ok = rows.filter((x) => !blocked.includes(x));
  const s = await sql();
  await s.tx(async (t) => {
    for (const x of ok) {
      await updateRow(t, "ops_service", x.id, {
        ...patch,
        ...(patch.status === "BOOKED" && x.status !== "BOOKED" ? { confirmedAt: new Date() } : {}),
        ...(patch.status === "REQUESTED" && !x.requestedAt ? { requestedAt: new Date() } : {}),
      });
    }
  });
  for (const x of ok) await audit(user.id, "ops_service", bookingId, "update", { serviceId: x.id, description: x.description, amount: (patch.unitPrice ?? x.unitPrice) * (patch.quantity ?? x.quantity), ...patch });
  if (patch.status) {
    const status = patch.status;
    const changed = ok.filter((x) => x.status !== status);
    const after = all.map((x) => (ok.includes(x) ? { status } : x));
    // Báo từng dịch vụ hết chỗ / chờ chỗ; "đã đặt xong toàn bộ" chỉ báo 1 lần
    for (const x of status === "BOOKED" ? changed.slice(0, 1) : changed) await serviceStatusNotice(b!, user, x.status, status, x.description, after);
  }
  touch(bookingId);
  return { count: ok.length, skipped: blocked.map((x) => x.description) };
}

/** Nhân 1 dòng dịch vụ: giữ NCC, giá, SL, ghi chú; tình trạng về Chưa đặt. `next` = sang ngày kế tiếp (khách sạn: từ ngày trả phòng, cùng số đêm) */
export async function duplicateService(bookingId: string, serviceId: string, next: boolean): Promise<{ error?: string }> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const s = (await db()).services.find((x) => x.id === serviceId && x.bookingId === bookingId);
  if (!s || isImportCostLine(s)) return { error: "Không nhân được dòng này" };
  const nights = s.date && s.checkOut ? Math.max(1, diffDays(s.date, s.checkOut)) : 0;
  const move = (d?: string) => (d && next ? addDays(d, nights || 1) : d);
  await insertRow(await q(), "ops_service", {
    bookingId, category: s.category, supplierId: s.supplierId, resourceId: s.resourceId, supplierName: s.supplierName, region: s.region, description: s.description,
    detail: s.detail, contactInfo: s.contactInfo, unitPrice: s.unitPrice, quantity: s.quantity, vat: s.vat, note: s.note, productId: s.productId,
    date: move(s.date), checkOut: move(s.checkOut), status: "PENDING",
  });
  await audit(user.id, "ops_service", bookingId, "create", { description: s.description, amount: s.unitPrice * s.quantity, copiedFrom: s.id });
  touch(bookingId);
  return {};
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
  // Chỉ khi 1 dịch vụ có sẵn chuyển sang Đã đặt — tạo mới ở trạng thái Đã đặt thường là đang nhập dần (Hoàn tất tour vẫn báo sales)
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
  await (await q())("DELETE FROM app.ops_service WHERE id = $1 AND booking_id = $2", [serviceId, bookingId]);
  await audit(user.id, "ops_service", bookingId, "delete", { serviceId });
  touch(bookingId);
}

export async function paySupplier(bookingId: string, serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Bạn không có quyền" };
  const sv = (await db()).services.find((s) => s.id === serviceId && s.bookingId === bookingId);
  if (!sv) return { error: "Không tìm thấy dịch vụ" };
  if (missingPayee(sv)) return { error: "Gắn dịch vụ vào NCC / guide trong danh sách trước khi trả (sửa dịch vụ → chọn NCC)" };
  const parsed = z
    .object({ date, amount: z.preprocess(stripThousands, z.coerce.number().positive("Nhập số tiền")), note: opt, method: opt, accountId: fundId })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const d = await db();
  // Không ghi quá phần còn phải trả
  const paidSoFar = d.supplierPayments.filter((x) => x.opsServiceId === sv.id).reduce((t, x) => t + x.amount, 0);
  const left = serviceAmount(sv) - paidSoFar;
  if (parsed.data.amount > left + 0.5) return { fieldErrors: { amount: left > 0.5 ? `Dịch vụ chỉ còn ${Math.round(left).toLocaleString("vi-VN")}đ chưa trả` : "Dịch vụ đã trả đủ" } };
  const unverified = await unverifiedBankSuppliers([sv.supplierId]);
  if (unverified.length && form.get("confirmUnverified") !== "on") return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
  if (parsed.data.accountId && !d.finAccounts.some((x) => x.id === parsed.data.accountId && x.active)) return { error: "Quỹ không hợp lệ" };
  await recordTxn(await q(), { kind: "SUPPLIER_PAY", opsServiceId: serviceId, bookingId, ...parsed.data, createdById: user.id });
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

/** Hoàn tất tour: chụp số liệu, chốt hoa hồng, khoá giá / chi phí — điều hành phụ trách, Ops Manager, Quản lý */
export async function completeOps(bookingId: string): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách / Ops Manager / Quản lý được hoàn tất tour" };
  if (b.opsStatus !== "IN_PROGRESS") return { error: b.opsStatus === "COMPLETED" ? "Tour đã hoàn tất" : "Booking chưa gửi điều hành" };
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
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Hoàn tất tour (${user.name})`, byId: user.id });
    await notifySales(t, b, user, `${user.name} đã hoàn tất tour${snapshot ? " — hoa hồng đã chốt" : ""}`);
    if (b.opsOwnerId && b.opsOwnerId !== user.id) await notifyOps(t, b, user, `${user.name} đã hoàn tất tour`);
  });
  await audit(user.id, "booking", b.id, "ops_completed", { revenue, cost: v.finance.cost, profit: closeSnapshot.profit, snapshot: !!snapshot });
  touch(b.id);
  return { ok: true };
}

/** Mở lại để sửa chi phí → hoa hồng quay về Tạm tính, ghi log, báo quản lý */
export async function reopenOps(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách / Ops Manager / Quản lý được mở lại tour" };
  if (b.opsStatus !== "COMPLETED") return { error: "Tour chưa hoàn tất" };
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { fieldErrors: { reason: "Nhập lý do mở lại" } };
  const hadSnapshot = !!b.commissionSnapshot;
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", opsCompletedAt: null, opsCompletedById: null, commissionSnapshot: null, closeSnapshot: null });
    await insertRow(t, "ops_log", {
      bookingId: b.id,
      date: todayISO(),
      content: `Mở lại tour đã hoàn tất: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}, đã báo Quản lý (${user.name})`,
      byId: user.id,
    });
    const text = `${user.name} mở lại tour đã hoàn tất: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}`;
    await notifyManagers(t, b, user, text);
    if (hadSnapshot) await notifySales(t, b, user, text);
    await notifyOps(t, b, user, text);
  });
  await audit(user.id, "booking", b.id, "ops_reopened", { reason, hadSnapshot });
  touch(b.id);
  return { ok: true };
}
