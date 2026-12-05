/**
 * Danh sách quốc tịch: lưu tên quốc gia tiếng Anh chuẩn (in ra rooming list, phiếu guide, invoice cho đối tác).
 * Ô chọn tìm được theo tên tiếng Anh, tên tiếng Việt, cách gọi khác (USA, UK, Úc…).
 * normalizeNationality: đổi chữ tự do (form cũ, import từ Sheet) về tên chuẩn; không nhận ra → undefined.
 */

/** [mã ISO 3166-1 alpha-2, tên tiếng Anh, cách gọi khác…] */
const RAW: [string, string, ...string[]][] = [
  ["AF", "Afghanistan", "Afghan"],
  ["AL", "Albania", "Albanian"],
  ["DZ", "Algeria", "Algerian"],
  ["AD", "Andorra"],
  ["AO", "Angola"],
  ["AR", "Argentina", "Argentinian", "Argentine", "Á Căn Đình"],
  ["AM", "Armenia", "Armenian"],
  ["AU", "Australia", "Australian", "Aussie", "AUS", "Úc", "Uc"],
  ["AT", "Austria", "Austrian", "Áo"],
  ["AZ", "Azerbaijan"],
  ["BS", "Bahamas"],
  ["BH", "Bahrain"],
  ["BD", "Bangladesh", "Bangladeshi"],
  ["BB", "Barbados"],
  ["BY", "Belarus", "Belarusian"],
  ["BE", "Belgium", "Belgian", "Bỉ"],
  ["BZ", "Belize"],
  ["BJ", "Benin"],
  ["BT", "Bhutan"],
  ["BO", "Bolivia"],
  ["BA", "Bosnia and Herzegovina", "Bosnia"],
  ["BW", "Botswana"],
  ["BR", "Brazil", "Brazilian", "Brasil"],
  ["BN", "Brunei"],
  ["BG", "Bulgaria", "Bulgarian"],
  ["BF", "Burkina Faso"],
  ["BI", "Burundi"],
  ["KH", "Cambodia", "Cambodian", "Khmer", "Campuchia"],
  ["CM", "Cameroon"],
  ["CA", "Canada", "Canadian", "CAN"],
  ["CV", "Cape Verde", "Cabo Verde"],
  ["CF", "Central African Republic"],
  ["TD", "Chad"],
  ["CL", "Chile", "Chilean"],
  ["CN", "China", "Chinese", "PRC", "Trung Quốc", "TQ"],
  ["CO", "Colombia", "Colombian"],
  ["KM", "Comoros"],
  ["CG", "Congo"],
  ["CD", "DR Congo", "Democratic Republic of the Congo"],
  ["CR", "Costa Rica"],
  ["CI", "Côte d'Ivoire", "Ivory Coast"],
  ["HR", "Croatia", "Croatian"],
  ["CU", "Cuba", "Cuban"],
  ["CY", "Cyprus", "Cypriot"],
  ["CZ", "Czech Republic", "Czechia", "Czech", "Séc"],
  ["DK", "Denmark", "Danish", "Đan Mạch"],
  ["DJ", "Djibouti"],
  ["DM", "Dominica"],
  ["DO", "Dominican Republic"],
  ["EC", "Ecuador"],
  ["EG", "Egypt", "Egyptian", "Ai Cập"],
  ["SV", "El Salvador"],
  ["GQ", "Equatorial Guinea"],
  ["ER", "Eritrea"],
  ["EE", "Estonia", "Estonian"],
  ["SZ", "Eswatini", "Swaziland"],
  ["ET", "Ethiopia", "Ethiopian"],
  ["FJ", "Fiji"],
  ["FI", "Finland", "Finnish", "Phần Lan"],
  ["FR", "France", "French", "Pháp"],
  ["GA", "Gabon"],
  ["GM", "Gambia"],
  ["GE", "Georgia", "Georgian"],
  ["DE", "Germany", "German", "Deutschland", "Đức"],
  ["GH", "Ghana"],
  ["GR", "Greece", "Greek", "Hy Lạp"],
  ["GD", "Grenada"],
  ["GT", "Guatemala"],
  ["GN", "Guinea"],
  ["GW", "Guinea-Bissau"],
  ["GY", "Guyana"],
  ["HT", "Haiti"],
  ["HN", "Honduras"],
  ["HK", "Hong Kong", "Hongkong", "Hồng Kông"],
  ["HU", "Hungary", "Hungarian"],
  ["IS", "Iceland", "Icelandic"],
  ["IN", "India", "Indian", "Ấn Độ"],
  ["ID", "Indonesia", "Indonesian", "Indo"],
  ["IR", "Iran", "Iranian"],
  ["IQ", "Iraq", "Iraqi"],
  ["IE", "Ireland", "Irish", "Ai-len", "Ai Len"],
  ["IL", "Israel", "Israeli"],
  ["IT", "Italy", "Italian", "Ý", "Italia"],
  ["JM", "Jamaica", "Jamaican"],
  ["JP", "Japan", "Japanese", "Nhật", "Nhật Bản"],
  ["JO", "Jordan", "Jordanian"],
  ["KZ", "Kazakhstan", "Kazakh"],
  ["KE", "Kenya", "Kenyan"],
  ["KI", "Kiribati"],
  ["KR", "South Korea", "Korea", "Korean", "Republic of Korea", "Hàn", "Hàn Quốc"],
  ["KP", "North Korea", "Triều Tiên"],
  ["XK", "Kosovo"],
  ["KW", "Kuwait"],
  ["KG", "Kyrgyzstan"],
  ["LA", "Laos", "Lao", "Lào"],
  ["LV", "Latvia", "Latvian"],
  ["LB", "Lebanon", "Lebanese"],
  ["LS", "Lesotho"],
  ["LR", "Liberia"],
  ["LY", "Libya"],
  ["LI", "Liechtenstein"],
  ["LT", "Lithuania", "Lithuanian"],
  ["LU", "Luxembourg"],
  ["MO", "Macau", "Macao", "Ma Cao"],
  ["MG", "Madagascar"],
  ["MW", "Malawi"],
  ["MY", "Malaysia", "Malaysian", "Mã Lai"],
  ["MV", "Maldives"],
  ["ML", "Mali"],
  ["MT", "Malta", "Maltese"],
  ["MH", "Marshall Islands"],
  ["MR", "Mauritania"],
  ["MU", "Mauritius"],
  ["MX", "Mexico", "Mexican"],
  ["FM", "Micronesia"],
  ["MD", "Moldova"],
  ["MC", "Monaco"],
  ["MN", "Mongolia", "Mongolian", "Mông Cổ"],
  ["ME", "Montenegro"],
  ["MA", "Morocco", "Moroccan"],
  ["MZ", "Mozambique"],
  ["MM", "Myanmar", "Burma", "Burmese"],
  ["NA", "Namibia"],
  ["NR", "Nauru"],
  ["NP", "Nepal", "Nepali", "Nepalese"],
  ["NL", "Netherlands", "Dutch", "Holland", "Hà Lan"],
  ["NZ", "New Zealand", "Kiwi", "NZL"],
  ["NI", "Nicaragua"],
  ["NE", "Niger"],
  ["NG", "Nigeria", "Nigerian"],
  ["MK", "North Macedonia", "Macedonia"],
  ["NO", "Norway", "Norwegian", "Na Uy"],
  ["OM", "Oman"],
  ["PK", "Pakistan", "Pakistani"],
  ["PW", "Palau"],
  ["PS", "Palestine", "Palestinian"],
  ["PA", "Panama"],
  ["PG", "Papua New Guinea"],
  ["PY", "Paraguay"],
  ["PE", "Peru", "Peruvian"],
  ["PH", "Philippines", "Filipino", "Filipina", "Philippine", "Phi", "Phil"],
  ["PL", "Poland", "Polish", "Ba Lan"],
  ["PT", "Portugal", "Portuguese", "Bồ Đào Nha"],
  ["PR", "Puerto Rico"],
  ["QA", "Qatar"],
  ["RO", "Romania", "Romanian"],
  ["RU", "Russia", "Russian", "Russian Federation", "Nga"],
  ["RW", "Rwanda"],
  ["KN", "Saint Kitts and Nevis"],
  ["LC", "Saint Lucia"],
  ["VC", "Saint Vincent and the Grenadines"],
  ["WS", "Samoa"],
  ["SM", "San Marino"],
  ["ST", "São Tomé and Príncipe"],
  ["SA", "Saudi Arabia", "Saudi", "Ả Rập Xê Út"],
  ["SN", "Senegal"],
  ["RS", "Serbia", "Serbian"],
  ["SC", "Seychelles"],
  ["SL", "Sierra Leone"],
  ["SG", "Singapore", "Singaporean", "SG", "Sing"],
  ["SK", "Slovakia", "Slovak"],
  ["SI", "Slovenia", "Slovenian"],
  ["SB", "Solomon Islands"],
  ["SO", "Somalia"],
  ["ZA", "South Africa", "South African", "Nam Phi"],
  ["SS", "South Sudan"],
  ["ES", "Spain", "Spanish", "España", "Tây Ban Nha", "TBN"],
  ["LK", "Sri Lanka", "Sri Lankan"],
  ["SD", "Sudan"],
  ["SR", "Suriname"],
  ["SE", "Sweden", "Swedish", "Thụy Điển"],
  ["CH", "Switzerland", "Swiss", "Thụy Sĩ"],
  ["SY", "Syria", "Syrian"],
  ["TW", "Taiwan", "Taiwanese", "Đài Loan"],
  ["TJ", "Tajikistan"],
  ["TZ", "Tanzania"],
  ["TH", "Thailand", "Thai", "Thái", "Thái Lan"],
  ["TL", "Timor-Leste", "East Timor"],
  ["TG", "Togo"],
  ["TO", "Tonga"],
  ["TT", "Trinidad and Tobago"],
  ["TN", "Tunisia"],
  ["TR", "Turkey", "Türkiye", "Turkish", "Thổ Nhĩ Kỳ"],
  ["TM", "Turkmenistan"],
  ["TV", "Tuvalu"],
  ["UG", "Uganda"],
  ["UA", "Ukraine", "Ukrainian"],
  ["AE", "United Arab Emirates", "UAE", "Emirati", "Dubai"],
  ["GB", "United Kingdom", "UK", "U.K.", "British", "Britain", "Great Britain", "England", "English", "Scotland", "Scottish", "Wales", "Welsh", "Northern Ireland", "Anh"],
  ["US", "United States", "USA", "U.S.A.", "U.S.", "America", "American", "United States of America", "Mỹ", "Hoa Kỳ"],
  ["UY", "Uruguay"],
  ["UZ", "Uzbekistan"],
  ["VU", "Vanuatu"],
  ["VA", "Vatican City", "Vatican"],
  ["VE", "Venezuela"],
  ["VN", "Vietnam", "Viet Nam", "Vietnamese", "Việt Nam", "VN"],
  ["YE", "Yemen"],
  ["ZM", "Zambia"],
  ["ZW", "Zimbabwe"],
];

