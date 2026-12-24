"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { addDays, diffDays, todayISO } from "@/lib/domain/dates";
import { shiftForm } from "@/lib/data/booking-form";
import { RESOURCE_KINDS, activeAssignments, conflictsFor, needsReconfirm, shiftDates } from "@/lib/domain/resources";
import { canEditOps, canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");
const opt = z.string().trim().max(500).transform((v) => v || null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const errors = (e: z.ZodError) => ({ fieldErrors: Object.fromEntries(e.issues.map((i) => [String(i.path[0]), i.message])) });

const ResourceSchema = z.object({
  kind: z.enum(RESOURCE_KINDS),
  name: z.string().trim().min(2, "Nhập tên").max(120),
  phone: opt, region: opt, languages: opt, vehicle: opt, note: opt,
  dailyRate: z.union([z.literal("").transform(() => null), z.coerce.number().min(0)]),
  active: z.enum(["on"]).optional(),
});

/** Danh bạ guide / tài xế (điều hành) */
export async function saveResource(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canEditOps(user)) return { error: "Chỉ điều hành được sửa danh bạ guide / tài xế" };
  const raw = Object.fromEntries(form);
  const p = ResourceSchema.safeParse({ ...raw, dailyRate: String(raw.dailyRate ?? "").replace(/[.,\s]/g, "") });
  if (!p.success) return errors(p.error);
  const v = { ...p.data, active: p.data.active === "on" };
  const q = (await sql()).query;
  if (id) {
    if (!(await db()).resources.some((r) => r.id === id)) return { error: "Không tìm thấy" };
    await updateRow(q, "resource", id, v);
  } else {
    await insertRow(q, "resource", v);
  }
  touch();
  return { ok: true };
}

const AssignSchema = z.object({ resourceId: z.string().uuid("Chọn người"), dateFrom: date, dateTo: date, note: opt })
  .refine((v) => v.dateTo >= v.dateFrom, { path: ["dateTo"], message: "Đến ngày phải sau Từ ngày" });

/**
 * Phân công guide / tài xế cho booking. Trùng lịch vẫn cho lưu (đôi khi cố ý, vd. 2 đoàn ghép)
 * nhưng trả về cảnh báo để điều hành thấy ngay.
 */
export async function assignResource(bookingId: string, _: ActionState, form: FormData): Promise<ActionState & { warning?: string }> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách được phân công" };
  const p = AssignSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const d = await db();
  const r = d.resources.find((x) => x.id === p.data.resourceId);
  if (!r) return { fieldErrors: { resourceId: "Không tìm thấy người này" } };
  const q = (await sql()).query;
  // Đã phân công đúng người, đúng ngày này rồi → không tạo bản trùng (chỉ thêm dòng Guide nếu có tick)
  const same = d.assignments.some((x) => x.bookingId === bookingId && x.resourceId === r.id && x.dateFrom === p.data.dateFrom && x.dateTo === p.data.dateTo);
  if (!same) {
    await insertRow(q, "resource_assignment", { ...p.data, bookingId, createdById: user.id });
    await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: `Phân công ${r.kind === "GUIDE" ? "guide" : "tài xế"} ${r.name} (${p.data.dateFrom.split("-").reverse().join("/")} – ${p.data.dateTo.split("-").reverse().join("/")})`, byId: user.id });
  }
  // Nhập guide một lần: tạo luôn dòng Guide ở phiếu điều tour để trả tiền
  let serviceNote: string | undefined;
  if (form.get("addService") === "on" && r.kind === "GUIDE") {
    if (b.opsStatus !== "IN_PROGRESS") serviceNote = "Chưa thêm dòng Guide vào phiếu vì phiếu điều tour không ở trạng thái đang điều";
    else {
      const rate = Number(String(form.get("rate") ?? "").replace(/\D/g, "")) || 0;
      const quantity = diffDays(p.data.dateFrom, p.data.dateTo) + 1;
      await insertRow(q, "ops_service", { bookingId, category: "GUIDE", description: `Guide ${r.name}`, detail: r.languages, date: p.data.dateFrom, resourceId: r.id, supplierName: r.name, contactInfo: r.phone, unitPrice: rate, quantity, status: "PENDING" });
      await audit(user.id, "ops_service", bookingId, "create", { description: `Guide ${r.name}`, amount: rate * quantity, fromAssignment: true });
    }
  }
  const clash = conflictsFor({ ...p.data, id: "" }, activeAssignments(d)).filter((x) => x.bookingId !== bookingId);
  touch();
  if (clash.length) {
    const codes = clash.map((x) => d.bookings.find((y) => y.id === x.bookingId)?.code ?? "?").join(", ");
    return { ok: true, warning: [`${r.name} đã được phân công trùng ngày ở: ${codes}`, serviceNote].filter(Boolean).join(". ") };
  }
  return { ok: true, warning: serviceNote };
}

export async function removeAssignment(bookingId: string, id: string) {
  const user = await requireUser();
  const bk = await getBooking(bookingId);
  if (!bk || !canOperateBooking(user, bk)) return { error: "Chỉ điều hành phụ trách được phân công" };
  const d = await db();
  const a = d.assignments.find((x) => x.id === id && x.bookingId === bookingId);
  if (!a) return { error: "Không tìm thấy" };
  const r = d.resources.find((x) => x.id === a.resourceId);
  await (await sql()).query("DELETE FROM app.resource_assignment WHERE id = $1", [id]);
  await insertRow((await sql()).query, "ops_log", { bookingId, date: todayISO(), content: `Bỏ phân công ${r?.name ?? ""}`, byId: user.id });
  touch();
  return { ok: true };
}

