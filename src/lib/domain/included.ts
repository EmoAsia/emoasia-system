import type { QuoteBlock } from "./program";
import type { QuoteDay, QuoteLine } from "./quote";
import { serviceNameEn } from "./service-name";
import { lineDays, mealSet, packageDays } from "./tick-grid";

/**
 * "Bao gồm / Không bao gồm" trên chương trình gửi khách.
 * Bao gồm luôn suy từ dịch vụ ở Tính giá + bữa trong chương trình (không lưu nên không bao giờ cũ); bảng `quote_block` chỉ lưu:
 * đoạn sales tự thêm, và dòng tự sinh mà sales đã sửa chữ (`autoKey` + nội dung) hoặc ẩn (`autoKey` + `hidden`).
 */

type IncLine = Pick<QuoteLine, "dayNo" | "category" | "name" | "unit" | "times" | "quantity"> & { unitCost?: number; productId?: string | null };
export interface AutoIncluded {
  key: string;
  title: string;
  bodyEn: string;
}
type Row = Pick<QuoteBlock, "kind" | "title" | "bodyEn" | "autoKey" | "autoText" | "hidden">;

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Các dòng "Bao gồm" (tiếng Anh, không nêu giá) sinh từ dịch vụ; `nameEn`: tên tiếng Anh ở danh mục theo id dịch vụ */
export function includedFromLines(lines: IncLine[], days: Pick<QuoteDay, "meals">[], nameEn: (productId: string) => string | undefined = () => undefined): AutoIncluded[] {
  // Vé, vé bay chưa có giá là chưa tính tiền: không ghi là đã gồm
  const of = (...cats: string[]) => lines.filter((l) => cats.includes(l.category) && !(l.unitCost === 0 && (l.category === "FLIGHT" || l.category === "TICKET")));
  const name = (l: IncLine) => serviceNameEn(l, l.productId ? nameEn(l.productId) : undefined).name;
  const out: AutoIncluded[] = [];
  const hotels = of("HOTEL");
  if (hotels.length) {
    // Đếm theo đêm, không cộng theo dòng: 2 hạng phòng cùng đêm vẫn là 1 đêm
    const byHotel = new Map<string, { nights: Set<number>; loose: number }>();
    for (const l of hotels) {
      const h = byHotel.get(name(l)) ?? { nights: new Set<number>(), loose: 0 };
      for (const d of lineDays(l, Infinity)) h.nights.add(d);
      if (!l.dayNo) h.loose += l.unit === "ROOM_NIGHT" ? Math.max(1, Math.round(l.times || 1)) : 1;
      byHotel.set(name(l), h);
    }
    out.push({ key: "HOTEL", title: "Accommodation", bodyEn: [...byHotel].map(([n, h]) => `${plural(h.nights.size + h.loose, "night")} at ${n}`).join(", ") });
  }
  const list = (key: string, title: string) => { const xs = of(key).filter((l) => !/phụ thu/i.test(l.name)); if (xs.length) out.push({ key, title, bodyEn: uniq(xs.map(name)).join(key === "JOIN_TOUR" ? "; " : ", ") }); };
  const fixed = (key: string, title: string, bodyEn: string) => { if (of(key).length) out.push({ key, title, bodyEn }); };
  const ships = of("CRUISE").filter((l) => !/phụ thu/i.test(l.name));
  if (ships.length) out.push({ key: "CRUISE", title: "Cruise", bodyEn: uniq(ships.map((l) => { const d = packageDays(l.name); return `${name(l)}${d > 1 ? ` (${plural(d - 1, "night")})` : ""}`; })).join(", ") });
  list("FLIGHT", "Flights");
  // Vé xe ghép (limousine, cabin lên Sapa) khác xe riêng; chỉ có đón tiễn sân bay thì nói đúng là đón tiễn
  const rides = of("TRANSPORT").filter((l) => !/phụ thu/i.test(l.name)), seats = rides.filter((l) => l.unit === "PAX" || l.unit === "TICKET"), cars = rides.filter((l) => !seats.includes(l));
  if (cars.length) {
    const airport = cars.every((l) => /sân bay|airport/i.test(l.name) && !/tour/i.test(l.name));
    out.push(airport ? { key: "TRANSPORT", title: "Airport transfers", bodyEn: "private air-conditioned vehicle with driver" } : { key: "TRANSPORT", title: "Private transport", bodyEn: "air-conditioned vehicle with driver as per itinerary" });
  }
  if (seats.length) out.push({ key: "COACH", title: "Shared transport", bodyEn: uniq(seats.map((l) => (l.productId && nameEn(l.productId)) || coachEn(l.name))).join(", ") });
  // Gói "Tour riêng …" cùng nhóm Tour ghép: không ghi là tour ghép cho khách đi riêng
  const own = of("JOIN_TOUR").filter((l) => /tour riêng|\bprivate\b/i.test(l.name)).length;
  list("JOIN_TOUR", !own ? "Shared tours" : own === of("JOIN_TOUR").length ? "Private tours" : "Day tours");
  fixed("GUIDE", "Guide", "English-speaking guide as per itinerary");
  const meals = { B: 0, L: 0, D: 0 };
  for (const d of days) for (const m of mealSet(d.meals)) if (m in meals) meals[m as keyof typeof meals]++;
  if (meals.B + meals.L + meals.D > 0)
    out.push({ key: "MEALS", title: "Meals", bodyEn: [meals.B && plural(meals.B, "breakfast"), meals.L && plural(meals.L, "lunch", "lunches"), meals.D && plural(meals.D, "dinner")].filter(Boolean).join(", ") });
  fixed("TICKET", "Entrance fees", "sightseeing tickets as per itinerary");
  fixed("WATER", "Water", "bottled water during transfers");
  fixed("TIPS", "Tips", "tips for guide and driver");
  fixed("INSURANCE", "Travel insurance", "as per policy");
  fixed("EVISA", "E-visa", "Vietnam e-visa");
  list("OVERSEAS_TOUR", "Services abroad");
  return out;
}

