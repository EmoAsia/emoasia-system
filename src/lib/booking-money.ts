import { bookingRate, priceHint, sellingPriceRaw, vndToBooking, type BookingFinance } from "./domain/finance";
import type { Booking } from "./domain/types";
import { money, moneyCur } from "./format";

export interface MoneyStat {
  label: string;
  value: string;
  /** Dòng phụ: số VND khi booking tính bằng USD, tách Land / Vé MB */
  hint?: string;
  info?: string;
}

const gap = (n: number) => `${n > 0 ? "+" : "−"}${money(Math.abs(n))}đ`;

/** Giá bán · Đã thu · Còn phải thu (booking huỷ: Phí huỷ giữ lại · Phải hoàn khách) ở Tổng quan và Thu: booking USD hiện USD là số chính, VND là dòng phụ */
export function bookingMoney(b: Booking, f: BookingFinance): Record<"price" | "paid" | "due" | "kept" | "refund", MoneyStat> {
  const usd = b.currency === "USD";
  const show = (vnd: number) => (usd ? moneyCur(vnd / bookingRate(b), "USD") : money(vnd));
  const vnd = (n: number) => (usd ? `${money(n)}đ` : undefined);
  const over = f.overpaid > 0;
  const kept = f.revenue - (f.extraIncome ?? 0);
  // Phần lệch giữa giá bán và số khách phải trả: giảm trừ / phát sinh trên invoice, số lẻ làm tròn
  const diff = f.receivable - f.overpaid + f.credited - f.price;
  return {
    kept: { label: "Phí huỷ giữ lại", value: show(kept), hint: vnd(kept) },
    refund: { label: "Phải hoàn khách", value: show(f.refundDue), hint: vnd(f.refundDue) },
    price: { label: b.status === "CANCELLED" ? "Giá bán trước khi huỷ" : "Giá bán", value: usd ? moneyCur(sellingPriceRaw(b), "USD") : money(f.price), hint: usd ? [vnd(f.price), `tỷ giá ${money(b.fxRate)}`, b.airfare > 0 && `Vé MB ${moneyCur(b.airfare, "USD")}`].filter(Boolean).join(" · ") : priceHint(b) },
    paid: {
      label: "Đã thu", value: show(f.credited), hint: vnd(f.paid),
      info: f.fxDiff ? `Chênh tỷ giá ${gap(f.fxDiff)}: tiền vào quỹ ${money(f.paid)}đ theo tỷ giá lúc nhận, công nợ khách tính theo tỷ giá booking / invoice.` : undefined,
    },
    due: {
      label: over ? "Khách trả thừa" : "Còn phải thu", value: show(over ? f.overpaid : f.receivable), hint: (over ? f.overpaid : f.receivable) > 0 ? vnd(over ? f.overpaid : f.receivable) : undefined,
      info: Math.abs(diff) > 1 ? `Khách phải trả theo invoice, lệch ${gap(diff)} so với giá bán (giảm trừ, phát sinh, số lẻ làm tròn).` : undefined,
    },
  };
}

/** Tổng invoice lệch giá bán, theo tiền tệ booking ("lệch −247 USD"); `gap`, `priceVnd` quy VND (`priceGap`) */
export function gapMoney(b: Pick<Booking, "currency" | "fxRate">, gap: number, priceVnd: number): { gap: string; text: string } {
  const m = (vnd: number) => moneyCur(vndToBooking(b, vnd), b.currency);
  const diff = `${gap > 0 ? "+" : "−"}${m(Math.abs(gap))}`;
  return { gap: diff, text: `Tổng các invoice ${m(priceVnd + gap)}, giá bán booking ${m(priceVnd)} (lệch ${diff})` };
}