/**
 * Dời cả tour sang ngày đến mới: booking, mọi dịch vụ (ngày, trả phòng, giữ chỗ, hạn cọc), phân công guide/tài xế
 * và đợt thu "còn lại" đúng ngày đến cũ đều dời theo. Dịch vụ đã gửi / đã xác nhận chuyển về "Chưa đặt" để gửi lại NCC.
 */
export async function shiftTour(bookingId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách / quản lý được dời ngày tour" };
  if (b.opsStatus === "COMPLETED") return { error: "Tour đã hoàn tất — điều hành phụ trách / Quản lý mở lại trước khi dời ngày" };
  const p = z.object({ newStart: date }).safeParse(Object.fromEntries(form));
  if (!p.success) return errors(p.error);
  const delta = diffDays(b.startDate, p.data.newStart);
  if (delta === 0) return { fieldErrors: { newStart: "Ngày mới trùng ngày cũ" } };
  const d = await db();
  const services = d.services.filter((x) => x.bookingId === bookingId);
  let reconfirm = 0;
  const s = await sql();
  await s.tx(async (q) => {
    await updateRow(q, "booking", bookingId, { startDate: p.data.newStart, endDate: addDays(b.endDate, delta), finalConfirmationAt: null });
    for (const sv of services) {
      const patch: Record<string, unknown> = shiftDates(sv as unknown as Record<string, unknown>, ["date", "checkOut", "holdUntil", "depositDue"], delta);
      if (sv.status !== "CANCELLED" && !sv.selfBooked && needsReconfirm(sv)) {
        patch.status = "PENDING";
        patch.confirmedAt = null;
        patch.supplierNote = `Dời ngày ${delta > 0 ? "+" : ""}${delta} ngày — cần xác nhận lại${sv.bookingRef ? ` (mã cũ ${sv.bookingRef})` : ""}`;
        reconfirm++;
      }
      // Thay đổi đang chờ xử lý với NCC (Cần đổi) cũng theo ngày mới — không thì bấm "Đã đổi" kéo dòng về ngày cũ
      if (sv.pendingDetail) patch.pendingDetail = JSON.stringify({ ...sv.pendingDetail, ...shiftDates(sv.pendingDetail as Record<string, unknown>, ["date", "checkOut"], delta) });
      await updateRow(q, "ops_service", sv.id, patch);
    }
    await shiftForm(q, bookingId, delta);
    for (const a of d.assignments.filter((x) => x.bookingId === bookingId)) {
      await updateRow(q, "resource_assignment", a.id, { dateFrom: addDays(a.dateFrom, delta), dateTo: addDays(a.dateTo, delta) });
    }
    // Đợt thanh toán ghi đúng ngày đến cũ → theo ngày đến mới (đợt để trống ngày đã tự theo ngày đến)
    for (const inv of d.customerInvoices.filter((x) => x.bookingId === bookingId && x.installments.some((i) => i.dueDate === b.startDate))) {
      const installments = inv.installments.map((i) => (i.dueDate === b.startDate ? { ...i, dueDate: p.data.newStart } : i));
      await updateRow(q, "customer_invoice", inv.id, { installments: JSON.stringify(installments) });
    }
    const text = `Dời tour ${delta > 0 ? "+" : ""}${delta} ngày: ${b.startDate.split("-").reverse().join("/")} → ${p.data.newStart.split("-").reverse().join("/")}; ${reconfirm} dịch vụ cần xác nhận lại với NCC`;
    await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: text, byId: user.id });
    if (b.salesId !== user.id) await insertRow(q, "notification", { userId: b.salesId, actorId: user.id, kind: "BOOKING_CHANGED", bookingId, requestId: b.requestId, text });
  });
  await audit(user.id, "booking", bookingId, "shift", { from: b.startDate, to: p.data.newStart, delta, reconfirm });
  touch();
  return { ok: true };
}

/** Popup ở Bookings › Calendar (docs/UX-PLAN.md 2.2): lưu trú, xe, guide / tài xế, tình trạng đặt + dữ liệu để phân công tại chỗ */
export async function calendarTour(bookingId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b)) return null;
  const d = await db();
  const live = d.services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED").sort((a, c) => (a.date ?? "").localeCompare(c.date ?? ""));
  const svc = (s: (typeof live)[number]) => ({ date: s.date, checkOut: s.checkOut, name: s.supplierName ?? s.description, desc: s.description, status: s.status, statusLabel: SERVICE_STATUS_LABEL[s.status] });
  const people = new Map(d.resources.map((r) => [r.id, r]));
  const canAssign = canOperateBooking(user, b) && b.opsStatus !== "COMPLETED";
  return {
    id: b.id, code: b.code, bookingNo: b.bookingNo, customer: b.customerName, start: b.startDate, end: b.endDate, pax: b.adults + b.children,
    hotels: live.filter((s) => s.category === "HOTEL").map(svc),
    transport: live.filter((s) => s.category === "TRANSPORT").map(svc),
    booked: live.filter((s) => s.status === "BOOKED").length,
    total: live.length,
    crew: d.assignments.filter((a) => a.bookingId === b.id).sort((a, c) => a.dateFrom.localeCompare(c.dateFrom))
      .map((a) => ({ id: a.id, name: people.get(a.resourceId)?.name ?? "?", kind: people.get(a.resourceId)?.kind ?? "GUIDE", from: a.dateFrom, to: a.dateTo, note: a.note })),
    canAssign,
    assign: canAssign ? {
      resources: d.resources.filter((r) => r.active),
      assignments: activeAssignments(d),
      codes: Object.fromEntries(d.bookings.map((x) => [x.id, x.code ?? x.bookingNo])),
    } : undefined,
  };
}
