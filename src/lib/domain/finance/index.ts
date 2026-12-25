import { diffDays } from "../dates";
import type { Booking, ISODate, OpsService, Payment, Settings, SupplierPayment } from "../types";

/** Tổng giá bán = Land tour VN + Land tour nước ngoài + Vé máy bay (D4: bỏ phát sinh) */
/** Tiền tệ của giá bán booking (thiếu = VND, vd. giá từ báo giá) — db/0150 */
export type BookingMoney = Partial<Pick<Booking, "currency" | "fxRate">>;
/** Số VND cho 1 đơn vị tiền tệ của booking */
export const bookingRate = (b: BookingMoney) => (b.currency === "USD" ? b.fxRate || 1 : 1);
/** Quy 1 số tiền theo tiền tệ booking ra VND */
export const bookingToVnd = (b: BookingMoney, n: number) => Math.round((n || 0) * bookingRate(b));
/** Quy số VND (vd. giá từ báo giá) ra tiền tệ booking — USD làm tròn đô */
export const vndToBooking = (b: BookingMoney, vnd: number) => (b.currency === "USD" ? Math.round((vnd || 0) / (b.fxRate || 1)) : Math.round(vnd || 0));

/** Giá từ báo giá (VND) → theo tiền tệ booking (để ghi vào booking / so với giá bán) */
export function pricesInBooking<P extends { landTourVN: number; landTourIntl: number; airfare: number }>(b: BookingMoney, p: P) {
  return { landTourVN: vndToBooking(b, p.landTourVN), landTourIntl: vndToBooking(b, p.landTourIntl), airfare: vndToBooking(b, p.airfare) };
}

/** Giá bán theo tiền tệ booking (chưa quy đổi) */
export function sellingPriceRaw(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare">): number {
  return (b.landTourVN || 0) + (b.landTourIntl || 0) + (b.airfare || 0);
}

/** Dòng phụ của "Giá bán" (VND): giá gốc USD × tỷ giá; tách Land / Vé MB khi có vé */
export function priceHint(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare"> & BookingMoney): string | undefined {
  const f = (n: number) => Math.round(n).toLocaleString("vi-VN");
  const usd = b.currency === "USD" ? `${f(sellingPriceRaw(b))} USD × ${f(b.fxRate || 1)}` : undefined;
  const parts = b.airfare > 0 ? `Land ${f(b.landTourVN + b.landTourIntl)} · Vé MB ${f(b.airfare)}${b.currency === "USD" ? " USD" : ""}` : undefined;
  return [usd, parts].filter(Boolean).join(" · ") || undefined;
}

/** Giá bán quy VND */
export function sellingPrice(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare"> & BookingMoney): number {
  return bookingToVnd(b, sellingPriceRaw(b));
}

export function serviceAmount(s: Pick<OpsService, "unitPrice" | "quantity">): number {
  return (s.unitPrice || 0) * (s.quantity || 0);
}

/** Chi phí = Σ dịch vụ trong Phiếu điều tour (gồm giá vốn vé MB), bỏ dịch vụ Huỷ (D6, D9, D11) */
export function opsCost(services: OpsService[]): number {
  return services.filter((s) => s.status !== "CANCELLED").reduce((t, s) => t + serviceAmount(s), 0);
}

/** Phần NCC phải hoàn của 1 dịch vụ: đã trả nhiều hơn số phải trả (dịch vụ huỷ = 0, phí huỷ là dòng riêng) */
export function overpaidOf(s: Pick<OpsService, "status" | "unitPrice" | "quantity">, paid: number): number {
  const over = paid - (s.status === "CANCELLED" ? 0 : serviceAmount(s));
  return over > 0.5 ? over : 0;
}