/** "Xe giường nằm / tàu hỏa Hà Nội - Sapa (2 chiều) · Xe Limo" → "Hanoi – Sapa limousine bus, round trip" */
function coachEn(name: string): string {
  const kind = name.split(" · ").at(-1)!, what = /limo|dcar/i.test(kind) ? "limousine bus" : /cabin|giường/i.test(kind) ? "cabin sleeper bus" : /tàu/i.test(kind) ? "train" : "bus";
  const way = /2 chiều|khứ hồi/i.test(name) ? ", round trip" : /1 chiều/i.test(name) ? ", one way" : "";
  return `${/hà nội/i.test(name) && /sa ?pa/i.test(name) ? "Hanoi – Sapa " : ""}${what}${way || (/sa ?pa/i.test(name) ? "" : " as per itinerary")}`;
}

/** Đoạn cũ / đoạn mẫu nói đúng điều đã suy được từ dịch vụ → không hiện thêm lần nữa khi đã có dòng tự sinh */
const DERIVED_TITLES = new Set([
  "accommodation", "cruise", "flights", "domestic flights", "private transport", "airport transfers", "shared transport", "transport", "shared tours", "private tours", "day tours", "guide", "meals", "meals & tickets",
  "entrance fees", "water", "tips", "travel insurance", "e-visa", "services abroad",
]);
export const isDerivedIncluded = (b: Pick<QuoteBlock, "kind" | "title" | "autoKey">) => b.kind === "INCLUDED" && !b.autoKey && DERIVED_TITLES.has(b.title.trim().toLowerCase());
/** Đoạn "Included" viết tay cả danh sách (tour mẫu cũ) → dùng nguyên danh sách đó, không kèm dòng tự sinh */
export const isWholeList = (b: Pick<QuoteBlock, "kind" | "title" | "autoKey">) => b.kind === "INCLUDED" && !b.autoKey && /^(what(['’]?s| is) )?included?s?$/i.test(b.title.trim());

/** Từ khách tìm khi đọc danh sách viết tay, theo nhóm dịch vụ có giá trị lớn */
const LIST_WORDS: Record<string, RegExp> = {
  HOTEL: /hotel|accommodation|\bnights?\b|rooms?\b|homestay|resort/i,
  CRUISE: /cruise|\bboat|junk/i,
  FLIGHT: /flight|airfare|air ticket/i,
  TRANSPORT: /transfer|transport|vehicle|\bcar\b|\bvan\b/i,
  GUIDE: /guide/i,
  MEALS: /meal|breakfast|lunch|dinner/i,
};
/** Danh sách "Included" viết tay (chép từ tour) mà dịch vụ đã bán chưa được nhắc tới, vd thêm khách sạn / vé bay sau khi chép */
export function unlistedServices(blocks: Row[], auto: AutoIncluded[]): string[] {
  const own = blocks.filter((b) => b.kind === "INCLUDED" && !b.autoKey);
  if (!own.some(isWholeList)) return [];
  const text = own.map((b) => `${b.title} ${b.bodyEn}`).join("\n");
  return auto.filter((a) => LIST_WORDS[a.key] && !LIST_WORDS[a.key].test(text)).map((a) => a.title);
}

export type IncludedItem<B> = { title: string; bodyEn: string; autoKey?: string; /** Sales đã sửa chữ dòng tự sinh */ edited?: boolean; /** Dịch vụ đổi sau khi sales sửa chữ */ outdated?: boolean; block?: B };

/** Danh sách Bao gồm khách thấy: dòng tự sinh (kèm phần sales sửa / ẩn) rồi tới đoạn tự thêm */
export function includedList<B extends Row>(blocks: B[], auto: AutoIncluded[]): IncludedItem<B>[] {
  const own = blocks.filter((b) => b.kind === "INCLUDED" && !b.autoKey);
  const manual = (xs: B[]): IncludedItem<B>[] => xs.map((b) => ({ title: b.title, bodyEn: b.bodyEn, block: b }));
  if (!auto.length || own.some(isWholeList)) return manual(own);
  return [
    ...auto.flatMap((a): IncludedItem<B>[] => {
      const b = blocks.find((x) => x.kind === "INCLUDED" && x.autoKey === a.key);
      if (b?.hidden) return [];
      return b ? [{ title: b.title, bodyEn: b.bodyEn, autoKey: a.key, edited: true, outdated: !!b.autoText && b.autoText !== a.bodyEn, block: b }] : [{ title: a.title, bodyEn: a.bodyEn, autoKey: a.key }];
    }),
    ...manual(own.filter((b) => !isDerivedIncluded(b))),
  ];
}

/** Mục đã nằm trong Bao gồm thì phải bỏ khỏi Không bao gồm */
const CONFLICTS: Record<string, RegExp> = {
  TIPS: /\b(tips?|tipping|gratuit(y|ies))\b/i,
  EVISA: /\be?-?visas?\b/i,
  INSURANCE: /\binsurances?\b/i,
};

/** Bỏ mục nhắc tới `re` trong 1 dòng "Drinks, tips, laundry and other personal expenses" → "Drinks, laundry and other personal expenses" */
function dropItem(line: string, re: RegExp): string {
  if (!re.test(line)) return line;
  const parts = line.split(/(\s*[,;]\s*)/);
  let out = "";
  for (let i = 0; i < parts.length; i += 2) {
    const item = parts[i];
    const kept = !re.test(item) ? item
      : /\b(for|to)\b/i.test(item.slice(item.search(re))) ? "" // "tips for guide and driver" là 1 mục
      : item.split(/\s+(?:and|&)\s+/i).filter((x) => !re.test(x)).join(" and ");
    if (kept.trim()) out += (out ? parts[i - 1] : "") + kept.trim();
  }
  if (/^[A-Z]/.test(line.trim())) out = out.replace(/^[a-z]/, (c) => c.toUpperCase());
  return out;
}

/** Danh sách Không bao gồm khách thấy: bỏ mục mâu thuẫn với Bao gồm (đã tính tips, e-visa, bảo hiểm trong giá) */
export function excludedList<B extends Row>(blocks: B[], includedKeys: Iterable<string>): B[] {
  const rules = [...includedKeys].flatMap((k) => (CONFLICTS[k] ? [CONFLICTS[k]] : []));
  return blocks.filter((b) => b.kind === "EXCLUDED").flatMap((b) => {
    if (rules.some((re) => re.test(b.title))) return [];
    const bodyEn = b.bodyEn.split("\n").flatMap((line) => { const x = rules.reduce(dropItem, line); return x.trim() || !line.trim() ? [x] : []; }).join("\n");
    return bodyEn.trim() || !b.bodyEn.trim() ? [{ ...b, bodyEn }] : [];
  });
}
