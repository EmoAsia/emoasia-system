import { saleLock } from "@/lib/domain/booking-state";
import { PayError, servicesWithMoney } from "./pay-guard";
import { dropFromRequests } from "./payment-requests";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { CLEARED_PAYEE, diffForm, diffSummary, formItemFromService, otherService, planFormFromQuote, planOpsSync, snapshotOf, type FormDiff, type FormItem, type FormSnap, type FormVersion } from "@/lib/domain/booking-form";
import type { Booking, OpsService } from "@/lib/domain/types";
import { moveGuideAssignment, type GuideRow } from "./guide-assign";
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

/**
 * Bản đã gửi gần nhất so với nháp hiện tại. `unsent` = số thay đổi điều hành chưa nhận (dòng, ghi chú chung, số khách);
 * `pax` = số khách lúc gửi khi booking đã đổi số khách.
 */
export function formState(items: FormItem[], versions: FormVersion[], b: Pick<Booking, "adults" | "children" | "formNote">) {
  const last = versions.at(-1);
  const diff: FormDiff = diffForm(last?.items, snapshotOf(items));
  const pax = last?.adults !== undefined && (last.adults !== b.adults || (last.children ?? 0) !== b.children) ? last.adults + (last.children ?? 0) : undefined;
  const { added, changed, removed } = diff.counts;
  const unsent = last ? added + changed + removed + ((b.formNote ?? "") !== (last.note ?? "") ? 1 : 0) + (pax !== undefined ? 1 : 0) : 0;
  return { last, diff, pax, unsent };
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

/** Dịch vụ sinh từ bản chính, theo dòng báo giá (`mainQuoteServices`) — điền sẵn NCC + giá NCC cho dòng mới trên phiếu */
export type ServiceFill = Map<string, Pick<OpsService, "supplierId" | "supplierName" | "unitPrice" | "productId">>;

/**
 * Gửi điều hành / Gửi cập nhật: chụp nháp thành bản mới, áp lên Phiếu điều tour (dòng chưa đặt tự cập nhật / thêm / xoá;
 * dòng đã đặt → Cần đổi / Cần huỷ), dọn dòng nháp đã bỏ. Khoá booking rồi đọc lại phiếu, nháp: bấm đúp không ra hai bản trùng số,
 * dòng điều hành vừa đặt không bị coi là chưa đặt. `summary`: câu báo điều hành (thay đổi so với bản trước, ghi chú chung, số khách,
 * dòng phải chọn lại NCC, guide trùng lịch). `force`: vẫn gửi khi nội dung không đổi (đổi bản chính nên phải nối lại dòng báo giá).
 */
export async function sendFormVersion(q: Query, bookingId: string, userId: string, fill: ServiceFill = new Map(), force = true): Promise<{ version: number; diff: FormDiff; summary: string }> {
  const b = fromRow<Booking>((await q("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [bookingId]))[0]);
  const lock = saleLock(b);
  if (lock) throw new PayError(lock);
  const items = (await q("SELECT * FROM app.booking_form_item WHERE booking_id = $1", [b.id])).map((x) => normItem(fromRow<FormItem>(x)));
  const prevRow = (await q("SELECT version, items, note, adults, children FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version DESC LIMIT 1", [b.id]))[0] as { version: number; items: FormSnap[]; note: string | null; adults: number | null; children: number | null } | undefined;
  const prev = prevRow ? (prevRow.items ?? []).map((i) => normItem(i)) : undefined;
  const next = snapshotOf(items);
  const version = (prevRow ? Number(prevRow.version) : 0) + 1;
  const diff = diffForm(prev, next);
  const noteChanged = !!prevRow && (prevRow.note ?? "").trim() !== (b.formNote ?? "").trim();
  const paxChanged = !!prevRow && prevRow.adults !== null && (prevRow.adults !== b.adults || (prevRow.children ?? 0) !== b.children);
  if (!force && prevRow && !diff.dirty && !noteChanged && !paxChanged) throw new PayError(`Không có thay đổi nào so với v${prevRow.version}`);
  await insertRow(q, "booking_form_version", { bookingId: b.id, version, items: JSON.stringify(next), note: b.formNote, adults: b.adults, children: b.children, fromQuoteId: b.acceptedQuoteId, sentById: userId });
  const services = (await q("SELECT * FROM app.ops_service WHERE booking_id = $1 ORDER BY id FOR UPDATE", [b.id])).map((x) => fromRow<OpsService>(x));
  // Đã trả tiền hoặc đang đề nghị thanh toán: như dòng đã đặt — điều hành xử lý Cần đổi / Cần huỷ, không tự đổi / huỷ
  const paid = new Set((await q<{ id: string }>(
    `SELECT ops_service_id AS id FROM app.fin_txn WHERE booking_id = $1 AND ops_service_id IS NOT NULL AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND') AND voided_at IS NULL
     UNION SELECT l.ops_service_id FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id WHERE l.booking_id = $1 AND l.ops_service_id IS NOT NULL AND r.status IN ('PENDING', 'ORDERED')`, [b.id])).map((x) => x.id));
  const plan = planOpsSync(next, prev, services, version, paid);
  const cleared: string[] = [];
  for (const u of plan.update) {
    const old = services.find((s) => s.id === u.id)!;
    const other = otherService(old, u.patch) && !!(old.supplierId || old.resourceId || old.supplierName || Number(old.unitPrice));
    if (other) cleared.push(u.patch.description ?? old.description);
    await updateRow(q, "ops_service", u.id, { ...(other ? CLEARED_PAYEE : {}), ...nullable(u.patch) });
  }
  // Dòng Guide đổi ngày / bị bỏ → lịch phân công của guide theo cùng
  const clashes: string[] = [];
  const guides = async (id: string, patch: Partial<GuideRow>) => {
    const old = services.find((s) => s.id === id);
    const c = old && (await moveGuideAssignment(q, { bookingId: b.id, userId }, id, old, { ...old, ...patch }));
    if (c) clashes.push(c);
  };
  for (const u of plan.update) await guides(u.id, otherService(services.find((s) => s.id === u.id)!, u.patch) ? { ...u.patch, resourceId: null } : u.patch);
  if (plan.remove.length) {
    // Dòng chưa đặt nhưng từng có giao dịch (đã huỷ) hoặc đang trong đề nghị thanh toán: giữ dòng, chuyển Huỷ — không xoá lịch sử tiền
    const keep = await servicesWithMoney(q, plan.remove);
    for (const id of keep) await updateRow(q, "ops_service", id, { status: "CANCELLED" });
    await dropFromRequests(q, b, { id: userId }, [...keep], `Booking form v${version} bỏ dịch vụ`);
    await q("DELETE FROM app.ops_service WHERE id = ANY($1::uuid[])", [plan.remove.filter((id) => !keep.has(id))]);
    for (const id of plan.remove) await guides(id, { status: "CANCELLED" });
  }
  for (const c of plan.change) await updateRow(q, "ops_service", c.id, { pendingAction: "CHANGE", pendingDetail: JSON.stringify(c.detail) });
  for (const id of plan.settled) await updateRow(q, "ops_service", id, { pendingAction: null, pendingDetail: null });
  for (const id of plan.cancel) await updateRow(q, "ops_service", id, { pendingAction: "CANCEL", pendingDetail: JSON.stringify({ version }) });
  const lineIds = plan.insert.flatMap((x) => (x.quoteLineId ? [x.quoteLineId] : []));
  const costs = new Map(lineIds.length ? (await q<{ id: string; unit_cost: number; product_id: string | null }>("SELECT id, unit_cost, product_id FROM app.quote_line WHERE id = ANY($1::uuid[])", [lineIds])).map((l) => [l.id, l]) : []);
  await insertMany(q, "ops_service", plan.insert.map((it) => {
    const f = it.quoteLineId ? fill.get(it.quoteLineId) : undefined;
    const l = it.quoteLineId ? costs.get(it.quoteLineId) : undefined;
    return {
      bookingId: b.id, formItemId: it.id, category: it.category, date: it.date, checkOut: it.checkOut, startTime: it.startTime, region: it.region, description: it.description,
      detail: it.detail, quantity: it.quantity, note: it.note, status: "PENDING", supplierId: f?.supplierId, supplierName: f?.supplierName,
      unitPrice: f?.unitPrice ?? Number(l?.unit_cost ?? 0), productId: f?.productId ?? l?.product_id ?? undefined, quoteLineId: it.quoteLineId,
    };
  }));
  // Đổi revision chính: dịch vụ không đổi cũng trỏ sang dòng của bản mới, không thì phiếu ghi "ngoài BG" và mất vốn báo giá
  await q(
    `UPDATE app.ops_service o SET quote_line_id = f.quote_line_id FROM app.booking_form_item f
     WHERE f.id = o.form_item_id AND o.booking_id = $1 AND NOT f.removed AND f.quote_line_id IS NOT NULL AND o.quote_line_id IS DISTINCT FROM f.quote_line_id`,
    [b.id],
  );
  await q("DELETE FROM app.booking_form_item WHERE booking_id = $1 AND removed", [b.id]);
  const changes = diff.dirty || !(noteChanged || paxChanged) ? [diffSummary(diff.counts)] : [];
  if (paxChanged) changes.push(`${b.adults + b.children} khách (trước ${prevRow!.adults! + (prevRow!.children ?? 0)})`);
  if (noteChanged) changes.push(`ghi chú chung: ${b.formNote?.trim().slice(0, 300) || "(xoá)"}`);
  const summary = [changes.join(" · "), ...(cleared.length ? [`Chọn lại NCC, giá: ${cleared.join(", ")}`] : []), ...clashes].join(". ");
  return { version, diff, summary };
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
