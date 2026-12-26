import type { Booking } from "../types";

/** Giá bán booking và quy đổi giữa tiền tệ booking ↔ VND (tách riêng vì invoice, công nợ, tài chính cùng dùng) */

/** Tổng giá bán = Land tour VN + Land tour nước ngoài + Vé máy bay (D4: bỏ phát sinh) */
/** Tiền tệ của giá bán booking (thiếu = VND, vd. giá từ báo giá) — db/0150 */
export type BookingMoney = Partial<Pick<Booking, "currency" | "fxRate">>;
/** Số VND cho 1 đơn vị tiền tệ của booking */
export const bookingRate = (b: BookingMoney) => (b.currency === "USD" ? b.fxRate || 1 : 1);
/** Quy 1 số tiền theo tiền tệ booking ra VND */
export const bookingToVnd = (b: BookingMoney, n: number) => Math.round((n || 0) * bookingRate(b));
/** Quy số VND (vd. giá từ báo giá) ra tiền tệ booking — USD làm tròn đô */
export const vndToBooking = (b: BookingMoney, vnd: number) => (b.currency === "USD" ? Math.round((vnd || 0) / (b.fxRate || 1)) : Math.round(vnd || 0));

/**
 * Giá từ báo giá (VND) → theo tiền tệ booking (để ghi vào booking / so với giá bán).
 * Đã báo khách bằng USD và booking tính USD: giữ đúng số USD đã báo (quy theo tỷ giá báo giá) — tỷ giá booking chỉ để tính ra VND,
 * không thì sửa tỷ giá là đổi luôn giá khách đã đồng ý.
 */
export function pricesInBooking<P extends { landTourVN: number; landTourIntl: number; airfare: number; currency?: "USD" | "VND"; usdRate?: number }>(b: BookingMoney, p: P) {
  const m = b.currency === "USD" && p.currency === "USD" && p.usdRate ? { currency: b.currency, fxRate: p.usdRate } : b;
  return { landTourVN: vndToBooking(m, p.landTourVN), landTourIntl: vndToBooking(m, p.landTourIntl), airfare: vndToBooking(m, p.airfare) };
}

/** Giá bán theo tiền tệ booking (chưa quy đổi) */
export function sellingPriceRaw(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare">): number {
  return (b.landTourVN || 0) + (b.landTourIntl || 0) + (b.airfare || 0);
}

/** Dòng phụ của "Giá bán" (VND): giá gốc USD × tỷ giá; tách Land / Vé MB khi có vé */
export function priceHint(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare"> & BookingMoney): string | undefined {
  const f = (n: number) => (b.currency === "USD" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : Math.round(n).toLocaleString("vi-VN"));
  const usd = b.currency === "USD" ? `${f(sellingPriceRaw(b))} USD × ${(b.fxRate || 1).toLocaleString("vi-VN")}` : undefined;
  const parts = b.airfare > 0 ? `Land ${f(b.landTourVN + b.landTourIntl)} · Vé MB ${f(b.airfare)}${b.currency === "USD" ? " USD" : ""}` : undefined;
  return [usd, parts].filter(Boolean).join(" · ") || undefined;
}

/** Giá bán quy VND */
export function sellingPrice(b: Pick<Booking, "landTourVN" | "landTourIntl" | "airfare"> & BookingMoney): number {
  return bookingToVnd(b, sellingPriceRaw(b));
}
