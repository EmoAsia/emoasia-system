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

/** Tiền khách đã trả (D10) */
export function amountPaid(payments: Payment[]): number {
  return payments.reduce((t, p) => t + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
}

/** Một khoản tiền khách quy ra tiền tệ booking: cùng tiền tệ lấy đúng số khách trả, khác thì theo tỷ giá booking */
export const inBookingCurrency = (b: BookingMoney, p: Pick<Payment, "amount" | "currency" | "originalAmount">): number =>
  b.currency !== "USD" ? p.amount : p.currency === "USD" && p.originalAmount ? p.originalAmount : p.amount / (b.fxRate || 1);

/**
 * Tiền của booking đã huỷ, theo tiền tệ booking: giữ lại = phí huỷ (không quá số khách đã trả), phần còn lại phải hoàn khách.
 * Chưa ghi phí huỷ (huỷ từ trước, import) = giữ hết số đã thu.
 */
export function cancelMoney(b: Pick<Booking, "cancelFee"> & BookingMoney, payments: Payment[]): { paid: number; kept: number; refundDue: number } {
  const paid = payments.reduce((t, p) => t + (p.kind === "REFUND" ? -1 : 1) * inBookingCurrency(b, p), 0);
  const kept = Math.min(b.cancelFee ?? Infinity, Math.max(0, paid));
  // Lệch dưới 1 đơn vị (tỷ giá, làm tròn) không phải khoản nợ khách
  const rest = Math.max(0, paid) - kept;
  return { paid, kept, refundDue: rest >= (b.currency === "USD" ? 1 : 1000) ? rest : 0 };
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
  /** Doanh thu tính lãi: giá bán (booking huỷ: phí huỷ giữ lại) + thu khác gắn booking */
  revenue: number;
  cost: number;
  profit: number;
  /** % trên doanh thu; null khi doanh thu = 0 */
  marginPct: number | null;
  minMargin: number;
  marginFlag: MarginFlag;
  paid: number;
  /** Khách đã trả theo sales báo, chờ Kế toán xác nhận (chưa tính vào `paid`) */
  awaiting: number;
  receivable: number;
  /** Booking huỷ: còn phải hoàn khách = đã thu − phí huỷ */
  refundDue: number;
  /** Còn giữ của khách: đã thu − vé MB, chỉ khi tour chưa kết thúc */
  holding: number;
  supplierPaid: number;
  supplierDue: number;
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
  extras: { cost: number; income: number; awaiting?: number } = { cost: 0, income: 0 },
): BookingFinance {
  const price = sellingPrice(b);
  const servicesCost = opsCost(services);
  // Chi phí tour = dịch vụ điều tour + chi gắn booking ở Thu chi; thu khác gắn booking cộng vào lãi
  const cost = servicesCost + extras.cost;
  const off = b.status === "CANCELLED" ? cancelMoney(b, payments) : undefined;
  const revenue = (off ? bookingToVnd(b, off.kept) : price) + extras.income;
  const profit = revenue - cost;
  const marginPct = revenue > 0 ? (profit / revenue) * 100 : null;
  const pax = b.adults + b.children;
  const minMargin = minMarginFor(pax, settings);
  const ended = diffDays(b.endDate, today) >= 0;
  let marginFlag: MarginFlag = null;
  if (marginPct !== null && !off) {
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
  const supplierDue = services.reduce((t, s) => t + (s.status === "CANCELLED" ? 0 : Math.max(0, serviceAmount(s) - (paidOf.get(s.id) ?? 0))), 0);
  return {
    price,
    revenue,
    cost,
    profit,
    marginPct,
    minMargin,
    marginFlag,
    paid,
    awaiting: extras.awaiting ?? 0,
    receivable: off ? 0 : price - paid,
    refundDue: off ? bookingToVnd(b, off.refundDue) : 0,
    holding: ended || off ? 0 : paid - bookingToVnd(b, b.airfare),
    supplierPaid,
    supplierDue,
    extraCost: extras.cost,
    extraIncome: extras.income,
    ended,
    pendingServices: services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length,
  };
}

/** Hoàn tất tour được không: không còn dịch vụ Pending và đã có ít nhất 1 dịch vụ (booking huỷ thì không còn dịch vụ nào cũng được). */
export function canCompleteOps(services: OpsService[], cancelled = false): { ok: boolean; reason?: string } {
  if (!cancelled && services.every((s) => s.status === "CANCELLED")) return { ok: false, reason: "Chưa có dịch vụ nào" };
  // D24: bản Booking form mới đổi / bỏ dòng đã đặt → phải xử lý với NCC trước
  const todo = services.filter((s) => s.pendingAction && s.status !== "CANCELLED").length;
  if (todo > 0) return { ok: false, reason: `Còn ${todo} dịch vụ Cần đổi / Cần huỷ với NCC` };
  const pending = services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length;
  if (pending > 0) return { ok: false, reason: `Còn ${pending} dịch vụ chưa được NCC xác nhận` };
  return { ok: true };
}
