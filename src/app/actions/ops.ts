"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { fromRow, insertRow, updateRow } from "@/lib/data/rows";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { supplierExtras } from "@/lib/data/suppliers";
import { bookingContact, guideIdOf, selectableSupplier, supplierKey as nameKey } from "@/lib/domain/suppliers";
import { REPLY_TO_STATUS, SUPPLIER_REPLIES, allServicesBooked, askedKey, canRequestSupplier, groupBySupplier, supplierRequestMessage } from "@/lib/domain/ops";
import { rowsOf } from "@/lib/data/core-cache";
import { notifyAllBooked, notifyOps, notifySales, opsRecipients, sendNotice } from "@/lib/data/trip-notify";
import { newShareToken } from "@/lib/domain/program";
import type { Booking, OpsService, User } from "@/lib/domain/types";
import { canMarkFinalConfirmation, canOperateBooking, isOpsTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");

function guard(user: User, b?: Booking): string | null {
  if (!b) return "Không tìm thấy booking";
  if (!canOperateBooking(user, b)) return "Chỉ điều hành phụ trách được làm việc này";
  if (b.status === "CANCELLED") return "Booking đã huỷ";
  if (b.opsStatus === "NOT_SENT") return "Sales chưa gửi booking cho điều hành";
  if (b.opsStatus === "COMPLETED") return "Tour đã hoàn tất — điều hành phụ trách / Quản lý mở lại nếu cần sửa";
  return null;
}

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Tạo yêu cầu đặt dịch vụ cho 1 nhà cung cấp (các dịch vụ còn mở của NCC đó trong booking).
 * Trả về tin nhắn soạn sẵn + link xác nhận cho NCC; dịch vụ chuyển "Đã gửi yêu cầu".
 */
export async function createSupplierRequest(bookingId: string, supplierKey: string): Promise<{ error?: string; message?: string; link?: string; phone?: string; email?: string; requestId?: string }> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  const err = guard(user, b);
  if (err) return { error: err };
  const d = await db();
  const own = rowsOf(d.services, "bookingId", bookingId);
  const group = groupBySupplier(own.filter(canRequestSupplier)).find((g) => g.key === supplierKey);
  if (!group || group.services.length === 0) {
    const wait = groupBySupplier(own.filter((s) => s.pendingAction === "CHANGE")).some((g) => g.key === supplierKey);
    return { error: wait ? "Dịch vụ đang Cần đổi, bấm Đã đổi trước rồi gửi lại" : "Không còn dịch vụ nào cần gửi cho nhà cung cấp này" };
  }
  if (guideIdOf(group.key)) return { error: "Guide không nhận yêu cầu đặt — gửi link Phiếu guide" };
  const sup = group.supplierId ? d.suppliers.find((x) => x.id === group.supplierId) : d.suppliers.find((x) => nameKey(x.name) === nameKey(group.supplierName));
  // D22: chỉ gửi yêu cầu cho NCC có hồ sơ (tên gõ tay trùng hồ sơ → tự gắn luôn)
  if (!sup) return { error: `“${group.supplierName}” chưa có hồ sơ NCC — sửa dịch vụ, chọn NCC trong danh sách hoặc Tạo NCC nhanh` };
  if (!selectableSupplier(sup)) return { error: `${sup.name} đang ngưng dùng / bị chặn` };
  const ex = await supplierExtras();
  const contact = bookingContact(ex.contactsOf.get(sup.id) ?? []);
  const token = newShareToken((n) => randomBytes(n));
  const link = `${await origin()}/s/${token}`;
  const travellers = rowsOf(d.travellers, "bookingId", bookingId);
  const message = supplierRequestMessage({ booking: b!, services: group.services, travellers, trip: { flights: rowsOf(d.flights, "bookingId", bookingId), services: own, travellers }, operator: { name: user.name, phone: user.whatsapp }, link });
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    const rid = await insertRow(q, "supplier_request", { bookingId, supplierId: sup.id, supplierName: group.supplierName, token, message, createdById: user.id });
    // NCC vừa xác nhận qua link cũ, hoặc người khác vừa sửa dòng: không kéo tình trạng về Đã gửi yêu cầu
    const now = new Map((await q<{ id: string; status: string }>("SELECT id, status FROM app.ops_service WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [group.services.map((x) => x.id)])).map((x) => [x.id, x.status]));
    if (group.services.some((x) => now.get(x.id) !== x.status)) throw new PayError("Dịch vụ vừa được cập nhật, tải lại trang rồi gửi");
    for (const sv of group.services) {
      await updateRow(q, "ops_service", sv.id, { status: "REQUESTED", requestedAt: new Date(), supplierRequestId: rid, supplierId: sup.id, supplierName: sup.name });
    }
    await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: `Gửi yêu cầu đặt ${group.services.length} dịch vụ cho ${group.supplierName}`, byId: user.id });
    return rid;
  });
  if ("error" in res) return { error: res.error };
  const requestId = res.value;
  touch();
  return { message, link, phone: contact?.whatsapp || contact?.phone || sup.phone, email: contact?.email || sup.email, requestId };
}