/** Tiền khách đã trả (D10) */
export function amountPaid(payments: Payment[]): number {
  return payments.reduce((t, p) => t + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
}

export function minMarginFor(pax: number, s: Pick<Settings, "minMarginB2C" | "minMarginGroup10" | "minMarginGroup20">): number {
  if (pax > 20) return s.minMarginGroup20;
  if (pax >= 10) return s.minMarginGroup10;
  return s.minMarginB2C;
}

export type MarginFlag = "LOW" | "HIGH" | null;

export interface BookingFinance {
  /** Giá bán */
  price: number;
  cost: number;
  profit: number;
  /** % trên giá bán; null khi giá bán = 0 */
  marginPct: number | null;
  minMargin: number;
  marginFlag: MarginFlag;
  paid: number;
  receivable: number;
  /** Còn giữ của khách: đã thu − vé MB, chỉ khi tour chưa kết thúc */
  holding: number;
  supplierPaid: number;
  /** Còn phải trả NCC (bỏ phần đã nằm trong tiền guide đang giữ) */
  supplierDue: number;
  /** NCC phải hoàn: đã trả nhiều hơn giá trị dịch vụ, tính theo từng dịch vụ */
  supplierOver: number;
  /** Chi / Thu khác gắn booking (Thu chi) — đã gồm trong cost / profit */
  extraCost?: number;
  extraIncome?: number;
  ended: boolean;
  pendingServices: number;
}

export function bookingFinance(
  b: Booking,
  services: OpsService[],
  payments: Payment[],
  supplierPayments: SupplierPayment[],
  settings: Settings,
  today: ISODate,
  extras: { cost: number; income: number; /** Phần dịch vụ đã nằm trong tiền guide giữ (`guideCover`) */ cover?: ReadonlyMap<string, number> } = { cost: 0, income: 0 },
): BookingFinance {
  const price = sellingPrice(b);
  const servicesCost = opsCost(services);
  // Chi phí tour = dịch vụ điều tour + chi gắn booking ở Thu chi; thu khác gắn booking cộng vào lãi
  const cost = servicesCost + extras.cost;
  const profit = price + extras.income - cost;
  const revenue = price + extras.income;
  const marginPct = revenue > 0 ? (profit / revenue) * 100 : null;
  const pax = b.adults + b.children;
  const minMargin = minMarginFor(pax, settings);
  const ended = diffDays(b.endDate, today) >= 0;
  let marginFlag: MarginFlag = null;
  if (marginPct !== null && b.status !== "CANCELLED") {
    // Margin cao chỉ là tín hiệu khi điều hành đã nhận (đang điều) hoặc tour đã kết thúc mà chưa điều xong.
    const shouldHaveCost = b.opsStatus === "IN_PROGRESS" || (ended && b.opsStatus !== "COMPLETED");
    if (shouldHaveCost && marginPct > settings.highMarginThreshold) marginFlag = "HIGH";
    else if (marginPct < minMargin && cost > 0) marginFlag = "LOW";
  }
  const paid = amountPaid(payments);
  const ids = new Set(services.map((s) => s.id));
  const paidOf = new Map<string, number>();
  for (const p of supplierPayments) if (ids.has(p.opsServiceId)) paidOf.set(p.opsServiceId, (paidOf.get(p.opsServiceId) ?? 0) + p.amount);
  const supplierPaid = [...paidOf.values()].reduce((t, n) => t + n, 0);
  // Còn phải trả tính theo từng dịch vụ (như màn Trả NCC): tiền trả thừa / tiền của dịch vụ đã huỷ không bù cho NCC khác
  const supplierDue = services.reduce((t, s) => t + (s.status === "CANCELLED" ? 0 : Math.max(0, serviceAmount(s) - (paidOf.get(s.id) ?? 0) - (extras.cover?.get(s.id) ?? 0))), 0);
  const supplierOver = services.reduce((t, s) => t + overpaidOf(s, paidOf.get(s.id) ?? 0), 0);
  return {
    price,
    cost,
    profit,
    marginPct,
    minMargin,
    marginFlag,
    paid,
    receivable: b.status === "CANCELLED" ? 0 : price - paid,
    holding: ended ? 0 : paid - bookingToVnd(b, b.airfare),
    supplierPaid,
    supplierDue,
    supplierOver,
    extraCost: extras.cost,
    extraIncome: extras.income,
    ended,
    pendingServices: services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length,
  };
}

/** Hoàn tất tour được không: không còn dịch vụ Pending và đã có ít nhất 1 dịch vụ. */
export function canCompleteOps(services: OpsService[]): { ok: boolean; reason?: string } {
  if (services.filter((s) => s.status !== "CANCELLED").length === 0) return { ok: false, reason: "Chưa có dịch vụ nào" };
  // D24: bản Booking form mới đổi / bỏ dòng đã đặt → phải xử lý với NCC trước
  const todo = services.filter((s) => s.pendingAction && s.status !== "CANCELLED").length;
  if (todo > 0) return { ok: false, reason: `Còn ${todo} dịch vụ Cần đổi / Cần huỷ với NCC` };
  const pending = services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length;
  if (pending > 0) return { ok: false, reason: `Còn ${pending} dịch vụ chưa được NCC xác nhận` };
  return { ok: true };
}
