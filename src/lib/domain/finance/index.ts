import { channelSettings } from "../channel";
import { isHolding } from "../booking-state";
import { diffDays } from "../dates";
import type { CustomerInvoice } from "../invoice";
import { customerAr, type CustomerAr } from "../receivable";
import { owesSupplier } from "../suppliers";
import type { Booking, ISODate, OpsService, Payment, Settings, SupplierPayment } from "../types";
import { bookingToVnd, sellingPrice, type BookingMoney } from "./price";

export * from "./price";

export function serviceAmount(s: Pick<OpsService, "unitPrice" | "quantity">): number {
  return (s.unitPrice || 0) * (s.quantity || 0);
}

/**
 * Dịch vụ là khoản phải trả NCC — một quy tắc cho Chi của booking, Trả NCC, Công nợ, Bookings, Tổng quan:
 * booking đã gửi điều hành (chưa gửi = sales mới dự kiến, chưa đặt với NCC) và dịch vụ còn phải trả (`owesSupplier`: không huỷ, NCC không
 * từ chối, không phải dòng Chi phí chuẩn import). Dịch vụ chưa được NCC xác nhận vẫn tính (dự trù tiền ra), màn trả tiền không tick sẵn.
 * Huỷ booking không tự huỷ dịch vụ: phần điều hành chưa huỷ với NCC vẫn là nợ.
 */
export const countsAsSupplierCost = (s: Pick<OpsService, "status" | "description" | "supplierId" | "resourceId" | "partnerPaid">, b: Pick<Booking, "opsStatus"> | undefined): boolean => !!b && b.opsStatus !== "NOT_SENT" && owesSupplier(s);

/** Chi phí = Σ dịch vụ trong Phiếu điều tour (gồm giá vốn vé MB), bỏ dịch vụ Huỷ (D6, D9, D11) */
export function opsCost(services: OpsService[]): number {
  return services.filter((s) => s.status !== "CANCELLED").reduce((t, s) => t + serviceAmount(s), 0);
}

/** Tiền đại lý đã trả thẳng NCC, trừ vào số đại lý phải chuyển */
export const partnerPaidTotal = (services: OpsService[]): number => services.reduce((t, s) => t + (s.partnerPaid && s.status !== "CANCELLED" ? serviceAmount(s) : 0), 0);