/** Gán điều hành phụ trách booking */
export async function setOpsOwner(bookingId: string, ownerId: string | null) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  const d = await db();
  const owner = ownerId ? d.users.find((u) => u.id === ownerId) : undefined;
  if (ownerId && (!owner || !isOpsTeam(owner))) return { error: "Người này không thuộc team Ops" };
  const q = (await sql()).query;
  await updateRow(q, "booking", bookingId, { opsOwnerId: ownerId });
  if (owner && owner.id !== user.id && owner.id !== b.opsOwnerId) {
    await insertRow(q, "notification", {
      userId: owner.id, actorId: user.id, kind: "OPS_ASSIGNED", bookingId: b.id, requestId: b.requestId,
      text: `${user.name} giao bạn điều hành ${b.code} — ${b.customerName}, khởi hành ${b.startDate.split("-").reverse().join("/")}`,
    });
  }
  await audit(user.id, "booking", bookingId, "ops_owner", { to: owner?.name ?? null });
  touch();
  return { ok: true };
}

/** Sales đánh dấu đã gửi xác nhận cuối cho khách (hoặc bỏ đánh dấu) — điều hành không liên hệ khách nên không đánh dấu */
export async function setFinalConfirmation(bookingId: string, sent: boolean) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canMarkFinalConfirmation(user, b)) return { error: "Chỉ sales của booking (hoặc Quản lý) đánh dấu đã gửi xác nhận cuối" };
  const q = (await sql()).query;
  await updateRow(q, "booking", bookingId, { finalConfirmationAt: sent ? new Date() : null });
  await audit(user.id, "booking", bookingId, "final_confirmation", { sent });
  await notifyOps(q, b, user, sent ? `${user.name} đã gửi xác nhận cuối cho khách` : `${user.name} bỏ đánh dấu đã gửi xác nhận cuối`);
  touch();
  return { ok: true };
}

// ---------------- Link cho nhà cung cấp (không cần đăng nhập) ----------------

const ReplySchema = z
  .object({
    token: z.string().regex(/^[a-zA-Z2-9]{24}$/),
    serviceId: z.string().uuid(),
    reply: z.enum(SUPPLIER_REPLIES),
    bookingRef: z.string().trim().max(100).optional(),
    holdUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
    note: z.string().trim().max(1000).optional(),
    by: z.string().trim().max(120).optional(),
    /** Dòng xe: nhà xe tự điền lái xe, SĐT, biển số */
    driverInfo: z.string().trim().max(200).optional(),
    /** Nội dung dịch vụ lúc NCC mở trang (`askedKey`) */
    seen: z.string().max(2000).optional(),
  })
  .refine((v) => v.reply !== "HOLD" || !!v.holdUntil, { message: "Vui lòng chọn ngày giữ chỗ đến", path: ["holdUntil"] });