export interface Country {
  code: string;
  name: string;
  /** Tên tiếng Việt (Intl) — hiện cạnh tên trong ô chọn */
  vi?: string;
  /** Tên tiếng Việt + cách gọi khác, để tìm */
  aliases: string[];
}

/** Tên tiếng Việt (lấy từ Intl, chỉ để tìm — không lưu) */
const viName = (() => {
  try {
    const d = new Intl.DisplayNames(["vi"], { type: "region" });
    return (code: string) => {
      try {
        return d.of(code);
      } catch {
        return undefined;
      }
    };
  } catch {
    return () => undefined;
  }
})();

export const COUNTRIES: Country[] = RAW.map(([code, name, ...aliases]) => {
  const vi = viName(code);
  const v = vi && vi !== name && vi !== code ? vi : undefined;
  return { code, name, vi: v, aliases: [...aliases, ...(v ? [v] : [])] };
}).sort((a, b) => a.name.localeCompare(b.name, "en"));

export const COUNTRY_NAMES = new Set(COUNTRIES.map((c) => c.name));

/** Bỏ dấu, chữ thường, chỉ giữ chữ & số */
export const foldCountry = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const INDEX = new Map<string, string>();
for (const c of COUNTRIES) {
  // Không tự nhận mã ISO 2 chữ (vd. "NA" = Namibia dễ nhầm với "không có") — mã phổ biến đã có trong cách gọi khác (USA, UK, AUS…)
  for (const k of [c.name, ...c.aliases]) {
    const f = foldCountry(k);
    if (f && !INDEX.has(f)) INDEX.set(f, c.name);
  }
}

