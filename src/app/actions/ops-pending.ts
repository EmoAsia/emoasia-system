"use server";

import { revalidatePath } from "next/cache";
import { moveGuideAssignment, type GuideRow } from "@/lib/data/guide-assign";
import { cancelServiceTx } from "@/lib/data/ops-cancel";
import { guardedServiceUpdate, lockServices, txOrError } from "@/lib/data/pay-guard";
import { audit, db, getBooking } from "@/lib/data/repo";
import { sql, type Query } from "@/lib/data/sql";
import { notifySales } from "@/lib/data/trip-notify";
import { FORM_FIELDS, type PendingDetail } from "@/lib/domain/booking-form";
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

export async function resolveChange(bookingId: string, serviceId: string): Promise<{ error?: string; notice?: string }> {
  const r = await load(bookingId, serviceId);
  if ("error" in r) return { error: r.error };
  const { user, b, s } = r;
  if (s.pendingAction !== "CHANGE") return { error: "Dòng này không cần đổi" };
  const detail = (s.pendingDetail ?? {}) as PendingDetail;
  const patch = Object.fromEntries(FORM_FIELDS.filter((k) => k in detail).map((k) => [k, detail[k] ?? null]));
  let notice: string | undefined;
  const res = await txOrError(await sql(), async (q) => {
    if (!(await stillPending(q, s.id, "CHANGE", s.pendingDetail ?? null))) return false;
    await guardedServiceUpdate(q, s.id, { ...patch, pendingAction: null, pendingDetail: null });
    notice = await moveGuideAssignment(q, { bookingId: b.id, userId: user.id }, s.id, s, { ...s, ...(patch as Partial<GuideRow>) });
    await notifySales(q, b, user, `${user.name} đã đổi với NCC: ${s.description}`);
    return true;
  });
  if ("error" in res) return { error: res.error };
  if (!res.value) return { error: DONE_ALREADY };
  await audit(user.id, "ops_service", b.id, "pending_changed", { serviceId: s.id, ...patch });
  revalidatePath("/", "layout");
  return { notice };
}

/** Huỷ booking: NCC đồng ý huỷ hết, không mất phí → bấm một lần thay vì từng dòng */
export async function resolveCancels(bookingId: string, serviceIds: string[]): Promise<{ error?: string; count?: number }> {
  await requireUser();
  let count = 0;
  for (const id of serviceIds.slice(0, 200)) {
    const r = await resolveCancel(bookingId, id, 0);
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
