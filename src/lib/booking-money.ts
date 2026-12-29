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
  // Phần lệch giữa giá bán và số khách phải trả: giảm trừ / phát sinh trên invoice, số lẻ làm tròn
  const byPartner = f.partnerPaid ?? 0;
  const diff = f.receivable - f.overpaid + f.credited + byPartner - f.price;
  return {
    kept: { label: "Phí huỷ giữ lại", value: show(f.sold), hint: vnd(f.sold) },
    refund: { label: "Phải hoàn khách", value: show(f.refundDue), hint: vnd(f.refundDue) },
    price: { label: b.status === "CANCELLED" ? "Giá bán trước khi huỷ" : b.partnerSell ? `Giá sau chia${b.opsStatus === "COMPLETED" ? "" : " tạm tính"}` : "Giá bán", value: usd ? moneyCur(sellingPriceRaw(b), "USD") : money(f.price), info: b.partnerSell ? `Chi phí ${money(f.cost)}đ + ${b.sharePct}% × (giá bán cho khách − chi phí). Đổi theo phiếu điều tour tới khi Hoàn tất tour.` : undefined, hint: b.partnerSell ? `Khách trả ${moneyCur(b.partnerSell, usd ? "USD" : "VND")} · công ty ${b.sharePct}%` : usd ? [vnd(f.price), `tỷ giá ${money(b.fxRate)}`, b.airfare > 0 && `Vé MB ${moneyCur(b.airfare, "USD")}`].filter(Boolean).join(" · ") : priceHint(b) },
    paid: {
      label: "Đã thu", value: show(f.credited), hint: vnd(f.paid),
      info: f.fxDiff ? `Chênh tỷ giá ${gap(f.fxDiff)}: tiền vào quỹ ${money(f.paid)}đ theo tỷ giá lúc nhận, công nợ khách tính theo tỷ giá booking / invoice.${f.fxProfit ? ` Đã tính ${gap(f.fxProfit)} vào lãi tour.` : ""}` : undefined,
    },
    due: {
      label: over ? (byPartner ? "Phải trả lại đại lý" : "Khách trả thừa") : "Còn phải thu", value: show(over ? f.overpaid : f.receivable), hint: [(over ? f.overpaid : f.receivable) > 0 && vnd(over ? f.overpaid : f.receivable), byPartner > 0 && `đã trừ ${money(byPartner)}đ đại lý trả NCC`].filter(Boolean).join(" · ") || undefined,
      info: Math.abs(diff) > 1 ? `Khách phải trả theo invoice, lệch ${gap(diff)} so với giá bán (phí thanh toán, giảm trừ, phát sinh, số lẻ làm tròn).` : undefined,
    },
  };
}

/** Lãi tour gồm những gì, khi khác giá bán trừ chi phí (có chênh tỷ giá, thu khác); undefined = không cần giải thích */
export function profitInfo(b: Booking, f: BookingFinance): string | undefined {
  const parts = [f.feeProfit && `phí thanh toán khách đã trả ${gap(f.feeProfit)}`, f.fxProfit && `chênh tỷ giá tiền khách đã về ${gap(f.fxProfit)}`, f.extraIncome && `thu khác ${gap(f.extraIncome)}`].filter(Boolean);
  if (!parts.length) return undefined;
  return `${b.status === "CANCELLED" ? "Phí huỷ" : "Giá bán"} ${money(f.sold)}đ − chi phí ${money(f.cost)}đ, ${parts.join(", ")}`;
}

type Sale = Pick<Booking, "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate">;
/** Đổi giá bán, cho tin báo và nhật ký: "giá bán 2,000 USD → 2,200 USD"; không đổi = undefined */
export function saleChange(a: Sale, b: Sale): string | undefined {
  const text = (x: Sale) => moneyCur(sellingPriceRaw(x), x.currency), rate = a.currency === "USD" && b.currency === "USD" && a.fxRate !== b.fxRate;
  const parts = (["landTourVN", "landTourIntl", "airfare"] as const).some((k) => a[k] !== b[k]) || (a.currency ?? "VND") !== (b.currency ?? "VND");
  return [parts && (text(a) === text(b) ? `giá bán ${text(b)} (chia lại land tour, vé máy bay)` : `giá bán ${text(a)} → ${text(b)}`), rate && `tỷ giá ${money(a.fxRate)} → ${money(b.fxRate)}`].filter(Boolean).join(", ") || undefined;
}

/** Tổng invoice lệch giá bán, theo tiền tệ booking ("lệch −247 USD"); `gap`, `priceVnd` quy VND (`priceGap`) */
export function gapMoney(b: Pick<Booking, "currency" | "fxRate">, gap: number, priceVnd: number): { gap: string; text: string } {
  const m = (vnd: number) => moneyCur(vndToBooking(b, vnd), b.currency);
  const diff = `${gap > 0 ? "+" : "−"}${m(Math.abs(gap))}`;
  return { gap: diff, text: `Tổng các invoice ${m(priceVnd + gap)}, giá bán booking ${m(priceVnd)} (lệch ${diff})` };
}