/** NCC trả lời 1 dịch vụ trong yêu cầu: xác nhận (kèm mã) / giữ chỗ đến ngày / chờ chỗ / từ chối */
export async function supplierRespond(input: z.input<typeof ReplySchema>): Promise<{ ok?: boolean; error?: string }> {
  const p = ReplySchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const v = p.data;
  const d = await db();
  const req = d.supplierRequests.find((x) => x.token === v.token);
  if (!req) return { error: "Link không còn hiệu lực. Vui lòng liên hệ EmoAsia Travel." };
  const sv = d.services.find((x) => x.id === v.serviceId && x.supplierRequestId === req.id);
  if (!sv || (req.supplierId && sv.supplierId !== req.supplierId)) return { error: "Dịch vụ không thuộc yêu cầu này" };
  const b = d.bookings.find((x) => x.id === req.bookingId);
  if (!b || b.status === "CANCELLED" || sv.status === "CANCELLED") return { error: "Dịch vụ này đã huỷ — anh/chị không cần xác nhận nữa." };
  if (b.opsStatus === "COMPLETED") return { error: "Đoàn đã chốt — vui lòng liên hệ điều hành nếu cần thay đổi." };
  if (sv.pendingAction) return { error: sv.pendingAction === "CANCEL" ? "Dịch vụ này đang huỷ, vui lòng liên hệ điều hành." : "Dịch vụ này đang đổi nội dung, điều hành sẽ gửi lại yêu cầu mới." };
  if (v.reply === "HOLD" && v.holdUntil! < todayISO()) return { error: "Ngày giữ chỗ phải từ hôm nay trở đi" };
  const status = REPLY_TO_STATUS[v.reply];
  const s = await sql();
  const label = { CONFIRM: sv.status === "BOOKED" ? "bổ sung xác nhận" : "xác nhận", HOLD: `giữ chỗ đến ${v.holdUntil?.split("-").reverse().join("/")}`, WAITLIST: "báo chờ chỗ", DECLINE: "từ chối / hết chỗ" }[v.reply];
  const res = await txOrError(s, async (q) => {
    const [row] = await q("SELECT * FROM app.ops_service WHERE id = $1 AND supplier_request_id = $2 FOR UPDATE", [sv.id, req.id]);
    const cur = row && fromRow<OpsService>(row);
    if (!cur || cur.status !== sv.status) throw new PayError("Yêu cầu vừa được cập nhật — vui lòng tải lại trang");
    if (v.seen !== undefined && v.seen !== askedKey(cur)) throw new PayError("Ngày hoặc số lượng vừa đổi — anh/chị tải lại trang, xem lại rồi trả lời giúp em");
    const now = { status: cur.status, ref: cur.bookingRef ?? null, note: cur.supplierNote ?? null };
    const booked = now.status === "BOOKED";
    // Đã xác nhận (có thể đã trả tiền, đã báo khách): link chỉ nhận thêm mã / ghi chú, muốn đổi thì gọi điều hành
    if (booked && v.reply !== "CONFIRM") throw new PayError("Dịch vụ đã xác nhận — vui lòng liên hệ điều hành nếu có thay đổi");
    const driver = sv.category === "TRANSPORT" && v.reply === "CONFIRM" && v.driverInfo && v.driverInfo !== sv.driverInfo ? v.driverInfo : undefined;
    if (booked && !driver && (!v.bookingRef || v.bookingRef === now.ref) && (!v.note || v.note === now.note)) return;
    await updateRow(q, "ops_service", sv.id, {
      status,
      bookingRef: v.reply === "CONFIRM" && v.bookingRef ? v.bookingRef : sv.bookingRef ?? null,
      holdUntil: v.reply === "HOLD" ? v.holdUntil : null,
      ...(booked ? {} : { confirmedAt: v.reply === "CONFIRM" ? new Date() : null }),
      supplierNote: v.note || (booked ? now.note : null),
      // Nhà xe đã cử lái = đã nhận lịch
      ...(driver ? { driverInfo: driver, reconfirmedAt: new Date() } : {}),
    });
    await q("UPDATE app.supplier_request SET responded_at = now() WHERE id = $1", [req.id]);
    const what = `${sv.description}${v.reply === "CONFIRM" && v.bookingRef ? ` · mã ${v.bookingRef}` : ""}${driver ? ` · lái xe ${driver}` : ""}${v.note ? ` · “${v.note}”` : ""}`;
    await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `${req.supplierName}${v.by ? ` (${v.by})` : ""} ${label}: ${what}` });
    // Báo điều hành phụ trách; chưa phân công thì báo người gửi yêu cầu; cả hai đã khoá tài khoản → người phân công được
    const owner = [b.opsOwnerId, req.createdById].find((id) => id && d.users.some((u) => u.id === id && u.active));
    // NCC trả lời lần lượt nhiều dòng: gom thành 1 tin mỗi kiểu trả lời
    await sendNotice(q, b, undefined, owner ? [owner] : await opsRecipients(q, b), what, "SUPPLIER_REPLY", `${req.supplierName} ${label}`);
    // Báo sales: hết chỗ / chờ chỗ (báo khách phương án thay thế) và khi đã đặt xong toàn bộ (gửi xác nhận cuối)
    if (v.reply === "DECLINE" || v.reply === "WAITLIST") {
      await notifySales(q, b, undefined, `${req.supplierName} ${label}: ${sv.description} — điều hành đang tìm phương án thay thế, sales báo khách nếu cần`, { kind: "SUPPLIER_REPLY" });
    }
    const after = d.services.filter((x) => x.bookingId === b.id).map((x) => (x.id === sv.id ? { status } : x));
    if (status === "BOOKED" && !booked && allServicesBooked(after)) await notifyAllBooked(q, b, undefined);
  });
  if ("error" in res) return res;
  revalidatePath("/", "layout");
  return { ok: true };
}

