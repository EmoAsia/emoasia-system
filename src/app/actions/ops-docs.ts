"use server";

import { missingPayee, payeeKey, supplierKey } from "@/lib/domain/suppliers";
import { randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { recordTxn } from "@/lib/data/fin-txn";
import { fundError } from "@/lib/data/funds";
import { assertPayable, txOrError } from "@/lib/data/pay-guard";
import { sql } from "@/lib/data/sql";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { docLinkUntil } from "@/lib/booking-docs";
import { serviceAmount } from "@/lib/domain/finance";
import { newShareToken } from "@/lib/domain/program";
import type { Booking, User } from "@/lib/domain/types";
import { canEditTravellers, canManageFinance, canMarkFinalConfirmation, canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { notifyOps } from "@/lib/data/trip-notify";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");
const date = /^\d{4}-\d{2}-\d{2}$/;

/** Lưu phòng cho cả đoàn (rooming list) */
export async function saveRooms(bookingId: string, rooms: Record<string, string>) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const ts = (await db()).travellers.filter((t) => t.bookingId === bookingId);
  const s = await sql();
  const changed: string[] = [];
  await s.tx(async (q) => {
    for (const t of ts) {
      if (!(t.id in rooms)) continue;
      const v = String(rooms[t.id] ?? "").trim().slice(0, 40);
      if ((t.room ?? "") !== v) {
        await updateRow(q, "traveller", t.id, { room: v || null });
        changed.push(`${t.name} → ${v || "(chưa xếp)"}`);
      }
    }
    if (changed.length) await notifyOps(q, b, user, `${user.name} đổi phòng ${changed.length} khách (${changed.slice(0, 6).join(", ")}${changed.length > 6 ? "…" : ""})`, { group: "Danh sách khách", log: false });
  });
  if (changed.length) await audit(user.id, "traveller", b.id, "rooms", { changed });
  touch();
  return { ok: true };
}

/** Ghi nhận hoá đơn NCC của 1 dịch vụ (hoặc bỏ) */
export async function setInvoice(bookingId: string, serviceId: string, invoiceNo: string, receivedAt: string | null) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b) || !(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Chỉ điều hành phụ trách và Kế toán ghi được hoá đơn" };
  const sv = (await db()).services.find((x) => x.id === serviceId && x.bookingId === bookingId);
  if (!sv) return { error: "Không tìm thấy dịch vụ" };
  if (receivedAt && !date.test(receivedAt)) return { error: "Ngày không hợp lệ" };
  await updateRow((await sql()).query, "ops_service", serviceId, { invoiceNo: invoiceNo.trim().slice(0, 100) || null, invoiceReceivedAt: receivedAt || null });
  await audit(user.id, "ops_service", serviceId, "invoice", { ids: [serviceId], invoiceNo: invoiceNo.trim(), receivedAt });
  touch();
  return { ok: true };
}

/** Một hoá đơn NCC cho nhiều dịch vụ (khách sạn, nhà xe thường xuất gộp cả tháng) — danh sách Thiếu hoá đơn ở Trả NCC */
export async function setInvoices(serviceIds: string[], invoiceNo: string, receivedAt: string): Promise<{ error?: string; count?: number }> {
  const user = await requireUser();
  const p = z.object({ ids: z.array(z.string().uuid()).min(1, "Chọn ít nhất 1 dịch vụ").max(200), no: z.string().trim().max(100), at: z.string().regex(date, "Chọn ngày nhận").refine((v) => v <= todayISO(), "Ngày nhận không sau hôm nay") }).safeParse({ ids: serviceIds, no: invoiceNo, at: receivedAt });
  if (!p.success) return { error: p.error.issues[0]?.message };
  const d = await db();
  const svs = d.services.filter((x) => p.data.ids.includes(x.id)), bk = new Map(d.bookings.map((b) => [b.id, b]));
  if (new Set(svs.map((x) => payeeKey(x) ?? supplierKey(x.supplierName ?? ""))).size !== 1) return { error: "Một hoá đơn chỉ gồm dịch vụ của 1 nhà cung cấp" };
  const no = svs.map((x) => bk.get(x.bookingId)).find((b) => !b || !canSeeBooking(user, b) || !(canOperateBooking(user, b) || canManageFinance(user)));
  if (no) return { error: `Booking ${no.bookingNo} bạn không phụ trách` };
  const done = await (await sql()).query<{ id: string }>("UPDATE app.ops_service SET invoice_no = $2, invoice_received_at = $3 WHERE id = ANY($1::uuid[]) AND invoice_received_at IS NULL RETURNING id", [svs.map((x) => x.id), p.data.no || null, p.data.at]);
  if (!done.length) return { error: "Các dịch vụ này vừa được ghi hoá đơn — tải lại trang" };
  await audit(user.id, "ops_service", done[0].id, "invoice", { ids: done.map((x) => x.id), invoiceNo: p.data.no, receivedAt: p.data.at });
  touch();
  return { count: done.length };
}