/** Phần NCC phải hoàn của 1 dịch vụ: đã trả nhiều hơn số phải trả (dịch vụ huỷ / NCC từ chối = 0, phí huỷ là dòng riêng) */
export function overpaidOf(s: Pick<OpsService, "status" | "unitPrice" | "quantity">, paid: number): number {
  const over = paid - (s.status === "CANCELLED" || s.status === "DECLINED" ? 0 : serviceAmount(s));
  return over > 0.5 ? over : 0;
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

/**
 * Chênh tỷ giá đã thực hiện, tính vào lãi khi Thông số chọn VND thực nhận: tiền khách đã về bao nhiêu VND so với tỷ giá booking; phần chưa thu
 * tạm tính tỷ giá booking nên chưa có chênh. Tiền còn phải trả lại khách (`owedBack`, VND theo tỷ giá booking) giữ theo tỷ giá đã nhận:
 * chưa hoàn thì chưa lãi / lỗ tỷ giá.
 */
export const realizedFx = (ar: Pick<CustomerAr, "fxDiff" | "inRate">, owedBack: number, s: Pick<Settings, "profitRate">): number =>
  s.profitRate === "BOOKING" ? 0 : ar.fxDiff + Math.round(owedBack * (1 - ar.inRate));

/** % lãi cao nhất nhập được trên báo giá (trên giá vốn) */
export const MAX_MARKUP = 300;
/** % lãi trên giá vốn (báo giá, mức chuẩn ở Thông số) → % trên giá bán (margin của booking, báo cáo). Ví dụ 17% → 14,5% */
export const marginFromMarkup = (markup: number): number => (markup / (100 + markup)) * 100;

/** Mức lãi chuẩn theo cỡ đoàn, % trên giá vốn */
export function minMarginFor(pax: number, s: Pick<Settings, "minMarginB2C" | "minMarginGroup10" | "minMarginGroup20">): number {
  if (pax > 20) return s.minMarginGroup20;
  if (pax >= 10) return s.minMarginGroup10;
  return s.minMarginB2C;
}

export type MarginFlag = "LOW" | "HIGH" | null;

/** Gồm công nợ khách tính ở `customerAr`: còn phải thu, các đợt, quá hạn, trả thừa, chênh tỷ giá */
export interface BookingFinance extends CustomerAr {
  /** Giá bán */
  price: number;
  /** Phần bán được theo tỷ giá booking: giá bán, booking huỷ là phí huỷ giữ lại */
  sold: number;
  /** Doanh thu tính lãi: `sold` + phí thanh toán đã thu (`feeProfit`) + chênh tỷ giá đã thực hiện (`fxProfit`) + thu khác gắn booking. Tour đã hoàn tất / quyết toán: số đã chụp */
  revenue: number;
  cost: number;
  profit: number;
  /** % trên doanh thu; null khi doanh thu = 0 */
  marginPct: number | null;
  /** Chênh tỷ giá nằm trong `revenue` (cấu hình tính theo tỷ giá booking = 0) */
  fxProfit: number;
  /** Phí thanh toán khách đã trả nằm trong `revenue` (bù cho phí ngân hàng ở chi phí) */
  feeProfit: number;
  /** Đã phát sinh nhưng chưa nằm trong lãi: chênh tỷ giá khi tính theo tỷ giá booking, tiền về sau lúc chụp số liệu — Báo cáo tháng ghi dòng riêng */
  unbooked: number;
  /** Tour đã chụp số: tính lại bây giờ thì lãi lệch bấy nhiêu so với số chụp */
  drift: number;
  minMargin: number;
  marginFlag: MarginFlag;
  /** Tiền khách thực vào quỹ (VND, theo tỷ giá lúc nhận) */
  paid: number;
  /** Khách đã trả theo sales báo, chờ Kế toán xác nhận (chưa tính vào `paid`) */
  awaiting: number;
  /** Booking huỷ: còn phải hoàn khách = đã thu − phí huỷ */
  refundDue: number;
  /** Còn giữ của khách: đã thu − vé MB, chỉ khi tour chưa kết thúc */
  holding: number;
  supplierPaid: number;
  /** Đại lý đã trả thẳng NCC: đã trừ vào còn phải thu */
  partnerPaid?: number;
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
  extras: { cost: number; income: number; awaiting?: number; /** Phần dịch vụ đã nằm trong tiền guide giữ (`guideCover`) */ cover?: ReadonlyMap<string, number> } = { cost: 0, income: 0 },
  /** Invoice của booking + tiền khách đã báo trả, chờ Kế toán xác nhận */
  ar: { invoices?: CustomerInvoice[]; waiting?: Payment[] } = {},
): BookingFinance {
  const price = sellingPrice(b);
  const servicesCost = opsCost(services);
  // Chi phí tour = dịch vụ điều tour + chi gắn booking ở Thu chi; thu khác gắn booking cộng vào lãi
  const off = b.status === "CANCELLED" ? cancelMoney(b, payments) : undefined;
  const customer = customerAr(b, ar.invoices ?? [], payments, today, ar.waiting, undefined, partnerPaidTotal(services));
  const sold = off ? bookingToVnd(b, off.kept) : price;
  const refundDue = off ? bookingToVnd(b, off.refundDue) : 0;
  const live = { fx: realizedFx(customer, refundDue || customer.overpaid, settings), fee: customer.feesIn, cost: servicesCost + extras.cost };
  const liveRevenue = sold + live.fee + live.fx + extras.income, liveProfit = liveRevenue - live.cost;
  // Tour huỷ: doanh thu là tiền thật đang giữ, hoàn khách sau khi hoàn tất vẫn phải trừ → không lấy số chụp
  const snap = !off && b.opsStatus === "COMPLETED" ? b.closeSnapshot : undefined;
  const cost = snap?.cost ?? live.cost;
  const fxProfit = snap ? snap.fx ?? 0 : live.fx;
  const feeProfit = snap ? snap.fee ?? 0 : live.fee;
  const revenue = snap?.revenue ?? liveRevenue;
  const profit = revenue - cost;
  const marginPct = revenue > 0 ? (profit / revenue) * 100 : null;
  const pax = b.adults + b.children;
  // Mức chuẩn đặt trên giá vốn, margin booking tính trên giá bán; bỏ phần lẻ để giá làm tròn không bị báo thấp
  const minMargin = Math.floor(marginFromMarkup(minMarginFor(pax, channelSettings(settings, b.channel))) * 10) / 10;
  const ended = diffDays(b.endDate, today) >= 0;
  let marginFlag: MarginFlag = null;
  if (marginPct !== null && !off) {
    // Margin cao chỉ là tín hiệu khi điều hành đã nhận (đang điều) hoặc tour đã kết thúc mà chưa điều xong.
    const shouldHaveCost = b.opsStatus === "IN_PROGRESS" || (ended && b.opsStatus !== "COMPLETED");
    if (shouldHaveCost && marginPct > settings.highMarginThreshold) marginFlag = "HIGH";
    // Đại lý ăn chia: giá booking chỉ gồm phần công ty nên % luôn thấp, không phải bán rẻ
    else if (marginPct < minMargin && cost > 0 && b.sharePct == null) marginFlag = "LOW";
  }
  const paid = amountPaid(payments);
  const ids = new Set(services.map((s) => s.id));
  const paidOf = new Map<string, number>();
  for (const p of supplierPayments) if (ids.has(p.opsServiceId)) paidOf.set(p.opsServiceId, (paidOf.get(p.opsServiceId) ?? 0) + p.amount);
  const supplierPaid = [...paidOf.values()].reduce((t, n) => t + n, 0);
  // Còn phải trả tính theo từng dịch vụ (như màn Trả NCC): tiền trả thừa / tiền của dịch vụ đã huỷ không bù cho NCC khác
  const supplierDue = services.reduce((t, s) => t + (countsAsSupplierCost(s, b) ? Math.max(0, serviceAmount(s) - (paidOf.get(s.id) ?? 0) - (extras.cover?.get(s.id) ?? 0)) : 0), 0);
  const supplierOver = services.reduce((t, s) => t + overpaidOf(s, paidOf.get(s.id) ?? 0), 0);
  return {
    price,
    sold,
    revenue,
    cost,
    profit,
    marginPct,
    fxProfit,
    feeProfit,
    unbooked: customer.fxDiff - live.fx + liveProfit - profit,
    drift: snap ? liveProfit - profit : 0,
    minMargin,
    marginFlag,
    paid,
    awaiting: extras.awaiting ?? 0,
    partnerPaid: partnerPaidTotal(services),
    ...customer,
    refundDue,
    holding: ended || off ? 0 : paid - bookingToVnd(b, b.airfare),
    supplierPaid,
    supplierDue,
    supplierOver,
    extraCost: extras.cost,
    extraIncome: extras.income,
    ended,
    pendingServices: services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length,
  };
}

/** Dòng sống còn giá 0 (không phải khách tự đặt / phí huỷ): thường là quên nhập giá → lãi và hoa hồng chốt cao hơn thật */
export const unpriced = (s: OpsService) => s.status !== "CANCELLED" && !s.selfBooked && s.category !== "CANCELLATION" && serviceAmount(s) <= 0;

/**
 * Hoàn tất tour được không: không còn dịch vụ Pending và đã có ít nhất 1 dịch vụ (booking huỷ thì không còn dịch vụ nào cũng được).
 * `zero` = tên dịch vụ chưa có giá, phải xác nhận miễn phí / đã gồm mới hoàn tất được.
 */
export function canCompleteOps(services: OpsService[], b: Pick<Booking, "status" | "holdUntil"> = { status: "ACTIVE" }): { ok: boolean; reason?: string; zero: string[] } {
  const zero = services.filter(unpriced).map((s) => s.description);
  // Doanh thu, hoa hồng chỉ có khi booking đã chốt
  if (isHolding(b)) return { ok: false, reason: "Booking đang giữ chỗ, sales chưa chốt", zero };
  if (b.status !== "CANCELLED" && services.every((s) => s.status === "CANCELLED")) return { ok: false, reason: "Chưa có dịch vụ nào", zero };
  // D24: bản Booking form mới đổi / bỏ dòng đã đặt → phải xử lý với NCC trước
  const todo = services.filter((s) => s.pendingAction && s.status !== "CANCELLED").length;
  if (todo > 0) return { ok: false, reason: `Còn ${todo} dịch vụ Cần đổi / Cần huỷ với NCC`, zero };
  const pending = services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length;
  if (pending > 0) return { ok: false, reason: `Còn ${pending} dịch vụ chưa được NCC xác nhận`, zero };
  return { ok: true, zero };
}
