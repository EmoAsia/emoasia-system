"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { moveGuideAssignment, type GuideRow } from "@/lib/data/guide-assign";
import { cancelServiceTx } from "@/lib/data/ops-cancel";
import { PayError, guardedServiceUpdate, lockServices, txOrError } from "@/lib/data/pay-guard";
import { audit, db, getBooking } from "@/lib/data/repo";
import { resolvePayee, samePayee, stillOperating } from "@/lib/data/ops-sheet";
import { sql, type Query } from "@/lib/data/sql";
import { notifySales } from "@/lib/data/trip-notify";
import { CLEARED_PAYEE, FORM_FIELDS, otherService, type PendingDetail } from "@/lib/domain/booking-form";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { needsSupplier } from "@/lib/domain/suppliers";
import { SERVICE_STATUSES } from "@/lib/domain/types";
import { canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D24 — dòng Phiếu điều tour đã đặt NCC bị bản Booking form mới đổi / bỏ:
 * điều hành làm việc với NCC rồi bấm "Đã đổi" (áp giá trị mới) / "Đã huỷ" (kèm phí huỷ nếu có → dòng CANCELLATION).
 */
async function load(bookingId: string, serviceId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b) || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" } as const;
  if (b.opsStatus !== "IN_PROGRESS") return { error: "Booking không ở trạng thái đang điều" } as const;
  const d = await db();
  const s = d.services.find((x) => x.id === serviceId && x.bookingId === b.id);
  if (!s) return { error: "Không tìm thấy dịch vụ" } as const;
  return { user, b, s };
}

/** Khoá dòng rồi xem còn đang chờ `action` không — bấm đúp / hai người cùng bấm thì chỉ lần đầu có hiệu lực */
async function stillPending(q: Query, serviceId: string, action: "CHANGE" | "CANCEL", detail?: unknown): Promise<boolean> {
  await lockServices(q, [serviceId]);
  const [r] = await q<{ a: string | null; d: unknown }>("SELECT pending_action a, pending_detail d FROM app.ops_service WHERE id = $1", [serviceId]);
  // Sales vừa gửi bản mới hơn → nội dung cần đổi đã khác bản đang hiện, không áp bản cũ
  return r?.a === action && (detail === undefined || JSON.stringify(r.d ?? null) === JSON.stringify(detail ?? null));
}
const DONE_ALREADY = "Dòng này vừa được người khác xử lý — tải lại trang";

const ChangeSchema = z.object({
  /** id hồ sơ NCC hoặc guide:<id danh bạ> */
  payee: z.string().max(100).optional(),
  unitPrice: z.number().min(0, "Đơn giá không hợp lệ").max(1e12).optional(),
  bookingRef: z.string().trim().max(200).optional(),
  status: z.enum(SERVICE_STATUSES).exclude(["CANCELLED"]).optional(),
});

/**
 * "Đã đổi": áp giá trị mới của Booking form + NCC, giá, mã đặt chỗ, tình trạng sau khi làm việc với NCC.
 * Đổi hẳn sang dịch vụ khác (loại / tên) thì không giữ gì của NCC cũ: không nhập thì để trống, về Chưa đặt.
 */
