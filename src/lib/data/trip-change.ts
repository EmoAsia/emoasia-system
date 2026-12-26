import type { FormItem, FormSnap } from "@/lib/domain/booking-form";
import type { CustomerInvoice } from "@/lib/domain/invoice";
import type { Quote } from "@/lib/domain/quote";
import { planTripChange, type TripBasis, type TripImpact, type TripRows } from "@/lib/domain/trip-change";
import type { Assignment } from "@/lib/domain/resources";
import type { Flight } from "@/lib/domain/flights";
import type { Booking, OpsService } from "@/lib/domain/types";
import { invoiceDefaults } from "@/lib/invoice-create";
import { catalogCost, priceVnd, supplierPriceFor } from "@/lib/domain/catalog";
import { diffDays } from "@/lib/domain/dates";
import { capHold } from "./booking-hold";
import { PayError } from "./pay-guard";
import { pricesByProduct, type DB } from "./repo";
import { fromRow, updateRow } from "./rows";
import type { Query } from "./sql";

const basisOf = (b: Booking): TripBasis => ({
  startDate: b.startDate, endDate: b.endDate, adults: b.adults, children: b.children,
  landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare, currency: b.currency, fxRate: b.fxRate,
});

/** Danh mục để lấy lại giá theo ngày mới — tải (`dbWithCatalog`) TRƯỚC khi mở transaction */
type PriceCatalog = Pick<DB, "products" | "productPrices" | "settings">;
export interface TripChangeOpts {
  /** Đổi ngày đến: dời dịch vụ theo hay giữ; trống = tự suy (`shiftDelta`) */
  shift?: boolean;
  cat?: PriceCatalog;
  /** Bản chính mới khi giá đổi theo bản đó */
  main?: Quote;
}

/** Đơn giá đang đúng giá danh mục (chuẩn hoặc giá riêng của NCC) ngày cũ → giá cùng loại ở ngày mới */
function priceAtOf(cat: PriceCatalog, services: OpsService[], was: number, usdRates: number[]): NonNullable<TripRows["priceAt"]> {
  const ids = new Set(services.map((s) => s.productId));
  const products = new Map(cat.products.filter((p) => ids.has(p.id)).map((p) => [p.id, p]));
  const prices = pricesByProduct(cat.productPrices);
  return (s, to, pax) => {
    const p = s.productId ? products.get(s.productId) : undefined;
    const now = Number(s.unitPrice);
    if (!p || !s.date || !to.date || !(now > 0)) return undefined;
    const ps = prices.get(p.id) ?? [];
    const nights = s.checkOut ? Math.max(1, diffDays(s.date, s.checkOut)) : undefined;
    const own = (date: string, n: number) => (s.supplierId && !p.supplierId ? supplierPriceFor(ps, p, s.supplierId, date, n) : undefined);
    const std = (date: string, n: number, usdRate: number) => catalogCost(ps, p.unit, date, { usdRate, pax: n, nights, oldPct: cat.settings.oldPricePct });
    for (const usd of usdRates) {
      const a = own(s.date, was);
      if ((a ? priceVnd(a, usd) : std(s.date, was, usd)) !== now) continue;
      const b = a ? own(to.date, pax) : undefined;
      const next = a ? b && priceVnd(b, usd) : std(to.date, pax, usd);
      return next && next !== now ? next : undefined;
    }
    return undefined;
  };
}

/** Mọi thứ ăn theo ngày / số khách của 1 booking, đọc qua `q` (trong transaction lúc lưu, ngoài transaction lúc xem trước) */
async function tripRows(q: Query, b: Booking, opts: TripChangeOpts): Promise<TripRows> {
  const all = async <T>(text: string) => (await q(text, [b.id])).map((x) => fromRow<T>(x));
  const services = await all<OpsService>("SELECT * FROM app.ops_service WHERE booking_id = $1 ORDER BY date NULLS LAST, id");
  const items = await all<FormItem>("SELECT * FROM app.booking_form_item WHERE booking_id = $1 ORDER BY date NULLS LAST, sort");
  const [last] = await all<{ items: FormSnap[] }>("SELECT items FROM app.booking_form_version WHERE booking_id = $1 ORDER BY version DESC LIMIT 1");
  const assignments = await all<Assignment & { name: string }>("SELECT a.*, r.name FROM app.resource_assignment a JOIN app.resource r ON r.id = a.resource_id WHERE a.booking_id = $1");
  const busy = await all<Assignment & { booking: string }>(
    `SELECT a.*, b.booking_no AS booking FROM app.resource_assignment a JOIN app.booking b ON b.id = a.booking_id
      WHERE a.booking_id <> $1 AND b.status <> 'CANCELLED' AND a.resource_id IN (SELECT resource_id FROM app.resource_assignment WHERE booking_id = $1)`,
  );
  const invoices = await all<CustomerInvoice>("SELECT * FROM app.customer_invoice WHERE booking_id = $1 ORDER BY created_at");
  const money = await q("SELECT 1 FROM app.fin_txn WHERE booking_id = $1 AND kind IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND voided_at IS NULL LIMIT 1", [b.id]);
  const quotes = await all<Quote>("SELECT * FROM app.quote WHERE booking_id = $1");
  const main = quotes.find((x) => x.id === b.acceptedQuoteId);
  const flights = await all<Flight>("SELECT * FROM app.booking_flight WHERE booking_id = $1 ORDER BY dep_date");
  const ids = async (text: string) => (await q<{ id: string }>(text, [b.id])).map((x) => x.id);
  const paidServices = await ids("SELECT DISTINCT ops_service_id AS id FROM app.fin_txn WHERE booking_id = $1 AND ops_service_id IS NOT NULL AND kind IN ('SUPPLIER_PAY', 'GUIDE_SPEND') AND voided_at IS NULL");
  const requestedServices = await ids(
    "SELECT DISTINCT l.ops_service_id AS id FROM app.payment_request_line l JOIN app.payment_request r ON r.id = l.request_id WHERE l.booking_id = $1 AND l.ops_service_id IS NOT NULL AND r.status IN ('PENDING', 'ORDERED')",
  );
  const splitOf = (x?: Quote) => invoiceDefaults({ usdRate: 0 }, x).split;
  return {
    services, items, sent: last?.items, assignments, busy, invoices, hasMoney: money.length > 0, split: splitOf(main), nextSplit: opts.main && splitOf(opts.main), quotes, flights, paidServices, requestedServices,
    priceAt: opts.cat && priceAtOf(opts.cat, services, b.adults + b.children, [...new Set([main?.usdRate, opts.cat.settings.usdRate].filter((x): x is number => !!x))]),
  };
}

