/**
 * Tiền guide giữ hộ theo (guide × booking): tạm ứng + thu hộ khách − đã chi − đã hoàn. Hàm thuần, dùng ở Quyết toán guide,
 * Trả NCC, Chi của booking, Công nợ.
 */
import type { ID, OpsService, SupplierPayment } from "../types";
import { isLive } from "./txn";
import type { FinTxn } from "./types";

export interface GuideAdvance {
  resourceId: ID;
  bookingId?: ID;
  advance: number;
  /** Tiền khách guide thu hộ */
  collected: number;
  spend: number;
  returned: number;
  /** Guide còn giữ; âm = công ty còn nợ guide */
  outstanding: number;
}

/** Số tiền của giao dịch đối với guide: + guide nhận, − guide đã chi / hoàn lại; 0 = không liên quan */
const guideEffect = (t: Pick<FinTxn, "kind" | "amount" | "resourceId">): number =>
  !t.resourceId ? 0 : t.kind === "GUIDE_ADVANCE" || t.kind === "CUSTOMER_IN" ? t.amount : t.kind === "GUIDE_SPEND" || t.kind === "GUIDE_RETURN" ? -t.amount : 0;

/** Tạm ứng guide theo (guide, booking) */
export function guideAdvances(txns: FinTxn[]): GuideAdvance[] {
  const m = new Map<string, GuideAdvance>();
  for (const t of txns) {
    const v = guideEffect(t);
    if (!v || !isLive(t)) continue;
    const k = `${t.resourceId}|${t.bookingId ?? ""}`;
    const g = m.get(k) ?? { resourceId: t.resourceId!, bookingId: t.bookingId, advance: 0, collected: 0, spend: 0, returned: 0, outstanding: 0 };
    if (t.kind === "GUIDE_ADVANCE") g.advance += t.amount;
    else if (t.kind === "CUSTOMER_IN") g.collected += t.amount;
    else if (t.kind === "GUIDE_SPEND") g.spend += t.amount;
    else g.returned += t.amount;
    g.outstanding += v;
    m.set(k, g);
  }
  return [...m.values()];
}

/** Chưa quyết toán xong: guide còn giữ tiền hoặc công ty còn nợ guide */
export const isUnsettled = (g: Pick<GuideAdvance, "outstanding">) => Math.abs(g.outstanding) > 0.5;

/** Dòng dịch vụ người nhận tiền là guide (không có hồ sơ NCC) */
export const isGuideLine = (s: Pick<OpsService, "resourceId" | "supplierId" | "status" | "selfBooked" | "partnerPaid">) => !s.partnerPaid && !!s.resourceId && !s.supplierId && s.status !== "CANCELLED" && !s.selfBooked;

const amountOf = (s: Pick<OpsService, "unitPrice" | "quantity">) => (s.unitPrice || 0) * (s.quantity || 0);
/** Công guide trả sau tour; vé, ăn, chi hộ trả ngay trên tour nên tính trước */
export const byPayOrder = (a: Pick<OpsService, "category" | "date">, b: Pick<OpsService, "category" | "date">) =>
  Number(a.category === "GUIDE") - Number(b.category === "GUIDE") || (a.date ?? "9").localeCompare(b.date ?? "9");

/**
 * Chia tiền guide đang giữ vào các dòng guide sẽ trả (vé, ăn trước, công guide sau): phần đó đã ra khỏi quỹ,
 * không giục trả ở Trả NCC nữa — không thì cùng một bữa ăn vừa tạm ứng vừa trả thẳng.
 */
export function coverByGuide(services: OpsService[], leftOf: (s: OpsService) => number, held: { resourceId?: ID; bookingId?: ID; amount: number }[]): Map<ID, number> {
  const out = new Map<ID, number>();
  const pool = new Map<string, number>();
  for (const h of held) if (h.resourceId && h.bookingId) pool.set(`${h.resourceId}|${h.bookingId}`, (pool.get(`${h.resourceId}|${h.bookingId}`) ?? 0) + h.amount);
  if (![...pool.values()].some((v) => v > 0.5)) return out;
  for (const s of services.filter((x) => isGuideLine(x) && (pool.get(`${x.resourceId}|${x.bookingId}`) ?? 0) > 0.5).sort(byPayOrder)) {
    const k = `${s.resourceId}|${s.bookingId}`;
    const n = Math.min(pool.get(k)!, Math.max(0, leftOf(s)));
    if (n <= 0) continue;
    out.set(s.id, n);
    pool.set(k, pool.get(k)! - n);
  }
  return out;
}

const covers = new WeakMap<FinTxn[], { services: OpsService[]; map: Map<ID, number> }>();
/** Phần của từng dịch vụ đã nằm trong tiền guide đang giữ (nhớ theo bản dữ liệu) */
export function guideCover(d: { services: OpsService[]; supplierPayments: SupplierPayment[]; finTxns: FinTxn[] }): ReadonlyMap<ID, number> {
  const hit = covers.get(d.finTxns);
  if (hit?.services === d.services) return hit.map;
  const paid = new Map<ID, number>();
  for (const p of d.supplierPayments) paid.set(p.opsServiceId, (paid.get(p.opsServiceId) ?? 0) + p.amount);
  const map = coverByGuide(d.services, (s) => amountOf(s) - (paid.get(s.id) ?? 0), guideAdvances(d.finTxns).map((g) => ({ ...g, amount: g.outstanding })));
  covers.set(d.finTxns, { services: d.services, map });
  return map;
}