const BatchSchema = z.object({
  date: z.string().regex(date, "Chọn ngày").refine((v) => v <= todayISO(), "Ngày trả không sau hôm nay"),
  method: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
  items: z.array(z.object({ serviceId: z.string().uuid(), amount: z.number().positive() })).min(1, "Chọn ít nhất 1 khoản").max(200),
  /** Trả từ quỹ nào (module Tài chính) */
  accountId: z.string().uuid().optional().or(z.literal("")),
  /** Đã xem cảnh báo TK NCC chưa xác minh (D22 GĐ4) */
  confirmUnverified: z.boolean().optional(),
});

/**
 * Trả NCC gộp: một lần chuyển khoản cho nhiều dịch vụ (nhiều booking). Mỗi dịch vụ một dòng thanh toán, cùng mã đợt.
 * Không cho trả quá số còn phải trả của từng dịch vụ.
 */
export async function paySupplierBatch(input: z.input<typeof BatchSchema>) {
  const user = await requireUser();
  // D26: người không có quyền tài chính gửi Đề nghị thanh toán, không ghi trả NCC trực tiếp
  if (!canManageFinance(user)) return { error: "Chỉ Kế toán / Quản lý ghi trả NCC — gửi Đề nghị thanh toán" };
  const p = BatchSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const d = await db();
  const method = p.data.method;
  const noFund = fundError(d, p.data.accountId || undefined, d.services.find((x) => x.id === p.data.items[0].serviceId)?.supplierId);
  if (noFund) return { error: noFund };
  const paid = new Map<string, number>();
  for (const x of d.supplierPayments) paid.set(x.opsServiceId, (paid.get(x.opsServiceId) ?? 0) + x.amount);
  for (const it of p.data.items) {
    const sv = d.services.find((x) => x.id === it.serviceId);
    if (!sv) return { error: "Có dịch vụ không tồn tại" };
    if (missingPayee(sv)) return { error: `Gắn “${sv.supplierName || sv.description}” vào NCC / guide trong danh sách trước khi trả` };
    const due = serviceAmount(sv) - (paid.get(sv.id) ?? 0);
    if (it.amount > due + 0.5) return { error: `“${sv.description}” chỉ còn phải trả ${Math.round(due).toLocaleString("vi-VN")}đ` };
  }
  const services = p.data.items.map((it) => d.services.find((x) => x.id === it.serviceId)!);
  // Trả bằng tiền trả trước ở NCC thì không chuyển khoản, khỏi hỏi TK
  const unverified = d.finAccounts.find((x) => x.id === p.data.accountId)?.supplierId ? [] : await unverifiedBankSuppliers(services.map((x) => x.supplierId));
  if (unverified.length && !p.data.confirmUnverified) return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
  const batchId = randomUUID();
  const total = p.data.items.reduce((t, x) => t + x.amount, 0);
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    await assertPayable(q, p.data.items, { withRequested: true });
    for (const it of p.data.items) {
      const sv = d.services.find((x) => x.id === it.serviceId)!;
      await recordTxn(q, { kind: "SUPPLIER_PAY", opsServiceId: sv.id, bookingId: sv.bookingId, date: p.data.date, amount: it.amount, method: method || undefined, note: p.data.note || undefined, accountId: p.data.accountId || undefined, batchId, createdById: user.id });
      await insertRow(q, "ops_log", { bookingId: sv.bookingId, date: todayISO(), content: `Trả NCC ${sv.supplierName ?? ""}: ${sv.description} · ${Math.round(it.amount).toLocaleString("vi-VN")}đ${method ? ` (${method})` : ""}`, byId: user.id });
    }
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "supplier_payment", undefined, "batch", { batchId, count: p.data.items.length, total, date: p.data.date, method: p.data.method, ...(unverified.length ? { unverifiedBank: unverified } : {}) });
  if (unverified.length) {
    const b = d.bookings.find((x) => x.id === services[0].bookingId);
    const names = unverified.map((id) => d.suppliers.find((x) => x.id === id)?.name ?? id);
    if (b) await notifyUnverifiedPay(s.query, b, user.id, names, total);
  }
  touch();
  return { ok: true, count: p.data.items.length, total };
}

