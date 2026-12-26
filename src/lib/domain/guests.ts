/**
 * Cách đếm khách, dùng chung cho báo giá và booking. Mốc tuổi là cấu hình ở Thông số kinh doanh (`childFrom`, `adultFrom`);
 * báo giá / booking giữ mốc lúc tạo (db/0194). Em bé miễn phí, không tính vào số khách để ra giá, phòng, vé; vẫn có tên trong danh sách khách.
 */
export interface Ages {
  /** Từ tuổi này là trẻ em; nhỏ hơn là em bé */
  childFrom?: number;
  /** Từ tuổi này là người lớn */
  adultFrom?: number;
}
/** Giá trị ban đầu khi chưa có cấu hình */
export const DEFAULT_AGES: Required<Ages> = { childFrom: 4, adultFrom: 10 };
export const agesOf = (a?: Ages): Required<Ages> => ({ childFrom: a?.childFrom ?? DEFAULT_AGES.childFrom, adultFrom: a?.adultFrom ?? DEFAULT_AGES.adultFrom });

/** ⓘ của 3 ô số khách */
export function ageInfo(a?: Ages) {
  const { childFrom, adultFrom } = agesOf(a);
  return { adults: `Từ ${adultFrom} tuổi. Trẻ nhỏ hơn nhưng trả như người lớn thì cũng ghi ở đây.`, children: `Từ ${childFrom} đến ${adultFrom - 1} tuổi`, infants: `Dưới ${childFrom} tuổi: miễn phí, không tính giá, phòng, vé; vẫn cần trong danh sách khách` };
}
/** "4–9 years" */
export const childAgeEn = (a?: Ages) => `${agesOf(a).childFrom}–${agesOf(a).adultFrom - 1} years`;
/** Biến mốc tuổi trong đoạn chính sách: {{child_from}} {{child_to}} {{adult_from}} */
export function fillAges(text: string, a?: Ages): string {
  const { childFrom, adultFrom } = agesOf(a);
  const v: Record<string, number> = { child_from: childFrom, child_to: adultFrom - 1, adult_from: adultFrom };
  return text.replace(/\{\{\s*(child_from|child_to|adult_from)\s*\}\}/g, (_, k: string) => String(v[k]));
}

export interface Party {
  adults: number;
  children: number;
  infants?: number;
}

/** Số khách tính giá, phòng, vé (không gồm em bé) */
export const paxOf = (p: Party) => p.adults + p.children;
/** Số người có mặt: danh sách khách */
export const headCount = (p: Party) => p.adults + p.children + (p.infants ?? 0);

/** "2 người lớn + 1 trẻ em + 1 em bé" */
export const partyText = (p: Party) => [`${p.adults} người lớn`, p.children && `${p.children} trẻ em`, p.infants && `${p.infants} em bé`].filter(Boolean).join(" + ");
/** "2 NL + 1 TE + 1 em bé" */
export const partyShort = (p: Party) => [`${p.adults} NL`, p.children && `${p.children} TE`, p.infants && `${p.infants} em bé`].filter(Boolean).join(" + ");
/** Dòng phụ của danh sách: "4 khách", có trẻ em / em bé thì "2 NL + 1 TE + 1 em bé" */
export const partyBrief = (p: Party) => (p.children || p.infants ? partyShort(p) : `${p.adults} khách`);
/** "4 khách (1 trẻ em, 1 em bé)": NCC, tin nhắn — số khách không gồm em bé */
export const paxNote = (p: Party & Ages) => {
  const { childFrom, adultFrom } = agesOf(p);
  return [p.children && `${p.children} trẻ em ${childFrom}–${adultFrom - 1} tuổi`, p.infants && `thêm ${p.infants} em bé dưới ${childFrom} tuổi`].filter(Boolean).join(", ");
};

const en = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Chỉ người lớn thì "4 travellers", còn lại "2 adults + 1 child + 1 infant" */
export const partyEn = (p: Party) =>
  p.children || p.infants
    ? [en(p.adults, "adult", "adults"), p.children && en(p.children, "child", "children"), p.infants && en(p.infants, "infant", "infants")].filter(Boolean).join(" + ")
    : en(p.adults, "traveller", "travellers");
