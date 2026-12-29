import { PRODUCT_CATEGORY_LABEL, type ProductCategory, type Unit } from "./catalog";
import { cityNorm } from "./city";
import { defaultOption, serviceName, type ProductGroup, type VehicleRule } from "./quote-auto";
import { isNightly, quoteSortOf, runs, tripNights } from "./tick-grid";

/**
 * Nút "AI tính giá" ở tab Tính giá: AI đọc chương trình đang có và chọn dịch vụ trong danh mục (đã lọc theo thành phố) cho từng ngày.
 * Không đụng chương trình. AI chỉ trả mã dịch vụ + ngày; lý do / mục thiếu chỉ hiện trong hộp duyệt, không lưu vào báo giá.
 * Số lượng, giá: màn soạn tính như khi sales tự tick. Hàm thuần, test ở tests/service-suggest.test.ts.
 */

export interface SuggestDay { dayNo: number; title?: string; city?: string; dest?: string[]; meals?: string; content?: string }
export interface SuggestProduct { id: string; category: ProductCategory; name: string; city?: string }

/** Bản AI trả về (chưa kiểm) */
export interface RawServicePlan {
  services: { product: string; days: number[]; reason: string | null }[];
  missing: { day: number | null; item: string }[];
}

export interface ServicePick { productId: string; days: number[]; reason?: string }
export interface MissingItem { day?: number; item: string }

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

const isRoom = (c: ProductCategory) => c === "HOTEL" || c === "CRUISE";
/** Chữ chung trong tên khách sạn / tàu — bỏ ra khi dò tên trong chương trình */
const GENERIC = /\b(khach san|hotels?|resorts?|spa|villas?|cruises?|du thuyen|boutique|homestay|and)\b/g;
const coreName = (s: string) => cityNorm(s).replace(GENERIC, " ").replace(/\s+/g, " ").trim();

/**
 * Danh mục gửi AI, gọn mà đủ:
 * - mỗi tuyến xe một dòng (loại xe app tự chọn theo số khách), chỉ dịch vụ đang hiện ở bảng tick, thuộc thành phố / miền của chương trình;
 * - khách sạn / tàu không có thứ tự sheet nên trước đây không gửi được cái nào: gửi những nơi chương trình nhắc tên, rồi tới nơi
 *   tour mẫu của công ty đang dùng ở thành phố đó (`usual`: mã dịch vụ → số lần dùng). Cả nghìn khách sạn còn lại để sales tự chọn.
 */
export function suggestCatalog(o: {
  groups: Iterable<ProductGroup>;
  cityIds: Set<string>;
  regions: Set<string>;
  pax: number;
  rules?: VehicleRule[];
  programText: string;
  usual: Map<string, number>;
  cityName: (id: string) => string | undefined;
}): SuggestProduct[] {
  const hay = ` ${cityNorm(o.programText)} `;
  const out: (SuggestProduct & { rank: number })[] = [];
  for (const g of o.groups) {
    const cities = [...new Set(g.options.flatMap((x) => x.product.cityIds ?? []))];
    const here = cities.filter((c) => o.cityIds.has(c));
    if (isRoom(g.category)) {
      if (!here.length) continue;
      const core = coreName(g.name);
      const named = core.length >= 5 && hay.includes(` ${core} `);
      const used = g.options.map((x) => ({ x, n: o.usual.get(x.product.id) ?? 0 })).sort((a, b) => b.n - a.n)[0];
      if (!named && !used.n) continue;
      const p = (used.n ? used.x : g.options[0]).product;
      out.push({ id: p.id, category: g.category, name: serviceName(p), city: here.map((c) => o.cityName(c)).filter(Boolean).join(", ") || undefined, rank: named ? -1e6 : -used.n });
      continue;
    }
    const sort = quoteSortOf(g.options);
    if (sort === undefined) continue;
    const region = g.region;
    if (cities.length ? !here.length : !!region && !o.regions.has(region)) continue;
    out.push({ id: defaultOption(g, o.pax, o.rules).product.id, category: g.category, name: g.name, rank: sort });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.rank - b.rank).map(({ rank: _r, ...p }) => p);
}

