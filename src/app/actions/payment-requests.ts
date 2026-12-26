"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn } from "@/lib/data/fin-txn";
import { assertPayable, assertRefundable, guideHeld, lockBookings, lockServices, PayError, txOrError } from "@/lib/data/pay-guard";
import { deadRequestLines, payRequestsData } from "@/lib/data/payment-requests";
import { fundError } from "@/lib/data/funds";
import { audit, db } from "@/lib/data/repo";
import { insertMany, insertRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { notifyFinance, notifyOps, notifySales, opsRecipients, sendNotice } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import { serviceAmount } from "@/lib/domain/finance";
import { guideCover } from "@/lib/domain/finance/guide";
import { PAY_REQ_KIND_LABEL, payRequestError, requestedByService, type PaymentRequest } from "@/lib/domain/payment-request";
import { missingPayee, payeeKey } from "@/lib/domain/suppliers";
import type { Booking, OpsService } from "@/lib/domain/types";
import { canEditOps, canManageFinance, canOperateBooking, canWithdrawRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * D26 — Đề nghị thanh toán: điều hành gửi kế toán (Chờ lập lệnh) → Kế toán "Đã lập lệnh" (Chờ NH duyệt)
 * → Quản lý duyệt trên ngân hàng → Kế toán "Đã chi" (ghi fin_txn theo từng booking). Từ chối kèm lý do ở bước nào cũng được.
 * Cùng luồng cho tạm ứng / chi bù guide (guide-settle.ts) và hoàn tiền khách (refunds.ts).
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
  const r = await createPaymentRequests([input]);
  return r.error ? { error: r.error } : { id: r.ids?.[0] };
}

/** Nhiều NCC gửi một lần: mỗi NCC một đề nghị, cùng một transaction (sai 1 NCC thì không gửi NCC nào) */
export async function createPaymentRequests(inputs: z.input<typeof CreateSchema>[]): Promise<{ error?: string; ids?: string[] }> {
  const user = await requireUser();
  if (!(canEditOps(user) || canManageFinance(user))) return { error: "Chỉ điều hành / kế toán gửi được đề nghị thanh toán" };
  const p = z.array(CreateSchema).min(1, "Chọn ít nhất 1 khoản").max(50).safeParse(inputs);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const d = await db();
  const { requests, lines } = await payRequestsData();
  const requested = requestedByService(requests, lines);
  const paid = new Map<string, number>();
  for (const x of d.supplierPayments) paid.set(x.opsServiceId, (paid.get(x.opsServiceId) ?? 0) + x.amount);
  const cover = guideCover(d);
  const seen = new Set<string>();
  const batch: { v: z.output<typeof CreateSchema>; rows: { sv: OpsService; b: Booking; amount: number; supplierKey?: string; due: number; requested: number; label: string; serviceId: string }[]; total: number }[] = [];
  for (const v of p.data) {
    const rows: (typeof batch)[number]["rows"] = [];
    for (const it of v.items) {
      const sv = d.services.find((x) => x.id === it.serviceId);
      if (!sv || seen.has(sv.id)) return { error: sv ? `“${sv.description}” chọn 2 lần` : "Có dịch vụ không tồn tại" };
      seen.add(sv.id);
      const b = d.bookings.find((x) => x.id === sv.bookingId);
      if (!b) return { error: "Có dịch vụ không thuộc booking nào" };
      if (!canManageFinance(user) && !canOperateBooking(user, b)) return { error: `Booking ${b.bookingNo} bạn không phụ trách` };
      if (sv.pendingAction === "CANCEL") return { error: `“${sv.description}” đang Cần huỷ — huỷ với NCC xong rồi đề nghị trả phần phí huỷ` };
      if (missingPayee(sv)) return { error: `Gắn “${sv.supplierName || sv.description}” vào NCC / guide trong danh sách trước` };
      rows.push({ sv, b, amount: it.amount, supplierKey: payeeKey(sv) ?? sv.supplierName?.toLowerCase(), due: serviceAmount(sv) - (paid.get(sv.id) ?? 0) - (cover.get(sv.id) ?? 0), requested: requested.get(sv.id) ?? 0, label: sv.description, serviceId: sv.id });
    }
    const err = payRequestError(rows);
    if (err) return { error: err };
    batch.push({ v, rows, total: rows.reduce((t, r) => t + r.amount, 0) });
  }
  const res = await txOrError(await sql(), async (q) => {
    // Khoá mọi dòng theo thứ tự id trước, rồi mới kiểm từng NCC
    if (batch.length > 1) await lockServices(q, [...seen]);
    const ids: string[] = [];
    for (const { v, rows, total } of batch) {
      const first = rows[0].sv;
      await assertPayable(q, rows.map((r) => ({ serviceId: r.sv.id, amount: r.amount })), { withRequested: true });
      const rid = await insertRow(q, "payment_request", {
        supplierId: first.supplierId, resourceId: first.resourceId, supplierName: first.supplierName ?? d.suppliers.find((x) => x.id === first.supplierId)?.name, kind: v.kind, amount: total,
        dueDate: v.dueDate || undefined, note: v.note || undefined, attachments: JSON.stringify(v.attachment ? [v.attachment] : []), requestedById: user.id,
      });
      await insertMany(q, "payment_request_line", rows.map((r) => ({ requestId: rid, bookingId: r.b.id, opsServiceId: r.sv.id, amount: r.amount })));
      for (const b of uniq(rows.map((r) => r.b))) {
        await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Đề nghị thanh toán ${first.supplierName ?? "NCC"} (${PAY_REQ_KIND_LABEL[v.kind]}): ${money(rows.filter((r) => r.b.id === b.id).reduce((t, r) => t + r.amount, 0))}`, byId: user.id });
      }
      ids.push(rid);
    }
    const all = batch.reduce((t, x) => t + x.total, 0), names = batch.map((x) => x.rows[0].sv.supplierName ?? "NCC");
    await notifyFinance(q, batch[0].rows[0].b, user, `${user.name} đề nghị thanh toán ${names.length > 1 ? `${names.length} NCC (${names.join(", ")})` : names[0]} ${money(all)} — chờ lập lệnh`);
    return ids;
  });
  if ("error" in res) return { error: res.error };
  for (const [i, id] of res.value.entries()) await audit(user.id, "payment_request", id, "create", { total: batch[i].total, count: batch[i].rows.length, kind: batch[i].v.kind });
  revalidatePath("/", "layout");
  return { ids: res.value };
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

/** Báo người liên quan của các booking trong đề nghị: điều hành, riêng hoàn tiền khách thì báo sales */
async function tellOwners(q: Query, d: Awaited<ReturnType<typeof db>>, req: PaymentRequest, reqLines: { bookingId: string }[], actor: { id: string }, text: string) {
  let told = !req.requestedById;
  for (const id of new Set(reqLines.map((l) => l.bookingId))) {
    const b = d.bookings.find((x) => x.id === id);
    if (!b) continue;
    if (req.kind === "REFUND") await notifySales(q, b, actor, text);
    else await notifyOps(q, b, actor, text);
    // Báo cả người đề nghị (UX-PLAN 2.7) khi họ chưa nhận tin ở trên — một lần cho cả đề nghị
    if (!told && req.requestedById) {
      told = true;
      const got = req.kind === "REFUND" ? [b.salesId, b.supportSalesId] : b.opsStatus === "NOT_SENT" ? [] : await opsRecipients(q, b);
      if (!got.includes(req.requestedById)) await sendNotice(q, b, actor.id, [req.requestedById], text, "BOOKING_CHANGED");
    }
  }
}

/** Đề nghị trả vào TK chưa xác minh (chặn mềm D22 GĐ4): trả tên NCC để hỏi lại trước khi đi tiếp */
async function unverifiedOf(d: Awaited<ReturnType<typeof db>>, reqs: PaymentRequest[]): Promise<{ reqs: PaymentRequest[]; names: string[] }> {
  const ids = new Set(await unverifiedBankSuppliers(reqs.map((r) => r.supplierId)));
  return { reqs: reqs.filter((r) => r.supplierId && ids.has(r.supplierId)), names: [...ids].map((id) => d.suppliers.find((x) => x.id === id)?.name ?? "NCC") };
}

const UNVERIFIED = (names: string[]) => ({ error: `Tài khoản chưa xác minh: ${names.join(", ")} — tick xác nhận để vẫn đi tiếp` });

async function warnUnverified(q: Query, d: Awaited<ReturnType<typeof db>>, lines: { requestId: string; bookingId: string }[], actorId: string, u: { reqs: PaymentRequest[]; names: string[] }) {
  const b = d.bookings.find((x) => x.id === lines.find((l) => l.requestId === u.reqs[0].id)?.bookingId);
  if (b) await notifyUnverifiedPay(q, b, actorId, u.names, u.reqs.reduce((t, r) => t + r.amount, 0));
}

export async function markOrdered(ids: string[], opts: { confirmUnverified?: boolean } = {}): Promise<{ error?: string; count?: number }> {
  const r = await financeLoad(ids, ["PENDING"]);
  if ("error" in r) return { error: r.error };
  const { user, picked, lines, d } = r;
  const un = await unverifiedOf(d, picked);
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    const dead = await deadRequestLines(q, picked.map((x) => x.id));
    if (dead.length) throw new PayError(`${dead.map((x) => x.text).join("; ")} — bấm Từ chối đề nghị này thay vì lập lệnh`);
    if (un.reqs.length && !opts.confirmUnverified) throw new PayError(UNVERIFIED(un.names).error);
    // Trong lúc chờ, khoản này có thể đã được trả thẳng / hoàn rồi: báo trước khi tiền thật đi
    await checkAmounts(q, picked, lines, {});
    await q("UPDATE app.payment_request SET status = 'ORDERED', ordered_by_id = $2, ordered_at = now() WHERE id = ANY($1::uuid[]) AND status = 'PENDING'", [picked.map((x) => x.id), user.id]);
  });
  if ("error" in res) return { error: res.error };
  if (un.reqs.length) await warnUnverified(s.query, d, lines, user.id, un);
  await audit(user.id, "payment_request", picked[0].id, "ordered", { ids: picked.map((x) => x.id), ...(un.reqs.length ? { unverifiedBank: un.names } : {}) });
  revalidatePath("/", "layout");
  return { count: picked.length };
}

/** Số tiền từng đề nghị còn đúng với số phải trả hiện tại không (đã khoá booking / dịch vụ) */
async function checkAmounts(q: Query, reqs: PaymentRequest[], lines: { requestId: string; bookingId: string; opsServiceId?: string; amount: number }[], opts: { evenCancelled?: boolean }) {
  const of = (r: PaymentRequest) => lines.filter((l) => l.requestId === r.id);
  const pay = reqs.filter((r) => r.kind === "DEPOSIT" || r.kind === "FULL").flatMap(of);
  if (pay.some((l) => !l.opsServiceId)) throw new PayError("Có dịch vụ đã bị xoá khỏi phiếu điều tour — từ chối đề nghị này");
  await assertPayable(q, pay.map((l) => ({ serviceId: l.opsServiceId!, amount: l.amount })), opts);
  for (const r of reqs) {
    const [l] = of(r);
    if (r.kind === "REFUND") await assertRefundable(q, l.bookingId, { amount: r.amount, currency: r.currency, originalAmount: r.originalAmount }, r.id);
    if (r.kind !== "SETTLE") continue;
    const owed = -(await guideHeld(q, l.bookingId, r.resourceId!));
    if (l.amount > owed + 0.5) throw new PayError(`Số nợ guide ${r.supplierName ?? ""} đã thay đổi (còn ${money(Math.max(0, owed))}) — từ chối đề nghị này để điều hành quyết toán lại`);
  }
}

const PaidSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày chi").refine((v) => v <= todayISO(), "Ngày chi không sau hôm nay"), accountId: z.string().uuid().optional().or(z.literal("")), confirmUnverified: z.boolean().optional() });

/** `evenCancelled`: dịch vụ huỷ sau khi lập lệnh nhưng tiền đã đi → vẫn ghi vào sổ (thành khoản trả thừa, đòi NCC hoàn) */
export async function markPaid(ids: string[], input: z.input<typeof PaidSchema>, evenCancelled = false): Promise<{ error?: string; count?: number }> {
  const p = PaidSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message };
  const r = await financeLoad(ids, ["ORDERED", "PENDING"]);
  if ("error" in r) return { error: r.error };
  const { user, picked, lines, d } = r;
  const accountId = p.data.accountId || undefined;
  const account = d.finAccounts.find((a) => a.id === accountId && a.active);
  const noFund = fundError(d, accountId, picked.every((x) => x.supplierId === picked[0].supplierId) ? picked[0].supplierId : undefined);
  if (noFund) return { error: noFund };
  // Đã lập lệnh = đã hỏi ở bước trước; trả bằng tiền trả trước thì không chuyển khoản
  const un = account?.supplierId ? { reqs: [], names: [] } : await unverifiedOf(d, picked.filter((x) => x.status === "PENDING"));
  if (un.reqs.length && !p.data.confirmUnverified) return UNVERIFIED(un.names);
  const s = await sql();
  const res = await txOrError(s, async (q) => {
    // Khoá mọi booking / dịch vụ một lần, theo thứ tự id như các đường trả tiền khác — khoá dần từng đề nghị có thể khoá chéo nhau
    const mine = lines.filter((l) => picked.some((r) => r.id === l.requestId));
    await lockBookings(q, mine.map((l) => l.bookingId));
    await lockServices(q, mine.flatMap((l) => (l.opsServiceId ? [l.opsServiceId] : [])));
    for (const req of [...picked].sort((a, b) => a.id.localeCompare(b.id))) {
      const ls = mine.filter((l) => l.requestId === req.id);
      // Giành đề nghị trước khi ghi tiền: hai người cùng bấm thì chỉ một lần chi
      const claimed = await q(
        "UPDATE app.payment_request SET status = 'PAID', paid_by_id = $2, paid_at = now(), paid_date = $3, paid_account_id = $4, ordered_at = COALESCE(ordered_at, now()), ordered_by_id = COALESCE(ordered_by_id, $2) WHERE id = $1 AND status IN ('PENDING', 'ORDERED') RETURNING id",
        [req.id, user.id, p.data.date, accountId ?? null],
      );
      if (!claimed.length) throw new PayError(`Đề nghị của ${req.supplierName ?? "NCC"} vừa được người khác xử lý — tải lại trang`);
      const base = { date: p.data.date, accountId, note: req.note, batchId: req.id, paymentRequestId: req.id, createdById: user.id };
      await checkAmounts(q, [req], mine, { evenCancelled });
      if (req.kind === "REFUND") {
        const [l] = ls;
        await recordTxn(q, { ...base, batchId: undefined, kind: "CUSTOMER_REFUND", bookingId: l.bookingId, amount: req.amount, currency: req.currency, originalAmount: req.originalAmount, fxRate: req.fxRate, invoiceId: req.invoiceId, counterparty: req.payeeInfo });
      } else if (req.kind === "ADVANCE" || req.kind === "SETTLE") {
        const [l] = ls;
        await recordTxn(q, { ...base, batchId: undefined, kind: "GUIDE_ADVANCE", amount: l.amount, resourceId: req.resourceId, bookingId: l.bookingId, note: req.kind === "SETTLE" ? "Chi bù sau quyết toán" : req.note });
      } else {
        for (const l of ls) await recordTxn(q, { ...base, kind: "SUPPLIER_PAY", amount: l.amount, opsServiceId: l.opsServiceId, bookingId: l.bookingId });
      }
      await tellOwners(q, d, req, ls, user, `Kế toán đã chi ${req.kind === "REFUND" ? "hoàn tiền khách " : ""}${req.supplierName ?? ""} ${money(req.amount)}`);
    }
  });
  if ("error" in res) return { error: res.error };
  if (un.reqs.length) await warnUnverified(s.query, d, lines, user.id, un);
  await audit(user.id, "payment_request", picked[0].id, "paid", { ids: picked.map((x) => x.id), date: p.data.date, accountId, ...(un.reqs.length ? { unverifiedBank: un.names } : {}) });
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
    for (const req of picked) await tellOwners(q, d, req, lines.filter((l) => l.requestId === req.id), user, `Kế toán từ chối đề nghị ${req.kind === "REFUND" ? "hoàn tiền khách" : "thanh toán"} ${req.supplierName ?? ""} ${money(req.amount)}: ${why}`);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "payment_request", picked[0].id, "rejected", { ids: picked.map((x) => x.id), reason: why });
  revalidatePath("/", "layout");
  return { count: picked.length };
}

/** Rút lại khi kế toán chưa lập lệnh: người đề nghị, hoặc điều hành phụ trách mọi booking trong đề nghị (nhận bàn giao tour thì vẫn sửa được dịch vụ) */
export async function withdrawRequest(id: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const { requests, lines } = await payRequestsData();
  const req = requests.find((x) => x.id === id);
  if (!req) return { error: "Không tìm thấy đề nghị" };
  if (req.status !== "PENDING") return { error: "Kế toán đã lập lệnh — nhờ kế toán từ chối nếu cần" };
  if (!canWithdrawRequest(user, req, lines, (await db()).bookings)) return { error: "Chỉ người đề nghị hoặc điều hành phụ trách rút được" };
  const gone = await (await sql()).query("DELETE FROM app.payment_request WHERE id = $1 AND status = 'PENDING' RETURNING id", [id]);
  if (!gone.length) return { error: "Kế toán vừa xử lý đề nghị này — tải lại trang" };
  await audit(user.id, "payment_request", id, "withdraw", { amount: req.amount });
  revalidatePath("/", "layout");
  return {};
}
