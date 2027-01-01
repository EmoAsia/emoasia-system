import type { ProductCategory } from "./catalog";

/**
 * Tên dịch vụ trên chương trình gửi khách (tiếng Anh): lấy Tên tiếng Anh ở danh mục; chưa nhập thì suy từ tên tiếng Việt
 * (bỏ "Khách sạn / Du thuyền / Tour ghép / Vé máy bay", 2N1Đ → 2D1N, bỏ dấu) để khách không phải đọc tiếng Việt.
 */

/** Nhóm dịch vụ có tên hiện cho khách (nhóm khác chỉ ghi chung: xe riêng, guide, vé…) */
const NAMED: ProductCategory[] = ["HOTEL", "CRUISE", "FLIGHT", "JOIN_TOUR", "OVERSEAS_TOUR"];

const VI = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i;
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
const has = (s: string, re: RegExp) => re.test(fold(s));

/** Chữ tiếng Việt hay gặp trong tên dịch vụ → tiếng Anh (chạy trước khi bỏ dấu) */
const WORDS: [RegExp, string][] = [
  [/(\d+)\s*N\s*(\d+)\s*Đ(?!\p{L})/giu, "$1D$2N"],
  [/(?<!\p{L})(?:nửa|½|1\/2)\s*ngày/giu, "half-day tour"],
  [/(?<![\p{L}\d])(?:cả|1|một)\s*ngày/giu, "day tour"],
  [/(\d+)\s*ngày/giu, "$1 days"],
  [/(\d+)\s*đêm/giu, "$1 nights"],
  [/(?<!\p{L})khứ hồi/giu, "round trip"],
  [/(?<!\p{L})(?:một|1) chiều/giu, "one way"],
  [/\((?:bằng )?(?:tàu|xe|thuyền)\)/giu, ""],
  [/(?<!\p{L})phòng(?!\p{L})/giu, ""],
  [/(?<!\p{L})hướng biển/giu, "sea view"],
  [/(?<!\p{L})giường đôi/giu, "double"],
  [/(?<!\p{L})hai giường/giu, "twin"],
  [/(?<!\p{L})ban công/giu, "balcony"],
  [/(?<!\p{L})hà nội/giu, "Hanoi"],
  [/(?<!\p{L})sài gòn/giu, "Saigon"],
  [/(?<!\p{L})(?:tp\.?\s*)?(?:hcm|hồ chí minh)(?!\p{L})/giu, "Ho Chi Minh City"],
  [/(?<!\p{L})sa pa(?!\p{L})/giu, "Sapa"],
];
const PREFIX: Partial<Record<ProductCategory, RegExp>> = {
  HOTEL: /^(?:khách sạn|ks\.?|resort|homestay|nhà nghỉ)\s+/iu,
  CRUISE: /^(?:du thuyền|tàu)\s+/iu,
  FLIGHT: /^vé (?:máy bay|tàu)\s+/iu,
  JOIN_TOUR: /^tour(?: ghép)?\s+/iu,
};

/** Tên tour ghép nói nơi đến ("Hạ Long 1 ngày"); trong tên khách sạn / tàu thì là tên riêng, giữ nguyên */
const BAYS: [RegExp, string][] = [
  [/(?<!\p{L})(?:vịnh )?hạ long(?! bay)/giu, "Ha Long Bay"],
  [/(?<!\p{L})(?:vịnh )?lan hạ(?! bay)/giu, "Lan Ha Bay"],
];

const tidy = (s: string) => {
  let x = s;
  for (const [re, to] of WORDS) x = x.replace(re, to);
  return fold(x).replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
};

/** Tên chính + lựa chọn (hạng phòng, cabin) sau dấu " – " — chỉ khách sạn / tàu có lựa chọn; chặng bay "Hà Nội – Đà Nẵng" là 1 tên */
function split(name: string, category: ProductCategory): [string, string | undefined] {
  if (category !== "HOTEL" && category !== "CRUISE") return [name.trim(), undefined];
  const [base, ...rest] = name.split(/\s+[–—-]\s+/);
  // "Sunny Ocean Hotel-3sao", "Tonkin (5* Boutique)": hạng sao ghi kèm tên là ghi chú nội bộ
  return [base.replace(/\s*[-–]?\s*\(?\s*\d\s*(?:sao|\*)\s*\+?(?:[^()]*\))?\s*$/i, "").trim() || base.trim(), rest.join(" – ").trim() || undefined];
}

export interface ServiceName {
  /** Tên không kèm hạng phòng / cabin */
  name: string;
  /** "Deluxe", "Suite cabin" */
  option?: string;
}

export function serviceNameEn(l: { name: string; category: ProductCategory }, nameEn?: string | null): ServiceName {
  const [viBase, viOption] = split(l.name, l.category);
  if (nameEn?.trim()) {
    const [name, option] = split(nameEn, l.category);
    return { name, option: option ?? (viOption && !fold(nameEn).toLowerCase().includes(fold(viOption).toLowerCase()) ? tidy(viOption) : undefined) };
  }
  const prefix = PREFIX[l.category];
  const cut = prefix ? viBase.replace(prefix, "") : viBase;
  let name = tidy(l.category === "JOIN_TOUR" ? BAYS.reduce((x, [re, to]) => x.replace(re, to), cut) : cut);
  // "Khách sạn Hoa Sen Hà Nội" → "Hoa Sen Hanoi Hotel"; "Du thuyền Ngọc Trai 2N1Đ" → "Ngoc Trai Cruise 2D1N"
  if (cut !== viBase && l.category === "HOTEL" && !has(name, /hotel|resort|homestay|villa|lodge|inn|hostel|retreat|spa/i)) name = `${name} ${/^resort/i.test(viBase) ? "Resort" : /^homestay/i.test(viBase) ? "Homestay" : "Hotel"}`;
  if (cut !== viBase && l.category === "CRUISE" && !has(name, /cruise/i)) name = name.replace(/\s*(\d+D\d+N)?$/i, (_, d?: string) => ` Cruise${d ? ` ${d}` : ""}`);
  return { name: name || fold(l.name), option: viOption ? tidy(viOption) : undefined };
}

/** Dịch vụ hiện tên cho khách mà danh mục chưa có tên tiếng Anh và tên còn chữ tiếng Việt */
export const needsNameEn = (l: { name: string; category: ProductCategory }, nameEn?: string | null) => NAMED.includes(l.category) && !nameEn?.trim() && VI.test(l.name);