/** Chữ gửi AI: danh mục rút gọn theo nhóm (mã ngắn P1, P2… theo thứ tự ưu tiên), chương trình từng ngày, dịch vụ đã chọn */
export function serviceAiInput(o: {
  adults: number;
  children: number;
  days: SuggestDay[];
  current: { dayNo: number | null; name: string }[];
  catalog: SuggestProduct[];
}): { text: string; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  let group = "";
  const catalog = o.catalog.flatMap((p, i) => {
    refs.set(`P${i + 1}`, p.id);
    const line = `P${i + 1} ${clip(p.name, 120)}${p.city ? ` [${p.city}]` : ""}`;
    if (p.category === group) return [line];
    group = p.category;
    return [`# ${PRODUCT_CATEGORY_LABEL[p.category] ?? p.category}`, line];
  });
  const days = o.days.map((d, i) => [
    `Day ${d.dayNo}: ${clip(d.title, 160) || "(no title)"}`,
    d.city && i < o.days.length - 1 ? `Overnight: ${d.city}` : "",
    d.dest?.length ? `Visits: ${d.dest.join(", ")}` : "",
    d.meals ? `Meals: ${d.meals}` : "",
    // 9/10 ngày của tour mẫu dưới 1.900 ký tự; cắt ngắn hơn là mất các điểm tham quan buổi chiều
    d.content ? clip(d.content, 2000) : "",
  ].filter(Boolean).join("\n"));
  const byLine = new Map<string, (number | null)[]>();
  for (const l of o.current) byLine.set(clip(l.name, 120), [...(byLine.get(clip(l.name, 120)) ?? []), l.dayNo]);
  const current = [...byLine].map(([name, ds]) => `${name}: ${ds.includes(null) ? "whole trip" : `day ${ds.join(", ")}`}`);
  const text = [
    "<catalog>",
    catalog.join("\n") || "(empty)",
    "</catalog>",
    `<program travellers="${o.adults} adults, ${o.children} children">`,
    days.join("\n"),
    "</program>",
    "<already_selected>",
    current.join("\n") || "(none)",
    "</already_selected>",
  ].join("\n");
  return { text, refs };
}

/** Kế hoạch AI → mã thật, ngày hợp lệ (trống = cả tour), gộp dịch vụ lặp, bỏ mục thiếu rỗng */
export function readServicePlan(raw: RawServicePlan, refs: Map<string, string>, nDays: number): { picks: ServicePick[]; missing: MissingItem[] } {
  const by = new Map<string, ServicePick>();
  for (const s of raw.services ?? []) {
    const id = refs.get(s.product?.trim());
    if (!id) continue;
    const days = [...new Set((s.days ?? []).filter((d) => Number.isInteger(d) && d >= 1 && d <= nDays))].sort((a, b) => a - b);
    if ((s.days ?? []).length && !days.length) continue; // chỉ toàn ngày sai
    const cur = by.get(id);
    if (cur) {
      cur.days = cur.days.length && days.length ? [...new Set([...cur.days, ...days])].sort((a, b) => a - b) : [];
      continue;
    }
    const reason = clip(s.reason ?? undefined, 160);
    by.set(id, { productId: id, days, ...(reason ? { reason } : {}) });
  }
  const missing = (raw.missing ?? [])
    .map((m) => ({ day: m.day && m.day >= 1 && m.day <= nDays ? m.day : undefined, item: clip(m.item, 160) }))
    .filter((m) => m.item)
    .slice(0, 30)
    .map((m) => (m.day ? m : { item: m.item }));
  return { picks: [...by.values()], missing };
}

/**
 * Dòng cần tạo cho 1 dịch vụ ở các ngày đã chọn — cùng quy tắc với bảng tick (`setRowDays`):
 * khách sạn / tàu theo đêm: mỗi chuỗi đêm liền nhau 1 dòng (times = số đêm); tàu trọn chuyến tính 1 lần ở ngày lên tàu;
 * không chọn ngày = 1 dòng cả tour. `nDays`: số ngày của chương trình — đêm của ngày cuối bị bỏ.
 */
export function linesForDays(p: { category: ProductCategory; unit: Unit; name?: string }, days: number[], nDays?: number): { dayNo: number | null; times?: number }[] {
  const want = [...new Set(days)].sort((a, b) => a - b);
  if (!want.length) return [{ dayNo: null }];
  if (isNightly(p)) {
    // Ngày cuối không có đêm nghỉ: bỏ đêm từ ngày cuối trở đi
    const nights = nDays ? want.filter((d) => d < nDays) : want;
    return runs(nights).map(([a, b]) => ({ dayNo: a, times: b - a + 1 }));
  }
  const trip = tripNights(p);
  const starts = trip ? want.reduce<number[]>((s, d) => (s.length && d <= s[s.length - 1] + trip ? s : [...s, d]), []) : want;
  return starts.map((d) => ({ dayNo: d }));
}
