/**
 * Giá bán booking khác giá của RV chính → cảnh báo (Tổng quan, Invoice) cho tới khi cập nhật giá bán hoặc bấm Giữ.
 * "Giữ" ghi audit `price.keep` kèm quoteId + quoteTotal + giá bán lúc đó; cảnh báo hiện lại khi một trong các số đó đổi.
 */
export interface PriceParts { landTourVN: number; landTourIntl: number; airfare: number }
export const priceSum = (p?: Partial<PriceParts> | null) => (p?.landTourVN ?? 0) + (p?.landTourIntl ?? 0) + (p?.airfare ?? 0);

export interface PriceDrift { quoteTotal: number; soldTotal: number; diff: number }

export function priceDrift(
  sold: PriceParts,
  main: { id: string; price: PriceParts } | undefined,
  /** audit của booking, cũ → mới */
  audits: { action: string; detail?: Record<string, unknown> }[],
): PriceDrift | null {
  if (!main) return null;
  const quoteTotal = priceSum(main.price);
  const soldTotal = priceSum(sold);
  if (quoteTotal <= 0 || quoteTotal === soldTotal) return null;
  const last = [...audits].reverse().find((a) => a.action === "price.keep" || a.action === "price.from_quote");
  const dt = last?.detail ?? {};
  if (last?.action === "price.keep" && dt.quoteId === main.id && Number(dt.quoteTotal) === quoteTotal && priceSum(dt.before as PriceParts) === soldTotal) return null;
  return { quoteTotal, soldTotal, diff: quoteTotal - soldTotal };
}