// ---------------- Quyết toán guide × booking ----------------

/** Loại dịch vụ guide hay trả hộ dù NCC là nhà hàng / điểm tham quan */
const ON_TOUR = ["MEAL", "TICKET", "VISA", "OTHER"];

export interface SettleLine { service: OpsService; amount: number; paid: number; left: number }
export interface GuideSettle {
  balance: GuideAdvance;
  /** Còn phải chi, người nhận là guide (cả phí huỷ trả cho guide) */
  mine: SettleLine[];
  /** Vé, ăn, khác của tour chưa trả, chưa đề nghị — guide có thể đã trả hộ */
  others: SettleLine[];
  /** Đã quyết toán bằng tiền guide giữ */
  done: { service: OpsService; amount: number }[];
  /** Nên tạm ứng thêm: vé + ăn + chi hộ − tiền guide đang giữ (công guide trả sau tour) */
  suggest: number;
}

export function guideSettle(
  resourceId: ID, bookingId: ID,
  d: { services: OpsService[]; supplierPayments: SupplierPayment[]; finTxns: FinTxn[] },
  requested: ReadonlyMap<ID, number> = new Map(),
): GuideSettle {
  const txns = d.finTxns.filter((t) => t.bookingId === bookingId);
  const balance = guideAdvances(txns).find((g) => g.resourceId === resourceId) ?? { resourceId, bookingId, advance: 0, collected: 0, spend: 0, returned: 0, outstanding: 0 };
  const services = d.services.filter((s) => s.bookingId === bookingId);
  const ids = new Set(services.map((s) => s.id));
  const paid = new Map<ID, number>();
  for (const p of d.supplierPayments) if (ids.has(p.opsServiceId)) paid.set(p.opsServiceId, (paid.get(p.opsServiceId) ?? 0) + p.amount);
  const line = (s: OpsService): SettleLine => ({ service: s, amount: amountOf(s), paid: paid.get(s.id) ?? 0, left: amountOf(s) - (paid.get(s.id) ?? 0) });
  const open = services.filter((s) => s.status !== "CANCELLED" && !s.selfBooked && !s.partnerPaid).map(line).filter((l) => l.left > 0.5).sort((a, b) => byPayOrder(a.service, b.service));
  const mine = open.filter((l) => l.service.resourceId === resourceId && isGuideLine(l.service));
  const others = open.filter((l) => !l.service.resourceId && ON_TOUR.includes(l.service.category) && !((requested.get(l.service.id) ?? 0) > 0.5));
  const spent = new Map<ID, number>();
  for (const t of txns) if (isLive(t) && t.kind === "GUIDE_SPEND" && t.resourceId === resourceId && t.opsServiceId) spent.set(t.opsServiceId, (spent.get(t.opsServiceId) ?? 0) + t.amount);
  const done = services.filter((s) => spent.has(s.id)).map((s) => ({ service: s, amount: spent.get(s.id)! })).sort((a, b) => byPayOrder(a.service, b.service));
  const onTour = mine.filter((l) => l.service.category !== "GUIDE" && l.service.category !== "CANCELLATION").reduce((t, l) => t + l.left, 0);
  return { balance, mine, others, done, suggest: Math.max(0, Math.round(onTour - Math.max(0, balance.outstanding))) };
}

type GuideSource = { services: OpsService[]; finTxns: FinTxn[]; assignments: { bookingId: ID; resourceId: ID }[]; resources: { id: ID; kind: string }[] };
const guidesOf = new WeakMap<FinTxn[], { d: Omit<GuideSource, "finTxns">; map: Map<ID, ID[]> }>();
/** Guide có liên quan tiền tới booking: người nhận tiền của dịch vụ, được phân công, hoặc đang giữ tiền (nhớ theo bản dữ liệu) */
export function bookingGuideIds(bookingId: ID, d: GuideSource): ID[] {
  let hit = guidesOf.get(d.finTxns);
  if (!hit || hit.d.services !== d.services || hit.d.assignments !== d.assignments || hit.d.resources !== d.resources) {
    const guides = new Set(d.resources.filter((r) => r.kind === "GUIDE").map((r) => r.id));
    const map = new Map<ID, ID[]>();
    const add = (b?: ID, r?: ID) => {
      if (!b || !r || !guides.has(r)) return;
      const xs = map.get(b);
      if (!xs) map.set(b, [r]);
      else if (!xs.includes(r)) xs.push(r);
    };
    for (const s of d.services) if (s.status !== "CANCELLED") add(s.bookingId, s.resourceId);
    for (const a of d.assignments) add(a.bookingId, a.resourceId);
    for (const t of d.finTxns) if (isLive(t)) add(t.bookingId, t.resourceId);
    guidesOf.set(d.finTxns, (hit = { d: { services: d.services, assignments: d.assignments, resources: d.resources }, map }));
  }
  return hit.map.get(bookingId) ?? [];
}