/** Tạo / tắt link: phiếu guide do điều hành; xác nhận cuối thêm người gửi khách (sales chính, sales hỗ trợ, quản lý) */
const canBookingLink = (user: User, b: Booking, kind: "voucher" | "guide") => canOperateBooking(user, b) || (kind === "voucher" && canMarkFinalConfirmation(user, b));

/** Bật link xác nhận cuối (khách) hoặc phiếu guide; trả về mã link */
export async function createBookingLink(bookingId: string, kind: "voucher" | "guide") {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canBookingLink(user, b, kind)) return { error: "Bạn không có quyền" };
  const existing = kind === "voucher" ? b.voucherToken : b.guideToken;
  if (existing) return { ok: true, token: existing };
  if (docLinkUntil(kind, b) < todayISO()) return { error: `Link này chỉ mở được tới ${fmtDate(docLinkUntil(kind, b))} — tour đã kết thúc` };
  const token = newShareToken((n) => randomBytes(n));
  await updateRow((await sql()).query, "booking", bookingId, kind === "voucher" ? { voucherToken: token } : { guideToken: token });
  await audit(user.id, "booking", bookingId, kind === "voucher" ? "voucher_link" : "guide_link", {});
  touch();
  return { ok: true, token };
}

/** Link phiếu guide của 1 phân công: người đó chỉ thấy ngày mình đi. Gỡ phân công thì link tắt theo */
export async function createGuideLink(bookingId: string, assignmentId: string): Promise<{ error?: string; token?: string }> {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  if (docLinkUntil("guide", b) < todayISO()) return { error: `Link này chỉ mở được tới ${fmtDate(docLinkUntil("guide", b))} — tour đã kết thúc` };
  // Hai người cùng bấm: giữ link đầu tiên
  const [r] = await (await sql()).query<{ t: string }>("UPDATE app.resource_assignment SET guide_token = coalesce(guide_token, $3) WHERE id = $1 AND booking_id = $2 RETURNING guide_token AS t", [assignmentId, bookingId, newShareToken((n) => randomBytes(n))]);
  if (!r) return { error: "Phân công vừa bị gỡ, tải lại trang" };
  await audit(user.id, "booking", bookingId, "guide_link", { assignmentId });
  touch();
  return { token: r.t };
}

export async function revokeBookingLink(bookingId: string, kind: "voucher" | "guide") {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canBookingLink(user, b, kind)) return { error: "Bạn không có quyền" };
  await updateRow((await sql()).query, "booking", bookingId, kind === "voucher" ? { voucherToken: null } : { guideToken: null });
  await audit(user.id, "booking", bookingId, kind === "voucher" ? "voucher_link_off" : "guide_link_off", {});
  touch();
  return { ok: true };
}
