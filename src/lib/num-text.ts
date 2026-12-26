/**
 * Đọc số người dùng gõ / dán — MỘT chỗ cho mọi ô tiền, đơn giá, km (trình duyệt và server), để cùng một chữ không ra hai số ở hai màn.
 * Trống → null. Không chắc là số nào → undefined: báo lỗi, không tự bỏ bớt ký tự.
 */

/** Phần số không dấu âm, không đơn vị: "1.250.000", "1,250,000.00", "17,5". Dấu nghìn phải đủ nhóm 3 số; một dấu + 3 số là nghìn, trừ khi bắt đầu bằng 0 ("0.125") */
export function plainNumber(s: string): number | undefined {
  if (!/^\d[\d.,]*$/.test(s)) return undefined;
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last < 0) return Number(s);
  const sep = s[last], other = sep === "." ? "," : ".", once = s.indexOf(sep) === last, digits = s.length - last - 1;
  const joined = (x: string, t: string) => (x.split(t).every((g, i) => (i ? g.length === 3 : g.length >= 1 && g.length <= 3)) ? x.split(t).join("") : undefined);
  if (s.includes(other)) {
    // Có cả 2 dấu: dấu sau cùng là thập phân, dấu kia là phân cách nghìn
    const int = once && digits > 0 ? joined(s.slice(0, last), other) : undefined;
    return int === undefined ? undefined : Number(`${int}.${s.slice(last + 1)}`);
  }
  if (once && digits > 0 && (digits !== 3 || /^0[.,]/.test(s))) return Number(s.replace(sep, "."));
  const int = joined(s, sep);
  return int === undefined ? undefined : Number(int);
}

const SHORT: [RegExp, number][] = [[/^(k|nghìn|ngàn)$/, 1e3], [/^(tr|triệu)$/, 1e6], [/^(tỷ|tỉ|ty)$/, 1e9]];

export function readNumber(text: string): number | null | undefined {
  const t = text.normalize("NFC").toLowerCase().replace(/[\s\u00a0]/g, "").replace(/^(us\$|\$)|(₫|đ|vnđ|vnd|usd|us\$|\$)$/g, "");
  if (!t) return text.trim() ? undefined : null;
  const m = t.match(/^([\d.,]+)(k|nghìn|ngàn|tr|triệu|tỷ|tỉ|ty)(\d{1,3})?(k)?$/);
  if (!m) return plainNumber(t);
  const [, head, unit, tail, tailK] = m;
  const mul = SHORT.find(([re]) => re.test(unit))![1];
  // "1tr2" = 1,2 triệu · "1tr250" = 1.250.000 · "1tr50k" = 1.050.000
  if (tail) return /^\d+$/.test(head) && mul > 1e3 ? Math.round(Number(head) * mul + (tailK ? Number(tail) * 1e3 : Number(`0.${tail}`) * mul)) : undefined;
  const n = plainNumber(head);
  return n === undefined || tailK ? undefined : Math.round(n * mul);
}

export type NumKind = "VND" | "USD" | "KM" | "PCT" | "NUM" | "INT";
const DIGITS: Record<NumKind, number> = { VND: 0, USD: 2, KM: 1, PCT: 2, NUM: 2, INT: 0 };
/** Đọc số theo loại ô: VND / số đếm phải nguyên ("97,5" đồng là gõ nhầm tiền tệ → undefined), USD 2 số lẻ, km 1 số lẻ */
export function readNum(text: string, kind: NumKind): number | null | undefined {
  const n = readNumber(text);
  if (n === null || n === undefined) return n;
  if (!DIGITS[kind]) return Number.isInteger(n) ? n : undefined;
  return Math.round(n * 10 ** DIGITS[kind]) / 10 ** DIGITS[kind];
}
export const NUM_ERROR: Record<NumKind, string> = {
  VND: "Không đọc được số tiền. Gõ 1.250.000, 950k hoặc 1,2tr", USD: "Không đọc được số tiền. Gõ 97,5 hoặc 1.250", KM: "Không đọc được số km. Gõ 80,5 hoặc 1.250",
  PCT: "Không đọc được số %", NUM: "Không đọc được số", INT: "Nhập số nguyên",
};
/** Hiện số trong ô: VND, km kiểu Việt "1.250.000" · "80,5"; USD kiểu Mỹ như trên invoice "1,250.50" */
export const showNum = (n: number | null | undefined, kind: NumKind): string =>
  n === null || n === undefined ? "" : n.toLocaleString(kind === "USD" ? "en-US" : "vi-VN", { maximumFractionDigits: DIGITS[kind] });

/** Ô số ở báo giá: trống / không phải số → null */
export const parseNumText = (text: string): number | null => readNumber(text) ?? null;
/** Số → chữ để sửa trong ô (dấu phẩy thập phân, không chấm nghìn) */
export const numText = (n: number) => (Number.isFinite(n) ? String(n).replace(".", ",") : "0");

let fresh: EventTarget | null = null;
/**
 * Bấm / Tab vào ô số → bôi đen số cũ, gõ là thay luôn. Trình duyệt đặt lại con trỏ khi nhấn và nhả chuột nên bôi đen lại ở `click`
 * (chỉ lần bấm đầu; bấm lần nữa để đặt con trỏ). Không dùng timer: gõ nhanh sẽ bị nuốt chữ số đầu.
 */
export const selectAllProps = {
  onFocus: (e: { currentTarget: HTMLInputElement }) => { fresh = e.currentTarget; e.currentTarget.select(); },
  onClick: (e: { currentTarget: HTMLInputElement; stopPropagation: () => void }) => {
    e.stopPropagation();
    const first = fresh === e.currentTarget;
    fresh = null;
    const { selectionStart: a, selectionEnd: b, value } = e.currentTarget;
    const dragged = a !== b && !(a === 0 && b === value.length);
    if (first && !dragged) e.currentTarget.select();
  },
};