/** NCC xác nhận mọi dịch vụ còn chờ trong yêu cầu bằng 1 mã. Dòng đang giữ / báo hết chỗ / đang đổi thì trả lời riêng */
export async function supplierConfirmAll(input: { token: string; bookingRef?: string; by?: string; /** Nội dung từng dịch vụ lúc NCC mở trang */ seen?: Record<string, string> }): Promise<{ ok?: boolean; count?: number; error?: string }> {
  const p = ReplySchema.innerType().pick({ token: true, bookingRef: true, by: true }).extend({ seen: z.record(z.string(), z.string().max(2000)).optional() }).safeParse(input);
  if (!p.success) return { error: "Dữ liệu không hợp lệ" };
  const d = await db();
  const req = d.supplierRequests.find((x) => x.token === p.data.token);
  const rows = req ? d.services.filter((s) => s.supplierRequestId === req.id && s.status === "REQUESTED" && !s.pendingAction) : [];
  if (!rows.length) return { error: "Không còn dịch vụ nào chờ xác nhận, vui lòng tải lại trang" };
  let count = 0;
  for (const s of rows) {
    const r = await supplierRespond({ ...p.data, seen: p.data.seen && (p.data.seen[s.id] ?? ""), serviceId: s.id, reply: "CONFIRM" });
    if (r.error) return { error: count ? `Đã xác nhận ${count} dịch vụ. ${r.error}` : r.error, count };
    count++;
  }
  return { ok: true, count };
}

/** Ghi nhận NCC đã mở link (lần đầu) */
export async function markSupplierViewed(token: string) {
  if (!/^[a-zA-Z2-9]{24}$/.test(token)) return;
  await (await sql()).query("UPDATE app.supplier_request SET viewed_at = COALESCE(viewed_at, now()) WHERE token = $1", [token]);
}
