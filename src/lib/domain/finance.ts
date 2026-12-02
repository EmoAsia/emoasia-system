import { diffDays } from "./dates";
import type { Booking, ISODate, OpsService, Payment, Settings, SupplierPayment } from "./types";

/** Tổng giá bán = Land tour VN + Land tour nước ngoài + Vé máy bay (D4: bỏ phát sinh) */
export function sellingPrice(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare">): number {
  return (b.landTourVN || 0) + (b.landTourIntl || 0) + (b.airfare || 0);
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

export function minMarginFor(pax: number, s: Pick<Settings, "minMarginB2C" | "minMarginGroup10" | "minMarginGroup20">): number {
  if (pax > 20) return s.minMarginGroup20;
  if (pax >= 10) return s.minMarginGroup10;
  return s.minMarginB2C;
}

export type MarginFlag = "LOW" | "HIGH" | null;

export interface BookingFinance {
  /** Giá bán + thu thêm − giảm giá (F1) */
  price: number;
  /** Phí thu tiền (cổng / ngân hàng / POS) — trừ vào lợi nhuận (F1) */
  fees?: number;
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
  supplierDue: number;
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
  adjustments: { kind: string; amount: number }[] = [],
): BookingFinance {
  const delta = adjustments.reduce((t, a) => t + (a.kind === "EXTRA" ? a.amount : a.kind === "DISCOUNT" ? -a.amount : 0), 0);
  const price = sellingPrice(b) + delta;
  const cost = opsCost(services);
  const fees = payments.reduce((t, p) => t + (p.fee || 0), 0);
  const profit = price - cost - fees;
  const marginPct = price > 0 ? (profit / price) * 100 : null;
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
  const supplierPaid = supplierPayments.filter((p) => ids.has(p.opsServiceId)).reduce((t, p) => t + p.amount, 0);
  return {
    price,
    fees,
    cost,
    profit,
    marginPct,
    minMargin,
    marginFlag,
    paid,
    receivable: b.status === "CANCELLED" ? 0 : price - paid,
    holding: ended ? 0 : paid - (b.airfare || 0),
    supplierPaid,
    supplierDue: cost - supplierPaid,
    ended,
    pendingServices: services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length,
  };
}

/** Có xác nhận "Điều xong" được không: không còn dịch vụ Pending và đã có ít nhất 1 dịch vụ. */
export function canCompleteOps(services: OpsService[]): { ok: boolean; reason?: string } {
  if (services.filter((s) => s.status !== "CANCELLED").length === 0) return { ok: false, reason: "Chưa có dịch vụ nào" };
  const pending = services.filter((s) => s.status !== "BOOKED" && s.status !== "CANCELLED").length;
  if (pending > 0) return { ok: false, reason: `Còn ${pending} dịch vụ chưa được NCC xác nhận` };
  return { ok: true };
}
