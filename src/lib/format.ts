const nf0 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

export function money(v: number | null | undefined) {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  return nf0.format(Math.round(v));
}
export function num(v: number | null | undefined, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  return digits === 2 ? nf2.format(v) : nf0.format(v);
}
export function pct(v: number | null | undefined) {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  return `${nf2.format(v)}%`;
}
/** dd/mm/yyyy */
export function date(d: Date | null | undefined) {
  if (!d) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}
/** yyyy-mm-dd for <input type=date> (local time) */
export function isoDate(d: Date | null | undefined) {
  if (!d) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
export function monthKey(d: Date | null | undefined) {
  if (!d) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}
