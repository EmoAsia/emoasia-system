import { shiftDates } from "../domain/resources";
import { servicesWithMoney } from "./pay-guard";
import { dropFromRequests } from "./payment-requests";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { diffForm, formItemFromService, planFormFromQuote, planOpsSync, snapshotOf, type FormDiff, type FormItem, type FormSnap, type FormVersion } from "@/lib/domain/booking-form";
import type { Booking, OpsService, SupplierPayment } from "@/lib/domain/types";
import type { QuoteLine } from "@/lib/domain/quote";
import { fromRow, insertMany, insertRow, updateRow } from "./rows";
import { sql, type Query } from "./sql";

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;

/** Booking form của 1 booking: dòng nháp + các bản đã gửi (mới nhất cuối) — cache theo request */
export const loadBookingForm = cache(async (bookingId: string): Promise<{ items: FormItem[]; versions: FormVersion[] }> => {
  const s = await sql();
  const [items, versions] = await Promise.all([
    s.query("SELECT * FROM app.booking_form_item WHERE booking_id = $1 ORDER BY date NULLS LAST, sort", [bookingId]).then((r) => r.map((x) => normItem(fromRow<FormItem>(x)))),
    s.query(`SELECT *, ${ts("sent_at")} FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version`, [bookingId]).then((r) =>
      r.map((x) => {
        const v = fromRow<FormVersion>(x);
        return { ...v, items: (v.items ?? []).map((i) => normItem(i as FormItem)) };
      }),
    ),
  ]);
  return { items, versions };
});

/** Số bản đã gửi + có thay đổi chưa gửi không, cho nhiều booking (thanh mục, Hôm nay) */
export async function formVersionCounts(q: Query): Promise<Map<string, number>> {
  const rows = await q<{ booking_id: string; v: number }>("SELECT booking_id, max(version)::int AS v FROM app.booking_form_version GROUP BY booking_id");
  return new Map(rows.map((r) => [r.booking_id, Number(r.v)]));
}

function normItem<T extends Partial<FormItem>>(x: T): T {
  const o = { ...x } as Record<string, unknown>;
  for (const k of Object.keys(o)) if (o[k] === null) delete o[k];
  o.quantity = Number(o.quantity) || 0;
  o.sort = Number(o.sort) || 0;
  return o as T;
}

/** Bản đã gửi gần nhất + so với nháp hiện tại */
export function formState(items: FormItem[], versions: FormVersion[]): { last?: FormVersion; draft: FormSnap[]; diff: FormDiff } {
  const last = versions.at(-1);
  const draft = snapshotOf(items);
  return { last, draft, diff: diffForm(last?.items, draft) };
}

/**
 * Lúc chốt / đặt revision chính lần đầu: dòng Phiếu điều tour sinh từ báo giá + dòng Booking form tương ứng (nối form_item_id).
 * Phiếu điều tour vẫn sinh sẵn để có giá vốn dự kiến; điều hành chỉ thấy sau khi sales gửi.
 */
export async function insertServicesWithForm(q: Query, bookingId: string, services: Omit<OpsService, "id" | "bookingId">[], startSort = 0) {
  const withIds = services.map((s, i) => ({ s, itemId: randomUUID(), sort: startSort + i + 1 }));
  await insertMany(q, "booking_form_item", withIds.map(({ s, itemId, sort }) => ({ id: itemId, bookingId, ...formItemFromService(s, sort) })));
  await insertMany(q, "ops_service", withIds.map(({ s, itemId }) => ({ ...s, bookingId, formItemId: itemId })));
}

/**
 * Gửi điều hành / Gửi cập nhật: chụp nháp thành bản mới, áp lên Phiếu điều tour (dòng chưa đặt tự cập nhật / thêm / xoá;
 * dòng đã đặt → Cần đổi / Cần huỷ), dọn dòng nháp đã bỏ. Trả về số bản + thay đổi so với bản trước.
 */