export type TripTarget = Partial<TripBasis>;

/** Hậu quả nếu lưu — cho hộp thoại Sửa booking / Dời ngày tour */
export async function previewTripChange(q: Query, b: Booking, next: TripTarget, opts: TripChangeOpts = {}): Promise<TripImpact> {
  return planTripChange(b, { ...basisOf(b), ...next }, await tripRows(q, b, opts), opts.shift).impact;
}

const LOCKED = ["startDate", "endDate", "adults", "children", "landTourVN", "landTourIntl", "airfare", "currency", "fxRate", "acceptedQuoteId", "status", "opsStatus"] as const;

/**
 * Khoá booking rồi kiểm lại: ngày / số khách / giá / trạng thái đã bị người khác đổi từ lúc mở form thì dừng
 * (số ngày dời tính từ ngày cũ — dời hai lần là sai).
 */
export async function lockTrip(q: Query, b: Booking): Promise<void> {
  const [row] = await q("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
  const now = row && fromRow<Booking>(row);
  if (!now || LOCKED.some((k) => String(now[k] ?? "") !== String(b[k] ?? "")))
    throw new PayError("Booking vừa được người khác sửa, tải lại trang rồi thử lại");
}

/**
 * Áp đổi ngày / số khách / giá lên mọi thứ ăn theo (kế hoạch ở `planTripChange`). Gọi trong transaction, sau `lockTrip`;
 * ngày và số khách của chính booking do nơi gọi ghi.
 */
export async function applyTripChange(q: Query, b: Booking, next: TripTarget, opts: TripChangeOpts = {}): Promise<TripImpact> {
  const plan = planTripChange(b, { ...basisOf(b), ...next }, await tripRows(q, b, opts), opts.shift);
  const { impact } = plan;
  for (const x of plan.services) await updateRow(q, "ops_service", x.id, { ...x.patch, reconfirmedAt: null });
  for (const x of plan.items) await updateRow(q, "booking_form_item", x.id, { ...x.patch, updatedAt: new Date() });
  if (plan.sent) await q("UPDATE app.booking_form_version SET items = $2 WHERE booking_id = $1 AND version = (SELECT max(version) FROM app.booking_form_version WHERE booking_id = $1)", [b.id, JSON.stringify(plan.sent)]);
  for (const x of plan.assignments) await updateRow(q, "resource_assignment", x.id, x.patch);
  for (const x of plan.quotes) {
    await updateRow(q, "quote", x.id, {
      startDate: x.patch.startDate,
      ...(x.patch.reconfirm ? { customerConfirmedAt: null, datesChangedAt: new Date() } : {}),
      // Nháp đang mở ở máy khác: lần tự lưu sau báo "vừa được sửa" thay vì ghi đè ngày cũ
      ...(x.patch.draft ? { updatedAt: new Date() } : {}),
    });
  }
  for (const x of plan.invoices) {
    await updateRow(q, "customer_invoice", x.id, {
      fxRate: x.patch.fxRate, updatedAt: new Date(),
      ...(x.patch.lines ? { lines: JSON.stringify(x.patch.lines) } : {}),
      ...(x.patch.installments ? { installments: JSON.stringify(x.patch.installments) } : {}),
    });
  }
  if (next.startDate && next.startDate < b.startDate) await capHold(q, b, next.startDate);
  // Xác nhận cuối đã gửi khách mang ngày / số khách cũ → sales gửi lại
  if (plan.cutOffDate || impact.datesChanged || impact.paxTo !== undefined) {
    await updateRow(q, "booking", b.id, { cutOffDate: plan.cutOffDate, ...(impact.datesChanged || impact.paxTo !== undefined ? { finalConfirmationAt: null } : {}) });
  }
  return impact;
}
