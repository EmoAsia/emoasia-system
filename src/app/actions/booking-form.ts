"use server";

import { keepNewer, pickOf } from "@/lib/form-merge";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadBookingForm, sendFormVersion } from "@/lib/data/booking-form";
import { citiesData } from "@/lib/data/cities";
import { mainQuoteServices } from "@/lib/data/quote-copy";
import { audit, dbWithCatalog, getBooking, withQuotes } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { txOrError } from "@/lib/data/pay-guard";
import { notifyOps } from "@/lib/data/trip-notify";
import { fmtDate } from "@/lib/domain/dates";
import { SERVICE_REQUEST_CATEGORIES, requestQuantity, timeText } from "@/lib/domain/ops";
import type { Booking, User } from "@/lib/domain/types";
import { canRequestServices, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./bookings";

/**
 * D24 — Booking form: sales sửa dòng nháp (không báo ai); điều hành chỉ nhận khi "Gửi điều hành" (v1) / "Gửi cập nhật" (v2…).
 */

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const optDate = z.string().trim().optional().transform((v) => (v ? v : undefined)).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ");

const ItemSchema = z.object({
  category: z.enum(SERVICE_REQUEST_CATEGORIES, { errorMap: () => ({ message: "Chọn loại dịch vụ" }) }),
  description: z.string().trim().min(2, "Nhập nội dung").max(300),
  region: opt,
  date: optDate,
  checkOut: optDate,
  startTime: opt.refine((v) => timeText(v) !== null, "Giờ dạng 08:30").transform((v) => timeText(v) ?? undefined),
  detail: opt,
  note: opt,
  /** Khách sạn: số phòng; tour ghép / vé: số khách; xe: số xe; guide: số ngày */
  units: z.coerce.number().int("Nhập số nguyên").min(1, "Tối thiểu 1").max(999).optional(),
}).refine((v) => !v.date || !v.checkOut || v.checkOut > v.date, { path: ["checkOut"], message: "Check-out phải sau check-in" });

async function load(id: string): Promise<{ user: User; b?: Booking; error?: string }> {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) return { user, error: "Không tìm thấy booking" };
  if (!canRequestServices(user, b)) return { user, error: "Bạn không có quyền" };
  if (b.status === "CANCELLED") return { user, error: "Booking đã huỷ" };
  if (b.opsStatus === "COMPLETED") return { user, error: "Tour đã hoàn tất — nhờ điều hành phụ trách / Quản lý mở lại nếu cần thêm dịch vụ" };
  return { user, b };
}

/** Thêm / sửa 1 dòng Booking form (dialog) */
export async function saveFormItem(bookingId: string, itemId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b, error } = await load(bookingId);
  if (!b) return { error };
  const parsed = ItemSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const out: Record<string, string> = {};
    for (const i of parsed.error.issues) out[String(i.path[0])] ??= i.message;
    return { fieldErrors: out };
  }
  const { items } = await loadBookingForm(b.id);
  const old = itemId ? items.find((x) => x.id === itemId) : undefined;
  if (itemId && !old) return { error: "Không tìm thấy dòng" };
  const clash = old && keepNewer(form, ItemSchema, parsed.data, pickOf(old, ["description", "region", "date", "checkOut", "detail", "note", ...(form.has("startTime") ? ["startTime" as const] : [])]));
  if (clash) return clash;
  const { units, ...v } = parsed.data;
  if (v.date && (v.date < b.startDate || v.date > b.endDate)) return { fieldErrors: { date: `Ngày nằm ngoài tour (${fmtDate(b.startDate)} – ${fmtDate(b.endDate)})` } };
  const quantity = requestQuantity(v.category, units ?? 1, v.date, v.checkOut);
  const q = (await sql()).query;
  const values = { ...v, quantity, region: v.region ?? null, date: v.date ?? null, checkOut: v.checkOut ?? null, detail: v.detail ?? null, note: v.note ?? null, ...(form.has("startTime") ? { startTime: v.startTime ?? null } : {}) };
  if (itemId) {
    await updateRow(q, "booking_form_item", itemId, { ...values, updatedAt: new Date() });
  } else {
    await insertRow(q, "booking_form_item", { bookingId: b.id, ...v, quantity, sort: Math.max(0, ...items.map((x) => x.sort)) + 1 });
  }
  await audit(user.id, "booking_form", b.id, itemId ? "item_update" : "item_create", { ...v, quantity });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Bỏ dòng: đã có trong bản gửi → giữ lại với nhãn BỎ tới lần gửi sau; chưa gửi → xoá hẳn */
export async function removeFormItem(bookingId: string, itemId: string): Promise<{ error?: string }> {
  const { user, b, error } = await load(bookingId);
  if (!b) return { error };
  const { items, versions } = await loadBookingForm(b.id);
  const it = items.find((x) => x.id === itemId);
  if (!it) return { error: "Không tìm thấy dòng" };
  const q = (await sql()).query;
  const sent = versions.at(-1)?.items.some((x) => x.id === itemId);
  if (sent) await updateRow(q, "booking_form_item", itemId, { removed: true, updatedAt: new Date() });
  else await q("DELETE FROM app.booking_form_item WHERE id = $1", [itemId]);
  await audit(user.id, "booking_form", b.id, "item_remove", { description: it.description });
  revalidatePath("/", "layout");
  return {};
}

/** Lấy lại dòng đã bỏ (chưa gửi) */
export async function restoreFormItem(bookingId: string, itemId: string): Promise<{ error?: string }> {
  const { b, error } = await load(bookingId);
  if (!b) return { error };
  await (await sql()).query("UPDATE app.booking_form_item SET removed = false, updated_at = now() WHERE id = $1 AND booking_id = $2", [itemId, b.id]);
  revalidatePath("/", "layout");
  return {};
}

/** Ghi chú chung cho điều hành (tự lưu khi rời ô) */
export async function saveFormNote(bookingId: string, note: string): Promise<{ error?: string }> {
  const { b, error } = await load(bookingId);
  if (!b) return { error };
  const v = note.trim().slice(0, 4000);
  if ((b.formNote ?? "") === v) return {};
  await updateRow((await sql()).query, "booking", b.id, { formNote: v || null });
  revalidatePath("/", "layout");
  return {};
}

/** Gửi cập nhật: chụp bản mới (v2, v3…), áp lên Phiếu điều tour, báo điều hành */
export async function sendFormUpdate(bookingId: string): Promise<{ error?: string; version?: number }> {
  const { user, b, error } = await load(bookingId);
  if (!b) return { error };
  if (b.opsStatus === "NOT_SENT") return { error: "Chưa gửi điều hành — dùng nút Gửi điều hành" };
  const fill = mainQuoteServices(await withQuotes(await dbWithCatalog(), [b.acceptedQuoteId]), b, await citiesData());
  let out: { version: number; summary: string } | undefined;
  const res = await txOrError(await sql(), async (t) => {
    const r = await sendFormVersion(t, b.id, user.id, fill, false);
    out = { version: r.version, summary: r.summary };
    await notifyOps(t, b, user, `${user.name} gửi Booking form v${r.version}: ${r.summary}`);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking_form", b.id, "send", out);
  revalidatePath("/", "layout");
  return { version: out?.version };
}
