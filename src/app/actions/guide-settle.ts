"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordTxn } from "@/lib/data/fin-txn";
import { fundOptionsOf } from "@/lib/data/funds";
import { assertPayable, guideHeld, lockBookings, lockServices, PayError, txOrError } from "@/lib/data/pay-guard";
import { createGuideRequest } from "@/lib/data/payment-requests";
import { audit, db, getBooking } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { notifyFinance } from "@/lib/data/trip-notify";
import { todayISO } from "@/lib/domain/dates";
import { stripThousands } from "@/lib/domain/money-text";
import { canManageFinance, canOperateBooking, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./finance";

const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày").refine((v) => v <= todayISO(), "Ngày không sau hôm nay");
const text = z.string().trim().max(500).optional().transform((v) => v || undefined);
const uuidOpt = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

async function load(bookingId: string, resourceId: string) {
  const user = await requireUser();
  const b = await getBooking(bookingId);
  if (!b || !canSeeBooking(user, b)) return { error: "Không tìm thấy booking" } as const;
  if (!(canOperateBooking(user, b) || canManageFinance(user))) return { error: "Chỉ điều hành phụ trách hoặc Kế toán ghi được tiền guide" } as const;
  if (b.opsStatus === "NOT_SENT") return { error: "Booking chưa gửi điều hành" } as const;
  const d = await db();
  const guide = d.resources.find((r) => r.id === resourceId && r.kind === "GUIDE");
  if (!guide) return { error: "Chọn guide" } as const;
  return { user, b, d, guide } as const;
}

const AdvanceSchema = z.object({
  resourceId: z.string().uuid("Chọn guide"),
  amount: z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Nhập số tiền")),
  date: dateText.optional(),
  accountId: uuidOpt,
  method: text,
  payeeInfo: text,
  note: text,
});

/** Tạm ứng guide: Kế toán / Quản lý chi thẳng từ quỹ; điều hành gửi đề nghị (D26) */
export async function advanceGuide(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const p = AdvanceSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = p.data;
  const r = await load(bookingId, v.resourceId);
  if ("error" in r) return { error: r.error };
  const { b, d, guide } = r;
  if (b.status === "CANCELLED") return { error: "Booking đã huỷ" };
  const direct = canManageFinance(user);
  if (direct && fundOptionsOf(d)?.length && !fundOptionsOf(d)!.some((f) => f.id === v.accountId)) return { fieldErrors: { accountId: "Chọn quỹ" } };
  const res = await txOrError(await sql(), async (q) => {
    if (!direct) return createGuideRequest(q, b, user.id, { kind: "ADVANCE", resourceId: guide.id, amount: v.amount, note: v.note, payeeInfo: v.payeeInfo, guideName: guide.name });
    await lockBookings(q, [b.id]);
    const id = await recordTxn(q, { kind: "GUIDE_ADVANCE", date: v.date ?? todayISO(), amount: Math.round(v.amount), resourceId: guide.id, bookingId: b.id, accountId: v.accountId, method: v.method, note: v.note, createdById: user.id });
    await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Tạm ứng guide ${guide.name}: ${vnd(v.amount)}`, byId: user.id });
    return id;
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, direct ? "fin_txn" : "payment_request", res.value, "create", { kind: "GUIDE_ADVANCE", amount: v.amount, bookingId: b.id, resourceId: guide.id });
  revalidatePath("/", "layout");
  return { ok: true };
}

const money = z.number().positive().max(1e12);
const SettleSchema = z.object({
  date: dateText,
  /** Số guide đang giữ lúc mở trang: khác số hiện tại = có người vừa ghi (hoặc bấm hai lần) → không ghi đè */
  held: z.number(),
  /** `due`: còn phải trả lúc mở trang; `actual`: thực chi */
  items: z.array(z.object({ serviceId: z.string().uuid(), due: z.number(), actual: money })).max(200),
  extras: z.array(z.object({ category: z.enum(["MEAL", "TICKET", "TRANSPORT", "GUIDE", "OTHER"]), description: z.string().trim().min(1, "Nhập nội dung khoản phát sinh").max(300), amount: money })).max(50),
  /** Guide nộp lại tiền thừa vào quỹ */
  giveBack: z.object({ amount: money, accountId: uuidOpt }).optional(),
  /** Công ty chi bù phần guide trả quá: Kế toán chi thẳng từ quỹ, điều hành gửi đề nghị */
  topUp: z.object({ amount: money, accountId: uuidOpt, payeeInfo: text }).optional(),
  note: text,
});

/**
 * Quyết toán guide × booking: ghi thực chi cho từng dịch vụ (GUIDE_SPEND), thêm khoản phát sinh thành dòng phiếu điều tour,
 * rồi xử lý phần chênh — thừa thì hoàn ứng, thiếu thì chi bù. Thực chi khác dự kiến → chi phí của dòng theo thực chi.
 */
export async function settleGuide(bookingId: string, resourceId: string, input: z.input<typeof SettleSchema>): Promise<{ error?: string; ok?: boolean }> {
  const r = await load(bookingId, resourceId);
  if ("error" in r) return { error: r.error };
  const { user, b, d, guide } = r;
  const p = SettleSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const v = p.data;
  if (!v.items.length && !v.extras.length && !v.giveBack && !v.topUp) return { error: "Chưa có khoản nào để ghi" };
  const direct = canManageFinance(user);
  const funds = fundOptionsOf(d);
  const badFund = (id?: string) => !!funds?.length && !funds.some((f) => f.id === id);
  if (v.giveBack && badFund(v.giveBack.accountId)) return { error: "Chọn quỹ nhận tiền hoàn ứng" };
  if (v.topUp && direct && badFund(v.topUp.accountId)) return { error: "Chọn quỹ chi bù" };
  const closed = b.opsStatus === "COMPLETED";
  if (closed && v.extras.length) return { error: "Tour đã hoàn tất, chi phí đã khoá — mở lại tour để thêm khoản phát sinh" };
  const res = await txOrError(await sql(), async (q) => {
    await lockBookings(q, [b.id]);
    const before = await guideHeld(q, b.id, guide.id);
    if (Math.abs(before - v.held) > 0.5) throw new PayError("Số liệu vừa thay đổi — tải lại trang rồi ghi lại");
    const pay = await settleLines(q, b.id, user.id, v.items, closed);
    for (const x of v.extras) {
      const serviceId = await insertRow(q, "ops_service", { bookingId: b.id, category: x.category, resourceId: guide.id, supplierName: guide.name, description: x.description, date: v.date > b.endDate ? b.endDate : v.date, status: "BOOKED", unitPrice: x.amount, quantity: 1 });
      pay.push({ serviceId, amount: x.amount });
    }
    await assertPayable(q, pay, { byGuide: true });
    for (const x of pay) await recordTxn(q, { kind: "GUIDE_SPEND", date: v.date, amount: x.amount, opsServiceId: x.serviceId, bookingId: b.id, resourceId: guide.id, note: v.note, createdById: user.id });
    const held = await guideHeld(q, b.id, guide.id);
    const log = [pay.length ? `chi ${pay.length} khoản ${vnd(pay.reduce((t, x) => t + x.amount, 0))}` : ""];
    if (v.giveBack) {
      const [w] = await q<{ n: number }>("SELECT coalesce(sum(amount), 0) AS n FROM app.fin_txn WHERE booking_id = $1 AND resource_id = $2 AND kind = 'GUIDE_RETURN' AND needs_confirm AND voided_at IS NULL", [b.id, guide.id]);
      if (v.giveBack.amount > held - Number(w.n) + 0.5) throw new PayError(`Guide chỉ còn giữ ${vnd(Math.max(0, held - Number(w.n)))} — không hoàn ứng quá số này`);
      await recordTxn(q, { kind: "GUIDE_RETURN", date: v.date, amount: v.giveBack.amount, resourceId: guide.id, bookingId: b.id, accountId: v.giveBack.accountId, note: v.note, createdById: user.id, ...(direct ? {} : { needsConfirm: true }) });
      if (!direct) await notifyFinance(q, b, user, `${user.name} báo guide ${guide.name} hoàn ứng ${vnd(v.giveBack.amount)} (${b.bookingNo}) — chờ xác nhận tiền về`);
      log.push(`hoàn ứng ${vnd(v.giveBack.amount)}${direct ? "" : " (chờ kế toán xác nhận)"}`);
    }
    if (v.topUp) {
      const owed = -(await guideHeld(q, b.id, guide.id, { withRequested: true }));
      if (v.topUp.amount > owed + 0.5) throw new PayError(owed > 0.5 ? `Công ty chỉ còn nợ guide ${vnd(owed)}` : "Công ty không còn nợ guide (đã có đề nghị chi bù, hoặc guide đang giữ tiền khách chờ xác nhận)");
      if (direct) await recordTxn(q, { kind: "GUIDE_ADVANCE", date: v.date, amount: v.topUp.amount, resourceId: guide.id, bookingId: b.id, accountId: v.topUp.accountId, note: "Chi bù sau quyết toán", createdById: user.id });
      else await createGuideRequest(q, b, user.id, { kind: "SETTLE", resourceId: guide.id, amount: v.topUp.amount, payeeInfo: v.topUp.payeeInfo, note: v.note, guideName: guide.name });
      log.push(`${direct ? "chi bù" : "đề nghị chi bù"} ${vnd(v.topUp.amount)}`);
    }
    await insertRow(q, "ops_log", { bookingId: b.id, date: todayISO(), content: `Quyết toán guide ${guide.name}: ${log.filter(Boolean).join(" · ")}`, byId: user.id });
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", b.id, "guide_settle", { resourceId: guide.id, items: v.items, extras: v.extras, giveBack: v.giveBack, topUp: v.topUp });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Thực chi khác số còn phải trả → sửa đơn giá dòng cho chi phí đúng bằng thực chi; dịch vụ guide đã trả coi như đã xác nhận */
async function settleLines(q: Query, bookingId: string, userId: string, items: { serviceId: string; due: number; actual: number }[], closed: boolean): Promise<{ serviceId: string; amount: number }[]> {
  if (!items.length) return [];
  const ids = items.map((x) => x.serviceId);
  await lockServices(q, ids);
  const rows = new Map((await q<{ id: string; description: string; status: string; quantity: number; amount: number; paid: number; asked: number }>(
    `SELECT s.id, s.description, s.status, s.quantity, s.unit_price * s.quantity AS amount,
            (SELECT coalesce(sum(CASE WHEN t.kind = 'SUPPLIER_REFUND' THEN -t.amount ELSE t.amount END), 0) FROM app.fin_txn t
              WHERE t.ops_service_id = s.id AND t.kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND', 'SUPPLIER_REFUND') AND t.voided_at IS NULL AND NOT t.needs_confirm) AS paid,
            (SELECT count(*)::int FROM app.payment_request_line l JOIN app.payment_request p ON p.id = l.request_id WHERE l.ops_service_id = s.id AND p.status IN ('PENDING', 'ORDERED')) AS asked
       FROM app.ops_service s WHERE s.id = ANY($1::uuid[]) AND s.booking_id = $2`, [ids, bookingId])).map((x) => [x.id, x]));
  for (const it of items) {
    const s = rows.get(it.serviceId);
    if (!s) throw new PayError("Có dịch vụ không còn trên phiếu điều tour — tải lại trang");
    if (s.asked) throw new PayError(`“${s.description}” đang có đề nghị thanh toán — rút đề nghị trước khi tính cho guide`);
    const left = Number(s.amount) - Number(s.paid);
    if (Math.abs(left - it.due) > 0.5) throw new PayError(`“${s.description}” vừa thay đổi — tải lại trang rồi ghi lại`);
    const patch: Record<string, unknown> = {};
    if (Math.abs(it.actual - left) > 0.5) {
      if (closed) throw new PayError(`Tour đã hoàn tất, chi phí đã khoá — mở lại tour để sửa “${s.description}” theo thực chi`);
      const qty = Number(s.quantity) || 1, total = Number(s.paid) + it.actual;
      Object.assign(patch, { unitPrice: total / qty, quantity: qty });
      await insertRow(q, "ops_log", { bookingId, date: todayISO(), content: `${s.description}: thực chi ${vnd(total)} (dự kiến ${vnd(Number(s.amount))})`, byId: userId });
    }
    if (!closed && !["BOOKED", "CANCELLED"].includes(s.status)) patch.status = "BOOKED";
    await updateRow(q, "ops_service", s.id, patch);
  }
  return items.map((x) => ({ serviceId: x.serviceId, amount: x.actual }));
}