/**
 * Chữ tự do → tên quốc gia chuẩn. "úc", "AU", "Australian", "australia " → "Australia".
 * Không nhận ra → undefined (import: giữ nguyên chữ gốc và cảnh báo để map tay).
 */
export function normalizeNationality(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const f = foldCountry(raw);
  if (!f) return undefined;
  return INDEX.get(f) ?? INDEX.get(f.replace(/ (citizen|national|passport)$/, ""));
}


/** Lựa chọn lọc theo quốc tịch: các giá trị đang có, nhiều nhất lên đầu, kèm số lượng */
export function nationalityOptions(values: (string | undefined | null)[]): { value: string; label: string }[] {
  const n = new Map<string, number>();
  for (const v of values) if (v?.trim()) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v, c]) => ({ value: v, label: `${v} (${c})` }));
}

/**
 * Điểm khớp khi tìm trong ô chọn (0 = loại): trùng hẳn tên / cách gọi > bắt đầu bằng > một từ bắt đầu bằng > chứa.
 * Nhiều từ: từ nào cũng phải có.
 */
export function countryMatchScore(c: Pick<Country, "name" | "aliases">, search: string): number {
  const q = foldCountry(search);
  if (!q) return 1;
  const names = [c.name, ...c.aliases].map(foldCountry);
  const all = names.join(" ");
  if (!q.split(" ").every((t) => all.includes(t))) return 0;
  if (names.includes(q)) return 1;
  if (names.some((n) => n.startsWith(q))) return 0.9;
  if (names.some((n) => n.split(" ").some((w) => w.startsWith(q)))) return 0.7;
  return 0.3;
}
