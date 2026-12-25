"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn } from "@/lib/data/fin-txn";
import { assertPayable, PayError, txOrError } from "@/lib/data/pay-guard";
import { deadRequestLines, payRequestsData } from "@/lib/data/payment-requests";
import { audit, db } from "@/lib/data/repo";
import { insertMany, insertRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifyFinance, notifyOps, opsRecipients, sendNotice } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import { serviceAmount } from "@/lib/domain/finance";
import { PAY_REQ_KIND_LABEL, payRequestError, requestedByService, type PaymentRequest } from "@/lib/domain/payment-request";
import { missingPayee, payeeKey } from "@/lib/domain/suppliers";
import type { Booking, OpsService } from "@/lib/domain/types";
import { canEditOps, canManageFinance, canOperateBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Đề nghị thanh toán: điều hành gửi kế toán (Chờ lập lệnh) → Kế toán "Đã lập lệnh" (Chờ NH duyệt)
 * → Quản lý duyệt trên ngân hàng → Kế toán "Đã chi" (ghi fin_txn theo từng booking). Từ chối kèm lý do ở bước nào cũng được.
 */

const CreateSchema = z.object({
  items: z.array(z.object({ serviceId: z.string().uuid(), amount: z.number().positive() })).min(1, "Chọn ít nhất 1 khoản").max(200),
  kind: z.enum(["DEPOSIT", "FULL"]),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  note: z.string().trim().max(1000).optional(),
  attachment: z.string().trim().max(1000).optional().refine((v) => !v || /^https?:\/\//.test(v), "Link chứng từ phải bắt đầu bằng http(s)://"),
});

const money = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

export async function createPaymentRequest(input: z.input<typeof CreateSchema>): Promise<{ error?: string; id?: string }> {
  const user = await requireUser();
  if (!(canEditOps(user) || canManageFinance(user))) return { error: "Chỉ điều hành / kế toán gửi được đề nghị thanh toán" };
  const p = CreateSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const d = await db();
  const { requests, lines } = await payRequestsData();
  const requested = requestedByService(requests, lines);
  const paid = new Map<string, number>();
  for (const x of d.supplierPayments) paid.set(x.opsServiceId, (paid.get(x.opsServiceId) ?? 0) + x.amount);
  const rows: { sv: OpsService; b: Booking; amount: number; supplierKey?: string; due: number; requested: number; label: string; serviceId: string }[] = [];
  for (const it of p.data.items) {
    const sv = d.services.find((x) => x.id === it.serviceId);
    if (!sv) return { error: "Có dịch vụ không tồn tại" };
    const b = d.bookings.find((x) => x.id === sv.bookingId);
    if (!b) return { error: "Có dịch vụ không thuộc booking nào" };
    if (!canManageFinance(user) && !canOperateBooking(user, b)) return { error: `Booking ${b.bookingNo} bạn không phụ trách` };
    if (sv.pendingAction === "CANCEL") return { error: `“${sv.description}” đang Cần huỷ — huỷ với NCC xong rồi đề nghị trả phần phí huỷ` };
    if (missingPayee(sv)) return { error: `Gắn “${sv.supplierName || sv.description}” vào NCC / guide trong danh sách trước` };
    rows.push({ sv, b, amount: it.amount, supplierKey: payeeKey(sv) ?? sv.supplierName?.toLowerCase(), due: serviceAmount(sv) - (paid.get(sv.id) ?? 0), requested: requested.get(sv.id) ?? 0, label: sv.description, serviceId: sv.id });
  }
  const err = payRequestError(rows);
  if (err) return { error: err };
  const first = rows[0].sv;
  const total = rows.reduce((t, r) => t + r.amount, 0);
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    await assertPayable(q, rows.map((r) => ({ serviceId: r.sv.id, amount: r.amount })), { withRequested: true });
    const rid = await insertRow(q, "payment_request", {
      supplierId: first.supplierId, resourceId: first.resourceId, supplierName: first.supplierName ?? d.suppliers.find((x) => x.id === first.supplierId)?.name, kind: p.data.kind, amount: total,
      dueDate: p.data.dueDate || undefined, note: p.data.note || undefined, attachments: JSON.stringify(p.data.attachment ? [p.data.attachment] : []), requestedById: user.id,
    });
    await insertMany(q, "payment_request_line", rows.map((r) => ({ requestId: rid, bookingId: r.b.id, opsServiceId: r.sv.id, amount: r.amount })));
    for (const b of uniq(rows.map((r) => r.b))) {
      await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Đề nghị thanh toán ${first.supplierName ?? "NCC"} (${PAY_REQ_KIND_LABEL[p.data.kind]}): ${money(rows.filter((r) => r.b.id === b.id).reduce((t, r) => t + r.amount, 0))}`, byId: user.id });
    }
    await notifyFinance(q, rows[0].b, user, `${user.name} đề nghị thanh toán ${first.supplierName ?? "NCC"} ${money(total)} — chờ lập lệnh`);
    return rid;
  });
  if ("error" in res) return { error: res.error };
  const id = res.value;
  await audit(user.id, "payment_request", id, "create", { total, count: rows.length, kind: p.data.kind });
  revalidatePath("/", "layout");
  return { id };
}

function uniq<T extends { id: string }>(xs: T[]): T[] {
  return [...new Map(xs.map((x) => [x.id, x])).values()];
}

async function financeLoad(ids: string[], from: PaymentRequest["status"][]) {
  const user = await requireUser();
  if (!canManageFinance(user)) return { error: "Bạn không có quyền" } as const;
  const { requests, lines } = await payRequestsData();
  const picked = requests.filter((r) => ids.includes(r.id) && from.includes(r.status));
  if (!picked.length) return { error: "Không có đề nghị nào ở bước này" } as const;
  return { user, picked, lines, d: await db() };
}

/** Báo điều hành của các booking trong đề nghị */
async function tellOps(q: Query, d: Awaited<ReturnType<typeof db>>, reqLines: { bookingId: string }[], actor: { id: string }, text: string, requesterId?: string) {
  let told = !requesterId;
  for (const id of new Set(reqLines.map((l) => l.bookingId))) {
    const b = d.bookings.find((x) => x.id === id);
    if (!b) continue;
    await notifyOps(q, b, actor, text);
    // Báo cả người đề nghị (UX-PLAN 2.7) khi họ không phải điều hành phụ trách — một lần cho cả đề nghị
    if (!told && requesterId) {
      told = true;
      const ops = b.opsStatus === "NOT_SENT" ? [] : await opsRecipients(q, b);
      if (!ops.includes(requesterId)) await sendNotice(q, b, actor.id, [requesterId], text, "BOOKING_CHANGED");
    }
  }
}

export async function markOrdered(ids: string[]): Promise<{ error?: string; count?: number }> {
  const r = await financeLoad(ids, ["PENDING"]);
  if ("error" in r) return { error: r.error };
  const { user, picked } = r;
  const res = await txOrError(await sql(), async (q) => {
    const dead = await deadRequestLines(q, picked.map((x) => x.id));
    if (dead.length) throw new PayError(`${dead.map((x) => x.text).join("; ")} — bấm Từ chối đề nghị này thay vì lập lệnh`);
    await q("UPDATE app.payment_request SET status = 'ORDERED', ordered_by_id = $2, ordered_at = now() WHERE id = ANY($1::uuid[]) AND status = 'PENDING'", [picked.map((x) => x.id), user.id]);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "payment_request", picked[0].id, "ordered", { ids: picked.map((x) => x.id) });
  revalidatePath("/", "layout");
  return { count: picked.length };
}

const PaidSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày chi"), accountId: z.string().uuid().optional().or(z.literal("")) });

/** `evenCancelled`: dịch vụ huỷ sau khi lập lệnh nhưng tiền đã đi → vẫn ghi vào sổ (thành khoản trả thừa, đòi NCC hoàn) */
export async function markPaid(ids: string[], input: z.input<typeof PaidSchema>, evenCancelled = false): Promise<{ error?: string; count?: number }> {
  const p = PaidSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message };
  const r = await financeLoad(ids, ["ORDERED", "PENDING"]);
  if ("error" in r) return { error: r.error };
  const { user, picked, lines, d } = r;
  if (p.data.accountId && !d.finAccounts.some((a) => a.id === p.data.accountId && a.active)) return { error: "Quỹ không hợp lệ" };
  const accountId = p.data.accountId || undefined;
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    // Khoá mọi dịch vụ một lần, theo thứ tự id như các đường trả tiền khác — khoá dần từng đề nghị có thể khoá chéo nhau
    const all = lines.filter((l) => l.opsServiceId && picked.some((r) => r.id === l.requestId)).map((l) => l.opsServiceId!);
    if (all.length) await q("SELECT id FROM app.ops_service WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [all]);
    for (const req of [...picked].sort((a, b) => a.id.localeCompare(b.id))) {
      const ls = lines.filter((l) => l.requestId === req.id);
      // Giành đề nghị trước khi ghi tiền: hai người cùng bấm thì chỉ một lần chi
      const claimed = await q(
        "UPDATE app.payment_request SET status = 'PAID', paid_by_id = $2, paid_at = now(), paid_date = $3, paid_account_id = $4, ordered_at = COALESCE(ordered_at, now()), ordered_by_id = COALESCE(ordered_by_id, $2) WHERE id = $1 AND status IN ('PENDING', 'ORDERED') RETURNING id",
        [req.id, user.id, p.data.date, accountId ?? null],
      );
      if (!claimed.length) throw new PayError(`Đề nghị của ${req.supplierName ?? "NCC"} vừa được người khác xử lý — tải lại trang`);
      if (req.kind !== "ADVANCE") {
        if (ls.some((l) => !l.opsServiceId)) throw new PayError("Có dịch vụ đã bị xoá khỏi phiếu điều tour — từ chối đề nghị này");
        await assertPayable(q, ls.map((l) => ({ serviceId: l.opsServiceId!, amount: l.amount })), { evenCancelled });
      }
      for (const l of ls) {
        if (req.kind === "ADVANCE") {
          await recordTxn(q, { kind: "GUIDE_ADVANCE", date: p.data.date, amount: l.amount, resourceId: req.resourceId, bookingId: l.bookingId, accountId, note: req.note, batchId: req.id, paymentRequestId: req.id, createdById: user.id });
        } else {
          await recordTxn(q, { kind: "SUPPLIER_PAY", date: p.data.date, amount: l.amount, opsServiceId: l.opsServiceId, bookingId: l.bookingId, accountId, note: req.note, batchId: req.id, paymentRequestId: req.id, createdById: user.id });
        }
      }
      await tellOps(q, d, ls, user, `Kế toán đã chi ${req.supplierName ?? ""} ${money(req.amount)}`, req.requestedById);
    }
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "payment_request", picked[0].id, "paid", { ids: picked.map((x) => x.id), date: p.data.date, accountId });
  revalidatePath("/", "layout");
  return { count: picked.length };
}

export async function rejectRequests(ids: string[], reason: string): Promise<{ error?: string; count?: number }> {
  const why = reason.trim().slice(0, 500);
  if (!why) return { error: "Nhập lý do" };
  const r = await financeLoad(ids, ["PENDING", "ORDERED"]);
  if ("error" in r) return { error: r.error };
  const { user, picked, lines, d } = r;
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    const done = await q("UPDATE app.payment_request SET status = 'REJECTED', reject_reason = $2, rejected_by_id = $3, rejected_at = now() WHERE id = ANY($1::uuid[]) AND status IN ('PENDING', 'ORDERED') RETURNING id", [picked.map((x) => x.id), why, user.id]);
    if (done.length !== picked.length) throw new PayError("Có đề nghị vừa được người khác xử lý — tải lại trang");
    for (const req of picked) await tellOps(q, d, lines.filter((l) => l.requestId === req.id), user, `Kế toán từ chối đề nghị thanh toán ${req.supplierName ?? ""} ${money(req.amount)}: ${why}`, req.requestedById);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "payment_request", picked[0].id, "rejected", { ids: picked.map((x) => x.id), reason: why });
  revalidatePath("/", "layout");
  return { count: picked.length };
}

/** Người đề nghị rút lại khi kế toán chưa lập lệnh */
export async function withdrawRequest(id: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const { requests } = await payRequestsData();
  const req = requests.find((x) => x.id === id);
  if (!req) return { error: "Không tìm thấy đề nghị" };
  if (req.status !== "PENDING") return { error: "Kế toán đã lập lệnh — nhờ kế toán từ chối nếu cần" };
  if (req.requestedById !== user.id && !canManageFinance(user)) return { error: "Chỉ người đề nghị rút được" };
  await (await sql()).query("DELETE FROM app.payment_request WHERE id = $1 AND status = 'PENDING'", [id]);
  await audit(user.id, "payment_request", id, "withdraw", { amount: req.amount });
  revalidatePath("/", "layout");
  return {};
}