export async function sendFormVersion(
  q: Query,
  b: Pick<Booking, "id" | "acceptedQuoteId" | "formNote">,
  userId: string,
  ctx: { services: OpsService[]; supplierPayments: SupplierPayment[]; quoteLines: QuoteLine[] },
): Promise<{ version: number; diff: FormDiff }> {
  const items = (await q("SELECT * FROM app.booking_form_item WHERE booking_id = $1", [b.id])).map((x) => normItem(fromRow<FormItem>(x)));
  const prevRow = (await q("SELECT version, items FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version DESC LIMIT 1", [b.id]))[0] as { version: number; items: FormSnap[] } | undefined;
  const prev = prevRow ? (prevRow.items ?? []).map((i) => normItem(i)) : undefined;
  const next = snapshotOf(items);
  const version = (prevRow ? Number(prevRow.version) : 0) + 1;
  const diff = diffForm(prev, next);
  await insertRow(q, "booking_form_version", { bookingId: b.id, version, items: JSON.stringify(next), note: b.formNote, fromQuoteId: b.acceptedQuoteId, sentById: userId });
  const services = ctx.services.filter((s) => s.bookingId === b.id);
  const paid = new Set(ctx.supplierPayments.map((p) => p.opsServiceId));
  const plan = planOpsSync(next, prev, services, version, paid);
  for (const u of plan.update) await updateRow(q, "ops_service", u.id, nullable(u.patch));
  if (plan.remove.length) {
    // Dòng chưa đặt nhưng từng có giao dịch (đã huỷ) hoặc đang trong đề nghị thanh toán: giữ dòng, chuyển Huỷ — không xoá lịch sử tiền
    const keep = await servicesWithMoney(q, plan.remove);
    for (const id of keep) await updateRow(q, "ops_service", id, { status: "CANCELLED" });
    await dropFromRequests(q, b as Booking, { id: userId }, [...keep], `Booking form v${version} bỏ dịch vụ`);
    await q("DELETE FROM app.ops_service WHERE id = ANY($1::uuid[])", [plan.remove.filter((id) => !keep.has(id))]);
  }
  for (const c of plan.change) await updateRow(q, "ops_service", c.id, { pendingAction: "CHANGE", pendingDetail: JSON.stringify(c.detail) });
  for (const id of plan.settled) await updateRow(q, "ops_service", id, { pendingAction: null, pendingDetail: null });
  for (const id of plan.cancel) await updateRow(q, "ops_service", id, { pendingAction: "CANCEL", pendingDetail: JSON.stringify({ version }) });
  const lines = new Map(ctx.quoteLines.map((l) => [l.id, l]));
  await insertMany(q, "ops_service", plan.insert.map((it) => {
    const l = it.quoteLineId ? lines.get(it.quoteLineId) : undefined;
    return {
      bookingId: b.id, formItemId: it.id, category: it.category, date: it.date, checkOut: it.checkOut, region: it.region, description: it.description,
      detail: it.detail, quantity: it.quantity, note: it.note, status: "PENDING", unitPrice: l?.unitCost ?? 0, productId: l?.productId ?? undefined, quoteLineId: it.quoteLineId,
    };
  }));
  // Đổi revision chính: dịch vụ không đổi cũng trỏ sang dòng của bản mới, không thì phiếu ghi "ngoài BG" và mất vốn báo giá
  await q(
    `UPDATE app.ops_service o SET quote_line_id = f.quote_line_id FROM app.booking_form_item f
     WHERE f.id = o.form_item_id AND o.booking_id = $1 AND NOT f.removed AND f.quote_line_id IS NOT NULL AND o.quote_line_id IS DISTINCT FROM f.quote_line_id`,
    [b.id],
  );
  await q("DELETE FROM app.booking_form_item WHERE booking_id = $1 AND removed", [b.id]);
  return { version, diff };
}

/** Dòng nằm trong ngày tour (dòng đặt ngoài tour — đêm trước / sau — người soạn tự chỉnh, không dời theo) */
export const inTour = (x: { date?: string | null }, b: Pick<Booking, "startDate" | "endDate">) => !!x.date && x.date >= b.startDate && x.date <= b.endDate;

/**
 * Dời ngày Booking form theo tour: dòng nháp + bản đã gửi gần nhất (mốc so sánh cho lần gửi sau — không dời thì
 * "Gửi cập nhật" sau khi dời tour coi mọi dòng là dòng mới). `only` = chỉ dòng trong ngày tour cũ. Trả về số dòng nháp đã dời.
 */
export async function shiftForm(q: Query, bookingId: string, delta: number, only?: Pick<Booking, "startDate" | "endDate">): Promise<number> {
  const keys = ["date", "checkOut"] as const;
  const ok = (x: { date?: string }) => !only || inTour(x, only);
  const items = (await q("SELECT * FROM app.booking_form_item WHERE booking_id = $1", [bookingId])).map((x) => normItem(fromRow<FormItem>(x))).filter(ok);
  let n = 0;
  for (const x of items) {
    const patch = shiftDates(x as unknown as Record<string, unknown>, [...keys], delta);
    if (!Object.keys(patch).length) continue;
    await updateRow(q, "booking_form_item", x.id, patch);
    n++;
  }
  const last = (await q("SELECT id, items FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version DESC LIMIT 1", [bookingId]))[0] as { id: string; items: FormSnap[] } | undefined;
  if (last) await updateRow(q, "booking_form_version", last.id, { items: JSON.stringify((last.items ?? []).map((x) => (ok(x) ? { ...x, ...shiftDates(x as unknown as Record<string, unknown>, [...keys], delta) } : x))) });
  return n;
}

/** Trường trống → NULL khi cập nhật */
function nullable(p: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === undefined || v === "" ? null : v]));
}

/**
 * Đổi revision chính: cập nhật dòng nháp Booking form theo dịch vụ của revision mới (`planFormFromQuote`).
 * Dòng bỏ đã có trong bản gửi → đánh dấu bỏ (hiện "BỎ" tới lần gửi sau); chưa gửi bao giờ → xoá.
 * Phiếu điều tour không đổi ở đây — sales "Gửi cập nhật" thì mới áp.
 */
export async function applyQuoteToForm(q: Query, bookingId: string, services: Omit<OpsService, "id" | "bookingId">[]) {
  const items = (await q("SELECT * FROM app.booking_form_item WHERE booking_id = $1", [bookingId])).map((x) => normItem(fromRow<FormItem>(x)));
  const last = (await q("SELECT items FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version DESC LIMIT 1", [bookingId]))[0] as { items: FormSnap[] } | undefined;
  const sent = new Set((last?.items ?? []).map((x) => x.id));
  const plan = planFormFromQuote(items, services.map((s) => { const { sort: _s, ...x } = formItemFromService(s, 0); return x; }));
  for (const u of plan.update) await updateRow(q, "booking_form_item", u.id, { ...nullable(u.patch), updatedAt: new Date() });
  for (const id of plan.remove) {
    if (sent.has(id)) await updateRow(q, "booking_form_item", id, { removed: true, updatedAt: new Date() });
    else await q("DELETE FROM app.booking_form_item WHERE id = $1", [id]);
  }
  const maxSort = Math.max(0, ...items.map((x) => x.sort));
  await insertMany(q, "booking_form_item", plan.add.map((x, i) => ({ ...x, bookingId, sort: maxSort + i + 1 })));
  return { added: plan.add.length, changed: plan.update.filter((u) => Object.keys(u.patch).some((k) => k !== "quoteLineId")).length, removed: plan.remove.length };
}
