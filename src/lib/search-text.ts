/** Bỏ dấu + chữ thường: gõ "nguyen" / "da nang" vẫn ra "Nguyễn" / "Đà Nẵng" */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();

/** Từ khoá là số điện thoại (≥ 6 số, kèm + ( ) - . khoảng trắng) → phần chữ số, bỏ 00 / 0 đầu; không phải → "" */
function phoneNeedle(q: string): string {
  if (!/^[\d+().\-\s]+$/.test(q)) return "";
  const d = q.replace(/\D/g, "");
  return d.length >= 6 ? d.replace(/^0+/, "") : "";
}

/**
 * Tìm trong danh sách (DataTable, Ctrl K, ghi chú nhanh): mọi từ đều có trong chuỗi, không phân biệt dấu;
 * số điện thoại viết liền hay cách quãng, có hay không mã nước đều khớp.
 */
export function textMatcher(query: string): (hay: string) => boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return () => true;
  const phone = phoneNeedle(query.trim());
  return (hay) => {
    const h = fold(hay);
    return words.every((w) => h.includes(w)) || (!!phone && (h.match(/[\d+().\-\s]{6,}/g) ?? []).some((x) => x.replace(/\D/g, "").includes(phone)));
  };
}
