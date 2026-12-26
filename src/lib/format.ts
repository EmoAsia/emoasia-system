const vnd = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const dec = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/** 12.345.678 */
export function money(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  return vnd.format(Math.round(v));
}

/** 12,3 tr · 1,2 tỷ — dùng cho thẻ thống kê */
export function moneyShort(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e9) return `${dec.format(v / 1e9)} tỷ`;
  if (a >= 1e6) return `${dec.format(v / 1e6)} tr`;
  if (a >= 1e3) return `${dec.format(v / 1e3)} k`;
  return vnd.format(v);
}

export function pct(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  return `${dec.format(v)}%`;
}

/** Số tiền kèm đơn vị theo tiền tệ booking: "1,250.5 USD" (USD luôn viết kiểu Mỹ, như trên invoice) / "25.400.000đ" (thiếu = VND) */
export function moneyCur(v: number | null | undefined, currency?: "VND" | "USD"): string {
  return currency === "USD" ? `${v == null || Number.isNaN(v) ? "–" : usd.format(v)} USD` : `${money(v)}đ`;
}
