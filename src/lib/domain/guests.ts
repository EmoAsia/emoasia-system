/**
 * Cách đếm khách, dùng chung cho báo giá và booking (chính sách công ty): từ 10 tuổi là người lớn, 4–9 tuổi là trẻ em,
 * dưới 4 tuổi là em bé. Em bé miễn phí, không tính vào số khách để ra giá, phòng, vé; vẫn có tên trong danh sách khách.
 */
export const AGE_INFO = { adults: "Từ 10 tuổi. Trẻ nhỏ hơn nhưng trả như người lớn thì cũng ghi ở đây.", children: "Từ 4 đến 9 tuổi", infants: "Dưới 4 tuổi: miễn phí, không tính giá, phòng, vé; vẫn cần trong danh sách khách" };
export const CHILD_AGE_EN = "4–9 years";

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
export const paxNote = (p: Party) => [p.children && `${p.children} trẻ em 4–9 tuổi`, p.infants && `thêm ${p.infants} em bé dưới 4 tuổi`].filter(Boolean).join(", ");

const en = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Chỉ người lớn thì "4 travellers", còn lại "2 adults + 1 child + 1 infant" */
export const partyEn = (p: Party) =>
  p.children || p.infants
    ? [en(p.adults, "adult", "adults"), p.children && en(p.children, "child", "children"), p.infants && en(p.infants, "infant", "infants")].filter(Boolean).join(" + ")
    : en(p.adults, "traveller", "travellers");