export async function resolveChange(bookingId: string, serviceId: string, input: z.input<typeof ChangeSchema> = {}): Promise<{ error?: string; notice?: string }> {
  const r = await load(bookingId, serviceId);
  if ("error" in r) return { error: r.error };
  const { user, b, s } = r;
  if (s.pendingAction !== "CHANGE") return { error: "Dòng này không cần đổi" };
  const p = ChangeSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const detail = (s.pendingDetail ?? {}) as PendingDetail;
  const form = Object.fromEntries(FORM_FIELDS.filter((k) => k in detail).map((k) => [k, detail[k] ?? null]));
  const other = otherService(s, detail);
  const category = detail.category ?? s.category;
  const payee = p.data.payee ? resolvePayee(await db(), p.data.payee, category, other ? undefined : s) : undefined;
  if (p.data.payee && !payee) return { error: "Không tìm thấy nhà cung cấp" };
  if (payee && "error" in payee) return payee;
  const who = payee ?? (other ? { supplierId: null, resourceId: null } : { supplierId: s.supplierId ?? null, resourceId: s.resourceId ?? null });
  const moved = !samePayee(s, who);
  const status = p.data.status ?? (other || moved ? "PENDING" : s.status);
  if (!who.supplierId && needsSupplier({ category, status, description: detail.description ?? s.description, resourceId: who.resourceId, selfBooked: s.selfBooked })) return { error: "Chọn NCC / guide trước khi chuyển sang tình trạng này" };
  const patch = {
    ...(other || moved ? CLEARED_PAYEE : {}),
    // Đổi NCC cho đúng dịch vụ đó: dịch vụ danh mục + giá đang có vẫn dùng làm giá tạm
    ...(moved && !other ? { productId: s.productId ?? null, unitPrice: s.unitPrice } : {}),
    ...form,
    ...(payee ? { supplierId: payee.supplierId, resourceId: payee.resourceId, supplierName: payee.supplierName, ...(moved || other ? { contactInfo: payee.contact ?? null } : {}) } : {}),
    ...(p.data.unitPrice !== undefined && !s.selfBooked ? { unitPrice: p.data.unitPrice } : {}),
    ...(p.data.bookingRef !== undefined ? { bookingRef: p.data.bookingRef || null } : {}),
    status, reconfirmedAt: null, pendingAction: null, pendingDetail: null,
    ...(status === "BOOKED" ? { confirmedAt: new Date() } : {}),
    ...(status === "REQUESTED" && (moved || !s.requestedAt) ? { requestedAt: new Date() } : {}),
  };
  const name = detail.description ?? s.description;
  const res = await txOrError(await sql(), async (q) => {
    await stillOperating(q, b.id);
    if (!(await stillPending(q, s.id, "CHANGE", s.pendingDetail ?? null))) throw new PayError(DONE_ALREADY);
    await guardedServiceUpdate(q, s.id, patch);
    const notice = await moveGuideAssignment(q, { bookingId: b.id, userId: user.id }, s.id, s, { ...s, ...(patch as Partial<GuideRow>) });
    await notifySales(q, b, user, `${user.name} đã đổi với NCC: ${other ? `${s.description} → ${name}` : name}${status === "BOOKED" ? "" : ` · ${SERVICE_STATUS_LABEL[status].toLowerCase()}`}`);
    return notice;
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "ops_service", b.id, "pending_changed", { serviceId: s.id, ...form, ...p.data });
  revalidatePath("/", "layout");
  return { notice: res.value };
}

/** Huỷ booking: NCC đã huỷ hết → bấm một lần thay vì từng dòng, mỗi dòng kèm phí huỷ đã xem ở hộp xác nhận */
export async function resolveCancels(bookingId: string, items: { id: string; fee: number }[]): Promise<{ error?: string; count?: number }> {
  await requireUser();
  let count = 0;
  for (const { id, fee } of items.slice(0, 200)) {
    const r = await resolveCancel(bookingId, id, fee);
    if (r.error && r.error !== DONE_ALREADY) return count ? { error: `Đã huỷ ${count} dịch vụ, dừng lại: ${r.error}` } : r;
    if (!r.error) count++;
  }
  return { count };
}

/** `refund`: đã trả nhiều hơn phí huỷ → số NCC phải hoàn (ghi ở mục NCC phải hoàn của Chi) */
export async function resolveCancel(bookingId: string, serviceId: string, fee: number): Promise<{ error?: string; refund?: number }> {
  const r = await load(bookingId, serviceId);
  if ("error" in r) return { error: r.error };
  const { user, b, s } = r;
  if (s.pendingAction !== "CANCEL") return { error: "Dòng này không cần huỷ" };
  const res = await txOrError(await sql(), async (q) => ((await stillPending(q, s.id, "CANCEL")) ? cancelServiceTx(q, b, user, s, Number(fee)) : undefined));
  if ("error" in res) return { error: res.error };
  const refund = res.value;
  if (refund === undefined) return { error: DONE_ALREADY };
  await audit(user.id, "ops_service", b.id, "pending_cancelled", { serviceId: s.id, fee, refund });
  revalidatePath("/", "layout");
  return { refund };
}
