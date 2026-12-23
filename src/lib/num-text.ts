/** Chữ trong ô số → số: nhận "1.250", "1250", "17,5", "17.5"; trống / không phải số → null */
export function parseNumText(text: string): number | null {
  const t = text.trim().replace(/\s/g, "");
  if (!t) return null;
  const v = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", "."));
  return Number.isFinite(v) && v >= 0 ? v : null;
}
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
