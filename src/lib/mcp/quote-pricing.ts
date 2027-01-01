import { HOTEL_RULE, isPrivateSize, LEAN_RULE, PRIVATE_RULE, ROUTE_RULE, sharedTourNote } from "../domain/private-tour";
import type { TourDay } from "../domain/tour";
import { doubleGuideDays, mainMeals, offPlaceDays } from "../domain/auto-days";
import { effectivePrice, isWeekend, PRODUCT_CATEGORY_LABEL, UNIT_LABEL, type Product, type ProductCategory } from "../domain/catalog";
import { addDays } from "../domain/dates";
import { holidayOf } from "../domain/transport";
import { cityByCode, cityNorm, cityTerms, type City } from "../domain/city";
import { bedGuests, dayDate, quoteTotals, type QuoteLine } from "../domain/quote";
import { autoCtx, autoQty, defaultOption, lineName, manualUnit, serviceName, syncAuto, vehicleWarnings, type ProductGroup } from "../domain/quote-auto";
import { retripLines } from "../domain/quote-source";
import { linesForDays } from "../domain/service-suggest";
import { singleSupplementCost, singleSupplementSell } from "../domain/tour";
import { mealTicket, normMeals, coverage, coverageGaps, freshMornings, gapSummary, hasOnDay, isNightly, lineDays, packageDays, quoteSortOf, wholeKind, withBreakfast, type CoverageSkip } from "../domain/tick-grid";
import { includedFromLines } from "../domain/included";
import { localTripGroup, localTrips } from "../domain/vehicle-zones";
import { costInfoFor } from "../data/quote-source";
import { contractsDuring } from "../data/suppliers";
import { transportHolidayInfo } from "../data/transport";
import { pricesByProduct, productGroupIndex } from "../data/repo";
import { canViewCatalog } from "../rbac";
import { quoteForEdit } from "./edit-data";
import { ToolError, type ToolCtx } from "./tools";

/**
 * Hai tool để AI của sales tính giá qua MCP (docs/MCP.md "Tính giá báo giá"): `price_sheet` đọc bảng tính giá gọn theo chương trình,
 * `set_quote_services` thêm / bỏ dịch vụ theo mã. Số lượng, loại xe, giá vốn: cùng hàm với bảng tick ở màn soạn — AI chỉ chọn dịch vụ và ngày.
 */

/** Mã ngắn của dịch vụ: 8 ký tự đầu của id (đỡ token so với id đầy đủ); trùng thì báo dùng id đầy đủ */
export const refOf = (p: Pick<Product, "id">) => p.id.slice(0, 8);
function productOf(products: Product[], ref: string): Product {
  const k = ref.trim().toLowerCase();
  const hit = k.length >= 8 ? products.filter((p) => p.active && p.id.startsWith(k)) : [];
  if (hit.length === 1) return hit[0];
  throw new ToolError(hit.length ? `Mã "${ref}" trùng nhiều dịch vụ — dùng productId đầy đủ` : `Không có dịch vụ mã "${ref}" (hoặc đã ngưng) — lấy mã từ price_sheet / search_catalog`);
}

const isRoom = (p: Pick<Product, "category">) => p.category === "HOTEL" || p.category === "CRUISE";

/** Số khách + mốc tuổi của chính báo giá đó (cấu hình ở Thông số kinh doanh) */
function guestsOf(c: ToolCtx, quoteId: string, h: { adults: number; children: number; infants: number; childPct: number | null }) {
  const q = c.d.quotes.find((x) => x.id === quoteId.trim()), from = q?.childFrom ?? c.d.settings.childFrom ?? 4, to = q?.adultFrom ?? c.d.settings.adultFrom ?? 10;
  return { adults: h.adults, children: h.children, infants: h.infants, note: `adults từ ${to} tuổi; children ${from} đến dưới ${to} tuổi trả ${h.childPct ?? 100}% giá người lớn; infants dưới ${from} tuổi không tính tiền. Khác số khách thật thì gửi guests ở set_quote_services` };
}

async function draftOf(c: ToolCtx, quoteId: string) {
  if (!canViewCatalog(c.user)) throw new ToolError("Bạn không có quyền xem danh mục");
  const e = await quoteForEdit(c, quoteId);
  if (e.input.pricingMode === "MANUAL") throw new ToolError("Báo giá này nhập giá tay, không tính từ danh mục");
  const input = c.draft ? { ...e.input, ...c.draft } : e.input;
  const costInfo = costInfoFor(c.d, { startDate: input.startDate || undefined, usdRate: input.usdRate });
  const costOf = (l: Parameters<typeof costInfo>[0], n: number) => costInfo(l, n)?.cost;
  return { ...e, input, pax: Math.max(1, input.adults + input.children), costOf, costInfo };
}

const cityList = (cities: City[]) => cities.filter((x) => x.active !== false).map((x) => `${x.code} (${x.nameEn})`);
function cityOf(cities: City[], code: string): City {
  const x = cityByCode(cities, code);
  if (!x) throw new ToolError(`Không có thành phố mã "${code}". Các mã: ${cityList(cities).join(", ")}`);
  return x;
}

/** Câu có ích khi tính giá trong ghi chú hợp đồng: bỏ link, mã file, ghi chú lúc nhập */
export const contractTerms = (note: string | undefined): string[] =>
  (note ?? "").split(/\n|\. +(?=\p{Lu})/u).map((x) => x.trim().replace(/\.$/, "")).filter((x) => x && !/https?:|ghi chú khi đọc file|[\w-]{25,}/i.test(x));

/** Cảnh báo giá như màn soạn (quote-editor `priceNote`), để AI nói lại cho sales thay vì im lặng dùng giá chưa chắc */
async function priceNotes(c: ToolCtx, e: Awaited<ReturnType<typeof draftOf>>, lines: Line[], days: { dayNo: number; cityId?: string | null; destCityIds?: string[] }[]): Promise<string[]> {
  const start = e.input.startDate || undefined, out: string[] = [];
  if (!start) out.push("Chưa có ngày đến: giá đang lấy tạm theo hôm nay, gửi startDate để tính đúng");
  const products = new Map(c.d.products.map((p) => [p.id, p])), by = pricesByProduct(c.d.productPrices);
  const holidays = await transportHolidayInfo();
  const groups = new Map<string, Set<string>>();
  const add = (k: string, name: string) => groups.set(k, (groups.get(k) ?? new Set()).add(name));
  const weekend: { p: Product; nights: number[]; rooms: number }[] = [];
  // Đã có dòng tự nhập "phụ thu cuối tuần" ở đêm đó (hoặc cho cả tour) thì thôi nhắc, tránh cộng hai lần
  const paid = lines.filter((l) => !l.productId && /cuối tuần|weekend/i.test(l.name)), covered = (d: number) => paid.some((l) => !l.dayNo || (d >= l.dayNo && d < l.dayNo + (l.times ?? 1)));
  for (const l of lines) {
    const p = l.productId ? products.get(l.productId) : undefined, info = p && !l.costManual ? e.costInfo(l, e.pax) : undefined;
    if (!p) continue;
    const off = l.dayNo ? offPlaceDays(p, lineDays(l as Parameters<typeof lineDays>[0], days.length), days as Parameters<typeof offPlaceDays>[2]) : [];
    if (off.length) add(`Ngày ${off.join(", ")} chương trình không ở nơi của dịch vụ này`, l.name);
    if (!info) continue;
    if (info.cost !== l.unitCost) { add("Đang tính theo giá cũ, danh mục đã đổi giá (bỏ rồi thêm lại để cập nhật)", l.name); continue; }
    const from = start && l.dayNo ? dayDate(start, l.dayNo) : undefined;
    const holiday = from && !info.tariff && p.transportRouteId ? holidayOf(holidays.rates, p.region, from, addDays(from, (holidays.routeDays[p.transportRouteId] ?? 1) - 1)) : undefined;
    if (holiday) add(holiday.pct ? `Đi dịp ${holiday.name}, nhà xe +${holiday.pct}%, giá CHƯA cộng` : `Đi dịp ${holiday.name}, chưa rõ nhà xe cộng bao nhiêu %`, l.name);
    else if (info.noTet && ["HOTEL", "CRUISE", "TRANSPORT", "GUIDE", "JOIN_TOUR"].includes(l.category)) add("Rơi vào Tết mà chưa có giá Tết, giá thật thường cao hơn", l.name);
    if (info.oldYear) add(`Chưa có giá cho ngày đi, đang tạm dùng giá cũ (${info.oldYear})`, l.name);
    if (info.noVat) add("Giá chưa gồm VAT (công ty chỉ nhắc, không cộng VAT vào vốn: không thêm dòng VAT)", l.name);
    // Giá mọi ngày mà ghi chú nói cuối tuần phụ thu: tiền chỉ nằm trong chữ, app không cộng được
    if (from && isNightly(l)) {
      const nights = Array.from({ length: l.times ?? 1 }, (_, i) => i).filter((i) => {
        const at = addDays(from, i), row = isWeekend(at, p.unit) ? effectivePrice(by.get(p.id) ?? [], p.unit, at, e.pax) : undefined;
        return row?.dayType === "ALL";
      }).map((i) => l.dayNo! + i).filter((d) => !covered(d));
      if (nights.length) weekend.push({ p, nights, rooms: l.quantity });
    }
  }
  for (const [k, names] of groups) out.push(`${k}: ${[...names].join("; ")}`);
  if (weekend.length) {
    const terms = await contractsDuring([...new Set(weekend.flatMap((x) => x.p.supplierId ?? []))], start!, addDays(start!, days.length));
    // Chỉ nhắc khi ghi chú của dòng giá hoặc hợp đồng thật sự nói cuối tuần phụ thu
    const noted = (p: Product) => (by.get(p.id) ?? []).some((x) => WEEKEND_FEE(x.note ?? "")), inTerms = (p: Product) => terms.some((x) => x.supplierId === p.supplierId && contractTerms(x.note).some(WEEKEND_FEE));
    for (const { p, nights, rooms } of weekend.filter((x) => noted(x.p) || inTerms(x.p))) {
      const said = [...new Set(terms.filter((x) => x.supplierId === p.supplierId).flatMap((x) => contractTerms(x.note)))].filter((x) => /cuối tuần|T ?6/i.test(x));
      out.push(`CHƯA cộng phụ thu cuối tuần đêm ${nights.join(", ")}: ${serviceName(p)}. ${said.length ? `Hợp đồng: ${said.join("; ")}. Thêm bằng custom: name "Phụ thu cuối tuần …", category SURCHARGE, days [${nights.join(", ")}], quantity ${rooms} (số phòng), unitCost = mức của tháng đi` : "Hỏi khách sạn mức phụ thu"}`);
    }
  }
  // Điều chỉ nằm trong chữ hợp đồng mà làm sai giá: không có ăn sáng, mức phụ thu Tết
  const stays = lines.flatMap((l) => { const p = l.productId ? products.get(l.productId) : undefined; return l.category === "HOTEL" && p?.supplierId && l.dayNo ? [{ p, l }] : []; });
  if (stays.length && start) {
    const terms = await contractsDuring([...new Set(stays.flatMap((x) => x.p.supplierId ?? []))], start, addDays(start, days.length));
    const hotels = new Map(stays.map((x) => [x.p.supplierId, x]));
    for (const { p, l } of hotels.values()) {
      // Dòng tự nhập đã xử lý khoản này: đúng đêm ở khách sạn đó (hoặc ghi cho cả tour), không tính dòng của khách sạn khác
      const spans = stays.filter((x) => x.p.supplierId === p.supplierId).map((x) => [x.l.dayNo!, x.l.dayNo! + (x.l.times || 1)] as const);
      const handled = (re: RegExp, morning = 0) => lines.some((x) => !x.productId && re.test(x.name) && (!x.dayNo || spans.some(([from, to]) => x.dayNo! >= from && x.dayNo! < to + morning)));
      const said = [...new Set(terms.filter((x) => x.supplierId === p.supplierId).flatMap((x) => contractTerms(x.note)))], name = serviceName(p).split(" · ")[0];
      // Hợp đồng ghi rõ "Gồm ăn sáng" thì câu "không ăn sáng giảm 50k" chỉ là lựa chọn khác
      const dry = said.some((x) => /^(đã )?gồm ăn sáng/i.test(x)) ? undefined : said.find((x) => /(không|chưa)( có| gồm| bao gồm)* ăn sáng|(no|without|exclud\w*) breakfast|ăn sáng( buffet)?( thêm| \+| phụ thu)/i.test(x));
      if (dry && !handled(/ăn sáng|breakfast/i, 1)) out.push(`${name}: ${dry}. Bữa sáng chưa nằm trong giá phòng: chọn nơi khác hoặc bỏ chữ B`);
      const nights = stays.filter((x) => x.p.supplierId === p.supplierId).flatMap((x) => Array.from({ length: x.l.times || 1 }, (_, i) => addDays(start, x.l.dayNo! - 1 + i)));
      if (!e.costInfo(l, e.pax)?.noTet && !nights.some((x) => HOTEL_HOLIDAYS.has(x.slice(5)) || holidayOf(holidays.rates, p.region, x, x))) continue;
      const fee = said.filter((x) => /lunar|tết|\bTet\b|\blễ\b|noel|giáng sinh|christmas|holiday|new year/i.test(x) && /\d{2,3}[.,]?\d{3}|\d+ ?%/.test(x));
      // Đã thêm dòng phụ thu lễ / Tết thì thôi nhắc, tránh cộng hai lần
      if (fee.length && !handled(/(phụ thu|surcharge).*(lễ|tết|\btet\b|noel|giáng sinh|holiday|christmas|new year)|(lễ|tết|\btet\b|noel|giáng sinh|holiday|christmas|new year).*(phụ thu|surcharge)/i)) out.push(`${name} có đêm lễ, hợp đồng ghi: ${fee.join("; ")}. Khoản nào trùng đêm ở mà chưa nằm trong giá phòng thì thêm bằng custom`);
    }
  }
  // Lăng Bác đóng thứ Hai, thứ Sáu: xếp nhầm ngày là khách đứng ngoài cổng
  const shut = start ? (days as { dayNo: number; title?: string; descriptionEn?: string }[]).filter((x) => [1, 5].includes(new Date(`${addDays(start, x.dayNo - 1)}T00:00:00Z`).getUTCDay()) && (/mausoleum|ho chi minh complex|lăng bác/i.test(`${x.title ?? ""} ${x.descriptionEn ?? ""}`) || lines.some((l) => l.dayNo === x.dayNo && /lăng bác|mausoleum/i.test(l.name)))
    // Đã ghi chỉ ngắm bên ngoài và không mua vé thì thôi
    && !(/outside|exterior/i.test(x.descriptionEn ?? "") && !lines.some((l) => l.dayNo === x.dayNo && /lăng bác|mausoleum/i.test(l.name)))).map((x) => x.dayNo) : [];
  if (shut.length) out.push(`Ngày ${shut.join(", ")} là thứ Hai / thứ Sáu, Lăng Bác thường đóng cửa: đổi sang ngày khác, hoặc chỉ ngắm bên ngoài và bỏ vé`);
  const twice = doubleGuideDays(lines);
  if (twice) out.push(`Ngày ${twice.days.join(", ")} đang có 2 guide cả ngày: ${twice.names.join("; ")}`);
  return out;
}

/**
 * Cảnh báo để người đọc ở hộp duyệt AI tính giá: chỉ giữ loại màn soạn chưa tự báo (phụ thu cuối tuần nằm trong chữ hợp đồng),
 * bỏ phần hướng dẫn gọi công cụ. Các cảnh báo khác màn soạn hiện ngay khi thêm dòng.
 */
export const reviewNotes = (notes: string[]) => notes.filter((x) => x.startsWith("CHƯA cộng phụ thu cuối tuần")).map((x) => x.replace(/\. Thêm bằng custom:.*$/s, ""));

export interface PriceSheetArgs { quoteId: string; cityCodes?: string[]; rooms?: string }
const MAX_HOTELS = 3, MAX_ROOMS = 40;
export interface PriceSheet {
  url: string; pax: number; guests: ReturnType<typeof guestsOf>; missing?: string; days: number; startDate: string | null; cities?: (string | undefined)[]; note?: string; cityCodes?: string[];
  count?: number; columns?: string; sheet?: Record<string, string[]>; /** Tuyến xe, vé ít dùng ở các nơi này */ more?: string[]; rules?: string[]; rooms?: string[]; /** Ghi chú hợp đồng: phụ thu cuối tuần / lễ, giường phụ, trẻ em */ terms?: string[];
}

/** Chữ không giúp nhận ra khách sạn: chữ chung, hạng phòng, viết tắt hạng phòng */
const NOISE = new Set(["hotel", "hotels", "khach", "san", "room", "rooms", "phong", "or", "similar", "and", "by", "star", "stars", "sao", "cruise", "cruises", "tau", "du", "thuyen", "cabin",
  "deluxe", "dlx", "superior", "sup", "standard", "std", "suite", "double", "twin", "triple", "dbl", "twn", "window", "balcony"]);
/** Dòng trong nhóm khách sạn / tàu mà không phải phòng để chọn: phụ thu, giường tập thể; cabin / phòng đơn khi đoàn từ 2 khách */
const NOT_ROOM = /phụ thu|surcharge|supplement|giường phụ|extra bed|\bdorm\b/i;
const roomGroups = (all: Iterable<ProductGroup>, pax: number): ProductGroup[] => [...new Set(all)].filter((g) => isRoom(g)).map((g) => ({
  ...g, options: g.options.filter((o) => { const t = `${o.product.name} ${o.product.optionLabel ?? ""}`; return !NOT_ROOM.test(t) && !(pax > 1 && /\bsingle\b/i.test(t) && !/double|twin|dbl|twn/i.test(t)); }),
})).filter((g) => g.options.length);
/** Chữ chỉ loại phòng, không phải tên khách sạn */
const ROOM_KIND = new Set(["family", "triple", "quad", "quadruple", "connecting", "bedroom", "bedrooms", "apartment", "view", "sea", "ocean", "mountain", "valley", "river", "city", "balcony"]);
/** Câu tìm chỉ gồm loại phòng + nơi + chữ chung → các chữ loại phòng; có chữ khác (tên khách sạn) → rỗng */
function roomKinds(query: string, skip: string[]): string[] {
  const city = new Set(skip.flatMap(wordsOf)), ws = wordsOf(query).filter((w) => w.length > 1 && !/^\d/.test(w) && !city.has(w));
  return ws.every((w) => ROOM_KIND.has(w) || NOISE.has(w)) ? [...new Set(ws.filter((w) => ROOM_KIND.has(w)))] : [];
}
const wordsOf = (t: string) => cityNorm(t).split(" ").filter(Boolean);
const starOf = (query: string) => { const m = /(\d)\s*(?:\*|star|sao)/i.exec(query); return m ? Number(m[1]) : undefined; };

export interface RoomSearch { rooms: Product[]; /** Không khớp chữ đầu của tên → chỉ là tên gần giống */ near: boolean; /** Câu tìm không có tên khách sạn (chỉ nơi / sao / hạng phòng) */ noName: boolean; /** Chữ trong câu tìm không có ở tên lẫn hạng phòng của nơi khớp nhất */ unmatched: string[] }
/**
 * Tìm khách sạn / tàu theo tên trước (chữ đầu tên nặng nhất, từ càng hiếm càng nặng), rồi trả mọi hạng phòng của nơi đó, hạng khớp chữ xếp đầu:
 * "Babylon Grand Deluxe Window" vẫn ra Babylon Grand dù không có hạng Window; "Amanda Pearl" ra Amanda chứ không ra Dragon's Pearl.
 * `skip`: chữ của tên thành phố, đã dùng để lọc nơi; `places`: tên mọi nơi của chương trình.
 */
export function findRooms(groups: ProductGroup[], query: string, skip: string[] = [], places: string[] = skip): RoomSearch {
  const all = wordsOf(query), city = new Set(skip.flatMap(wordsOf)), place = new Set(places.flatMap(wordsOf));
  const ws = [...new Set(all.filter((w) => w.length > 1 && !/^\d+$|^\d+n\d+d$/.test(w) && w !== "the" && !NOISE.has(w) && !city.has(w)))];
  if (!ws.length) return { rooms: [], near: false, noName: true, unmatched: [] };
  // Nhóm gộp theo NCC nên 1 NCC có 2 khách sạn chỉ mang tên khách sạn đầu: tìm theo mọi tên trong nhóm
  const names = groups.map((g) => [...new Set([g.name, ...g.options.map((o) => o.product.name.split(" — ")[0])])].map(wordsOf)), sets = names.map((n) => new Set(n.flat()));
  const df = (w: string) => sets.filter((n) => n.has(w)).length;
  const weight = new Map(ws.map((w, i) => [w, (1 + 1 / Math.max(1, df(w))) / (1 + i)]));
  const start = (all[0] === "the" ? ["the", ...ws] : ws).slice(0, all[0] === "the" ? 2 : 1).join(" ");
  // "Hotel Emerald Waters", "Hanoi Emerald Waters": chữ chung, tên thành phố ở đầu tên không tính là tên riêng
  const isFirst = (n: string[]) => n.find((w) => w !== "the") === ws[0] || n.find((w) => w !== "the" && !NOISE.has(w) && !place.has(w)) === ws[0];
  const scored = groups.map((g, i) => ({ g, first: names[i].some(isFirst), score: ws.reduce((t, w) => t + (sets[i].has(w) ? weight.get(w)! : 0), 0) + (sets[i].has(ws[0]) && names[i].some((n) => n.join(" ").startsWith(start)) ? 1.5 : 0) }))
    .filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
  const top = scored.filter((x) => x.score >= scored[0].score * 0.6).slice(0, MAX_HOTELS);
  const fit = (p: Product) => { const t = new Set(wordsOf(`${p.name} ${p.optionLabel ?? ""}`)); return all.filter((w) => t.has(w === "dlx" ? "deluxe" : w === "sup" ? "superior" : w)).length; };
  const known = new Set(top[0] ? [top[0].g.name, ...top[0].g.options.flatMap((o) => [o.product.name, o.product.optionLabel ?? ""])].flatMap(wordsOf) : []);
  // 1 NCC có 2 khách sạn: chỉ lấy khách sạn khớp nhiều chữ nhất, không kéo theo khách sạn anh em
  const own = (g: ProductGroup) => { const said = (o: ProductGroup["options"][number]) => { const t = new Set(wordsOf(o.product.name.split(" — ")[0])); return ws.filter((w) => t.has(w)).length; }, max = Math.max(...g.options.map(said)); return g.options.filter((o) => said(o) === max); };
  return { rooms: top.flatMap(({ g }) => own(g).map((o) => o.product).filter((p) => p.active).sort((x, y) => fit(y) - fit(x))), near: top.length > 0 && !top[0].first, noName: false, unmatched: top.length ? ws.filter((w) => !known.has(w)) : [] };
}

/** Bảng tính giá gọn: dịch vụ đang hiện ở bảng tick, đúng nơi của chương trình, giá theo ngày đi. Khách sạn / tàu ngủ đêm chỉ trả khi có `rooms` */
export async function priceSheet(c: ToolCtx, cities: City[], a: PriceSheetArgs): Promise<PriceSheet> {
  const { input, pax, costInfo, url } = await draftOf(c, a.quoteId);
  const byId = new Map(cities.map((x) => [x.id, x]));
  const placed = [...input.days.flatMap((x) => [x.cityId, ...x.destCityIds]).filter((x): x is string => !!x), ...(a.cityCodes ?? []).map((x) => cityOf(cities, x).id)];
  const near = (ids: string[]) => ids.some((id) => at.has(id));
  const q = a.rooms?.trim(), hay = ` ${cityNorm(q ?? "")} `;
  const says = (x: City) => cityTerms(x).some((t) => hay.includes(` ${t} `) || (t.includes(" ") && hay.split(" ").includes(t.replace(/ /g, ""))));
  // Chưa điền nơi nghỉ mà câu tìm đã nói thành phố: tìm ở đó luôn
  if (q && !placed.length) placed.push(...cities.filter((x) => x.active !== false && says(x)).map((x) => x.id));
  const at = new Set(placed), regions = new Set(placed.map((id) => byId.get(id)?.region).filter(Boolean));
  const head = { url, pax, guests: guestsOf(c, a.quoteId, input), days: input.days.length, startDate: input.startDate || null };
  // Chưa có nơi nghỉ: bảng 3 miền dài gấp đôi mà giá cũng chưa đúng ngày → đưa mã thành phố để điền trước
  if (!at.size && (!q || findRooms(roomGroups(productGroupIndex(c.d.products).values(), pax), q).noName)) return { ...head, note: `${ROUTE_RULE}. ${LEAN_RULE}. Chương trình chưa có nơi nghỉ: điền cityCode từng ngày bằng set_quote_services (kèm title, meals) rồi gọi lại price_sheet; hoặc truyền cityCodes để xem trước, giá khi đó tạm theo ngày đến`, cityCodes: cityList(cities) };

  /** Giá theo ngày đầu chương trình ở nơi của dịch vụ */
  const priceText = (p: Product) => {
    const dayNo = input.days.find((x) => [x.cityId, ...x.destCityIds].some((id) => id && p.cityIds?.includes(id)))?.dayNo ?? null;
    const info = costInfo({ productId: p.id, dayNo, times: 1, km: p.km }, pax);
    return info ? `${info.cost}${isRoom(p) && info.oldYear ? ` giá cũ ${info.oldYear}` : ""}` : "CHƯA CÓ GIÁ";
  };
  /** Phòng / cabin: giá bình quân đúng các đêm ở đó (đêm cuối tuần, lễ khác giá) */
  const n = input.days.length;
  const roomText = (p: Product) => {
    const nights = input.days.filter((x) => x.cityId && p.cityIds?.includes(x.cityId)).map((x) => x.dayNo);
    if (!isNightly(p) || !nights.length) return `${priceText(p)}${nights.length ? "" : " (tạm theo ngày đến: chương trình chưa có đêm ở đây)"}`;
    return linesForDays(p, nights, n).map((l) => {
      const info = costInfo({ productId: p.id, dayNo: l.dayNo, times: l.times ?? 1, km: null }, pax);
      return `${info?.cost ?? "CHƯA CÓ GIÁ"}${info?.oldYear ? ` giá cũ ${info.oldYear}` : ""} (đêm ${l.times! > 1 ? `${l.dayNo}–${l.dayNo! + l.times! - 1}` : l.dayNo})`;
    }).join(" · ");
  };
  /** Dịch vụ đã nằm trong báo giá (kể cả khác loại xe) */
  const groupsById = productGroupIndex(c.d.products);
  const have = (p: Product) => {
    const ids = new Set(isRoom(p) ? [p.id] : groupsById.get(p.id)?.options.map((o) => o.product.id) ?? [p.id]);
    const ls = input.lines.filter((l) => l.productId && ids.has(l.productId));
    if (!ls.length) return "";
    const ds = [...new Set(ls.flatMap((l) => (l.dayNo ? lineDays(l as Parameters<typeof lineDays>[0], n) : [])))].sort((x, y) => x - y);
    return ` | ĐÃ CÓ (${ds.length ? `ngày ${ds.join(", ")}` : "cả tour"})`;
  };
  const line = (p: Product, name: string) => `${refOf(p)} | ${name} | ${isRoom(p) ? roomText(p) : priceText(p)} / ${p.perPax && p.perPax > 1 ? `${p.category === "CRUISE" ? "cabin" : "chiếc"} ${p.perPax} khách` : UNIT_LABEL[p.unit] ?? p.unit}${p.km ? ` | ${p.km} km` : ""}${have(p)}`;

  if (q) {
    // Chữ chỉ nơi ("Cosmos Danang") lọc theo nơi đó, không để lẫn khách sạn trùng tên ở thành phố khác
    const said = [...at].map((id) => byId.get(id)!).filter((x) => x && says(x));
    const inCity = (p: Product) => (said.length ? said.some((x) => p.cityIds?.includes(x.id)) : !at.size || near(p.cityIds ?? []));
    const groups = roomGroups(groupsById.values(), pax).map((g) => ({ ...g, options: g.options.filter((o) => inCity(o.product)) })).filter((g) => g.options.length);
    const starById = new Map(c.d.suppliers.map((x) => [x.id, x.star]));
    const star = (p: Product) => (p.supplierId ? starById.get(p.supplierId) : undefined);
    const where = (p: Product) => ` | ${(p.cityIds ?? []).map((id) => byId.get(id)?.code).filter(Boolean).join(", ")}${star(p) ? ` ${star(p)}*` : " chưa rõ sao"}`;
    const row = (p: Product) => line(p, serviceName(p)) + where(p);
    const place = said.map((x) => x.nameEn).join(", ") || "các nơi của chương trình";
    const termsOf = (x: City) => [...cityTerms(x), ...cityTerms(x).map((t) => t.replace(/ /g, ""))];
    const found = findRooms(groups, q, said.flatMap(termsOf), [...at].flatMap((id) => { const x = byId.get(id); return x ? termsOf(x) : []; }));
    // "family da nang", "sapa mountain view": chỉ nói loại phòng → lọc theo loại phòng ở mọi khách sạn, không phải tên khách sạn
    const kinds = found.near || !found.rooms.length || found.noName ? roomKinds(q, said.flatMap(termsOf)) : [];
    if (found.noName || kinds.length) {
      // Chỉ nói nơi / số sao: mỗi khách sạn 1 dòng, hạng rẻ nhất, để đưa người dùng chọn
      // Hỏi tàu ngủ đêm: danh mục không ghi sao của tàu nên không lọc sao; "2N1Đ" lọc theo số ngày trong tên
      const boat = / (cruises?|tau|du thuyen) /.test(hay), want = boat ? undefined : starOf(q), nights = /(\d+) ?n ?\d+ ?d/.exec(hay)?.[1];
      const kind = `${boat ? "tàu ngủ đêm" : "khách sạn"}${kinds.length ? ` có phòng ${kinds.join(" ")}` : ""}`;
      const ofKind = (p: Product) => { const t = wordsOf(`${p.name.split(" — ").slice(1).join(" ")} ${p.optionLabel ?? ""}`); return kinds.every((k) => t.includes(k)); };
      const costAt = (p: Product) => { const d = input.days.find((x) => x.cityId && p.cityIds?.includes(x.cityId))?.dayNo ?? null; return costInfo({ productId: p.id, dayNo: d, times: 1, km: null }, pax); };
      const list = groups.filter((g) => g.category === (boat ? "CRUISE" : "HOTEL") && (!want || Math.floor(Number(star(g.options[0].product))) === want)).flatMap((g) => {
        const best = g.options.filter((o) => ofKind(o.product)).filter((o) => !boat || !nights || packageDays(o.product.name) === Number(nights)).map((o) => { const i = costAt(o.product); return { p: o.product, cost: i?.cost, old: !!i?.oldYear }; }).filter((x) => x.cost).sort((x, y) => Number(x.old) - Number(y.old) || x.cost! - y.cost!)[0];
        return best ? [best] : [];
      }).sort((x, y) => Number(x.old) - Number(y.old) || x.cost! - y.cost!);
      const unrated = want ? groups.filter((g) => g.category === "HOTEL" && !star(g.options[0].product)).length : 0;
      return {
        ...head, rooms: list.slice(0, MAX_ROOMS).map((x) => row(x.p)),
        note: list.length ? `${list.length} ${kind}${want ? ` ${want} sao` : ""} ở ${place}, mỗi nơi hạng rẻ nhất, giá thấp trước (giá cũ xếp cuối).${unrated ? ` Còn ${unrated} khách sạn ở đây chưa ghi sao nên không có trong danh sách: bỏ số sao để xem.` : ""} ${HOTEL_RULE}` : `Danh mục chưa ghi ${kind}${want ? ` ${want} sao` : ""} nào ở ${place}${want ? ". Bỏ số sao để xem mọi khách sạn (nhiều nơi chưa ghi sao)" : ""}`,
      };
    }
    // Giường phụ, phụ thu cuối tuần / lễ, bữa bắt buộc… chỉ ghi trong hợp đồng: đưa kèm để không báo "không có"
    const owners = [...new Set(found.rooms.flatMap((p) => p.supplierId ?? []))].slice(0, MAX_HOTELS), from = input.startDate || c.today;
    const nameOf = new Map(c.d.suppliers.map((x) => [x.id, x.name]));
    const terms = (await contractsDuring(owners, from, addDays(from, n))).flatMap((x) => { const t = [...contractTerms(x.note), ...(x.childPolicy ? [`Trẻ em: ${x.childPolicy}`] : [])].join(". "); return t ? [`${nameOf.get(x.supplierId) ?? ""}: ${t.slice(0, 1200)}`] : []; });
    return {
      ...head, rooms: found.rooms.slice(0, MAX_ROOMS).map(row), ...(terms.length ? { terms: [...new Set(terms)] } : {}),
      note: !found.rooms.length ? `KHÔNG có khách sạn / tàu "${q}" ở ${place}. Báo người dùng, hoặc thêm bằng custom để sales nhập giá`
        : found.near ? `KHÔNG có đúng "${q}" ở ${place}, dưới đây chỉ là tên gần giống. Hỏi người dùng trước khi dùng`
        : `${found.unmatched.length ? `Tên không có chữ “${found.unmatched.join(", ")}”: kiểm lại có đúng nơi khách cần không. ` : ""}Mọi hạng phòng của khách sạn khớp tên nhất; không có đúng hạng khách cần thì hỏi người dùng`,
    };
  }

  const rows: { g: ProductGroup; sort: number }[] = [], rare: ProductGroup[] = [];
  // Tuyến ít dùng đi tới nơi ngoài chương trình: chỉ ghi mã nơi, cần thì hỏi thêm bằng cityCodes (bảng vốn đã dài)
  const away = new Set<string>();
  for (const g of new Set(groupsById.values())) {
    if (isRoom(g)) continue;
    const sort = quoteSortOf(g.options);
    const ids = [...new Set(g.options.flatMap((o) => o.product.cityIds ?? []))];
    if (ids.length ? !near(ids) : g.region && !regions.has(g.region)) continue;
    const far = sort === undefined ? ids.filter((id) => !at.has(id)) : [];
    if (far.length) { for (const id of far) { const x = byId.get(id)?.code; if (x) away.add(x); } continue; }
    if (sort === undefined) rare.push(g);
    else rows.push({ g, sort });
  }
  rows.sort((x, y) => x.sort - y.sort);
  const sheet: Record<string, string[]> = {};
  // Lưu ý ở danh mục (điều kiện đặt xe, cỡ xe được chạy…): nhiều dòng chung 1 câu → gom lại, ghi mã các dòng
  const rules = new Map<string, string[]>();
  const rowOf = (g: ProductGroup) => {
    const p = defaultOption(g, pax, c.d.settings.vehicleRules).product;
    const label = g.options.length > 1 ? `${g.name} · ${g.options.find((o) => o.product.id === p.id)?.label ?? ""}` : serviceName(p);
    const rule = p.ruleNote?.trim();
    if (rule && !/^km chuẩn/i.test(rule)) rules.set(rule, [...(rules.get(rule) ?? []), refOf(p)]);
    return line(p, label);
  };
  for (const { g } of rows) (sheet[PRODUCT_CATEGORY_LABEL[g.category] ?? g.category] ??= []).push(rowOf(g));
  // Tuyến, vé ít dùng: bảng tick chỉ hiện khi gõ tìm. Không đưa ra thì AI báo "danh mục không có" rồi ghi dòng tự nhập
  const more = rare.sort((x, y) => x.name.localeCompare(y.name, "vi")).map(rowOf);

  // Hai dòng AI hay thắc mắc: vì sao có sẵn, vì sao số ngày ít hơn số ngày tour
  const seen = new Set([...rows.map((x) => x.g), ...rare].flatMap((g) => g.options.flatMap((o) => o.product.cityIds ?? [])));
  const bare = [...at].filter((id) => !seen.has(id)).map((id) => byId.get(id)?.nameEn);
  const auto = [
    ...(isPrivateSize(pax) ? [PRIVATE_RULE] : []),
    ...(away.size ? [`Bảng chưa liệt kê tuyến xe, vé ít dùng đi tới: ${[...away].sort().join(", ")}. Chương trình có ghé thì gọi lại với cityCodes`] : []),
    LEAN_RULE,
    "Tour ghép: giá đã gồm xe, guide, vé, bữa của tour đó — không cộng thêm, trừ khi tên hoặc lưu ý ghi chưa gồm / phụ thu",
    `Nước: tính theo số ngày có guide cả ngày (chưa có guide: số ngày tour), như bảng tính giá của công ty; số ngày tự đổi khi thêm guide`,
    ...c.d.products.filter((p) => p.active && p.quoteDefault).map((p) => `${lineName(p)}: dòng mặc định của mọi báo giá, giữ nguyên trừ khi người dùng yêu cầu bỏ`),
  ];
  return {
    ...head, ...(bare.length ? { missing: `Danh mục CHƯA có xe / tour / vé nào ở ${bare.join(", ")}: ghi bằng custom để sales nhập giá` } : {}), cities: [...at].map((id) => byId.get(id)?.code).filter(Boolean), count: rows.length, columns: "mã | dịch vụ | giá vốn VND / đơn vị",
    sheet, ...(more.length ? { more } : {}), rules: [...rules].map(([t, refs]) => `${refs.join(", ")}: ${t}`).concat(auto),
  };
}

export interface SetServicesArgs {
  quoteId: string;
  days?: { dayNo: number; title?: string; meals?: string; cityCode?: string; visitCodes?: string[]; content?: string; /** Chép ngày của tour mẫu (mã ở find_tour_days); ô gửi kèm thì đè lên */ fromTour?: string }[];
  title?: string;
  intro?: string;
  validUntil?: string;
  add?: { ref: string; days?: number[]; seats?: number; quantity?: number }[];
  remove?: { ref: string; days?: number[] }[];
  /** Dịch vụ không có trong danh mục: ghi thành dòng tự nhập, chưa biết giá thì để 0 cho sales điền */
  custom?: { name: string; category: ProductCategory; days?: number[]; unitCost?: number; quantity?: number; remove?: boolean }[];
  guests?: { adults: number; children?: number; infants?: number };
  /** Ngày đến: giá mọi dòng tính lại theo ngày mới */
  startDate?: string;
  /** Số ngày của chương trình: thêm ngày trống ở cuối, hoặc bớt ngày cuối kèm dịch vụ của ngày đó */
  numDays?: number;
  /** Mã chuyến xe local không cần (vd. SAPA:fansipan) */
  skipCars?: string[];
}

type Line = Omit<QuoteLine, "id" | "quoteId">;
/** Hợp đồng tàu: "Gồm xe limousine 2 chiều" → đã có xe; "đã gồm vé tham quan, chưa xe (limousine 12 USD)" → chưa */
export const rideIncluded = (t: string): boolean => /(?<!(?:chưa|không) (?:bao )?)gồm(?:(?!chưa|không)[^.;]){0,60}?(\bxe\b|limousine|đưa đón)|include(?:(?!not |exclud)[^.;]){0,60}?(transfer|shuttle|limousine|bus)/i.test(t) && !/(không|chưa)( bao)?( gồm)?[^.;,]{0,20}?(\bxe\b|limousine)(?! trừ)/i.test(t.replace(/không dùng[^,;.)]*/gi, ""));
/** "Phụ thu cuối tuần T6–T7: +100.000/phòng/đêm" */
const WEEKEND_FEE = (t: string) => /phụ thu|surcharge|\+ ?\d/i.test(t) && /T ?[67]\b|thứ [67]|cuối tuần|weekend/i.test(t);
/** Đêm lễ khách sạn hay phụ thu hoặc bắt ăn tiệc (Tết xét riêng bằng mùa giá) */
const HOTEL_HOLIDAYS = new Set(["12-24", "12-25", "12-31", "01-01", "04-30", "05-01", "09-02"]);
/** Ngày cuối rời khách sạn trước giờ ăn sáng: "04:30", "5:30 AM" */
const LEAVES_EARLY = /\b0?[2-6][:.][0-5]\d\b(?!\s*pm)|early[- ]morning (flight|transfer|pick)/i;

/** Tính báo giá mới từ báo giá đang có + phần AI gửi; không ghi. Phần khác (điều khoản, ảnh, lời mở đầu…) giữ nguyên */
export async function planServices(c: ToolCtx, cities: City[], a: SetServicesArgs, tourDay?: (ref: string) => TourDay) {
  const e = await draftOf(c, a.quoteId);
  const notes: string[] = [];
  if (a.numDays && a.numDays !== e.input.days.length && e.editable) {
    const m = a.numDays, gone = e.input.lines.filter((l) => l.dayNo && l.dayNo > m);
    e.input = {
      ...e.input,
      days: Array.from({ length: m }, (_, i) => e.input.days.find((x) => x.dayNo === i + 1) ?? { dayNo: i + 1, title: "", meals: "", overnight: "", cityId: null, destCityIds: [], descriptionEn: "", imageUrl: "" }),
      lines: e.input.lines.filter((l) => !gone.includes(l)).map((l) => (l.dayNo && isNightly(l) && l.dayNo + l.times > m ? { ...l, times: Math.max(1, m - l.dayNo) } : l)),
    };
    if (gone.length) notes.push(`Bớt còn ${m} ngày, đã bỏ: ${[...new Set(gone.map((l) => l.name))].join("; ")}`);
  }
  if (a.startDate && a.startDate !== e.input.startDate && e.editable) {
    e.input.startDate = a.startDate;
    e.costInfo = costInfoFor(c.d, { startDate: a.startDate, usdRate: e.input.usdRate });
    e.costOf = (l, k) => e.costInfo(l, k)?.cost;
    e.input.lines = e.input.lines.map((l) => { const now = l.productId && !l.costManual ? e.costOf(l, e.pax) : undefined; return now === undefined ? l : { ...l, unitCost: now }; });
  }
  // Đổi số khách trước: số lượng, loại xe, giá các dòng đang có tính lại như màn soạn
  if (a.guests) {
    const to = { adults: a.guests.adults, children: a.guests.children ?? 0, infants: a.guests.infants ?? 0 };
    if (to.adults <= e.input.foc) throw new ToolError("Số người lớn phải nhiều hơn khách miễn phí");
    const from = { ...e.input, childPct: e.input.childPct ?? undefined }, gs = productGroupIndex(c.d.products);
    const r = retripLines(e.input.lines as unknown as QuoteLine[], e.input.days.length, from, { ...from, ...to }, { costOf: e.costOf, groupOf: (id) => gs.get(id), vehicleRules: c.d.settings.vehicleRules });
    Object.assign(e.input, to, { lines: r.lines, singleGuests: Math.min(e.input.singleGuests, to.adults + to.children) });
    e.pax = Math.max(1, to.adults + to.children);
  }
  const { input, pax, costOf } = e;
  if (!e.editable) throw new ToolError("Bản này đã gửi khách / đã chốt nên đã khoá — tạo bản mới (create_quote) để sửa");
  const n = input.days.length, rules = c.d.settings.vehicleRules, groups = productGroupIndex(c.d.products);
  const okDays = (ds: number[] | undefined, what: string) => {
    const bad = (ds ?? []).find((x) => x < 1 || x > n);
    if (bad !== undefined) throw new ToolError(`${what}: chương trình có ${n} ngày, không có ngày ${bad}`);
    return ds ?? [];
  };

  const patch = new Map((a.days ?? []).map((x) => [x.dayNo, x]));
  okDays([...patch.keys()], "days");
  let days = input.days.map((x) => {
    const v = patch.get(x.dayNo);
    if (!v) return x;
    const city = v.cityCode === undefined ? undefined : v.cityCode.trim() ? cityOf(cities, v.cityCode) : null;
    const t = v.fromTour && tourDay ? tourDay(v.fromTour) : undefined, night = t && x.dayNo < n ? t.cityId ?? null : null;
    return {
      ...x,
      ...(t ? { title: t.title ?? "", meals: t.meals ?? "", descriptionEn: t.descriptionEn ?? "", imageUrl: t.imageUrl ?? "", destCityIds: t.destCityIds ?? [], cityId: night, overnight: night ? cities.find((y) => y.id === night)?.nameEn ?? t.overnight ?? "" : "" } : {}),
      ...(v.title !== undefined ? { title: v.title } : {}), ...(v.meals !== undefined ? { meals: normMeals(v.meals) } : {}), ...(v.content !== undefined ? { descriptionEn: v.content } : {}),
      ...(city === undefined ? {} : { cityId: city?.id ?? null, overnight: city?.nameEn ?? "" }),
      ...(v.visitCodes ? { destCityIds: v.visitCodes.map((k) => cityOf(cities, k).id) } : {}),
    };
  });

  const same = (id: string | null | undefined) => (id ? groups.get(id)?.options.map((o) => o.product.id) ?? [id] : []);
  const old = input.lines as Line[];
  let kept = old;
  for (const r of a.remove ?? []) {
    const ids = new Set(same(productOf(c.d.products, r.ref).id)), ds = okDays(r.days, r.ref);
    const next = kept.filter((l) => !(l.productId && ids.has(l.productId) && (!ds.length || lineDays(l, n).some((d) => l.dayNo && ds.includes(d)))));
    if (next.length === kept.length) notes.push(`Không có dòng nào để bỏ: ${r.ref}`);
    kept = next;
  }

  const added: { line: Line; quantity?: number }[] = [];
  for (const x of a.add ?? []) {
    const asked = productOf(c.d.products, x.ref);
    const g = groups.get(asked.id);
    // Xe theo tuyến: loại xe theo số khách, trừ khi yêu cầu rõ số chỗ
    const seats = x.seats ? g?.options.find((o) => (o.product.vehicleSeats ?? parseInt(o.label, 10)) === x.seats)?.product : undefined;
    if (x.seats && !seats) throw new ToolError(`"${lineName(asked)}" không có xe ${x.seats} chỗ`);
    const p = seats ?? (g && !isRoom(asked) && g.options.length > 1 ? defaultOption(g, pax, rules).product : asked);
    const name = lineName(p), asks = [...new Set(okDays(x.days, name))].sort((m, k) => m - k);
    const all = isNightly(p) ? asks.filter((d) => d < n) : asks;
    if (all.length < asks.length) notes.push(`"${name}": ngày ${n} là ngày cuối, không tính đêm`);
    if (asks.length && !all.length) continue;
    if (!all.length && wholeKind(p.category) === "dated") throw new ToolError(`"${name}" cần ghi days (ngày dùng dịch vụ${isNightly(p) ? ", tính theo đêm" : ""})`);
    // Yêu cầu rõ số chỗ khác loại xe đang có: đổi xe, không báo "đã có"
    if (seats) kept = kept.filter((l) => !(l.productId && l.productId !== p.id && same(p.id).includes(l.productId) && l.dayNo && all.includes(l.dayNo)));
    // Đã có (kể cả khác loại xe / hạng phòng): không thêm trùng
    const now = [...kept, ...added.map((z) => z.line)];
    const has = (d: number | null) => (isRoom(p) ? [p.id] : same(p.id)).some((id) => hasOnDay(now, id, d, n));
    const free = all.filter((d) => !has(d));
    // Có sẵn mà ghi quantity: đổi số lượng dòng đó (số bữa / ngày gộp luôn vào quantity)
    if (x.quantity !== undefined) {
      const ids = new Set(isRoom(p) ? [p.id] : same(p.id));
      kept = kept.map((l) => (l.productId && ids.has(l.productId) && (all.length ? !!l.dayNo && lineDays(l, n).every((d) => all.includes(d)) : !l.dayNo) ? { ...l, quantity: x.quantity!, ...(l.category === "MEAL" ? { times: 1 } : {}) } : l));
      if (all.length ? !free.length : has(null)) continue;
    }
    if (all.length ? !free.length : has(null)) { notes.push(`Đã có sẵn, không thêm lại: ${name}`); continue; }
    for (const y of linesForDays({ ...p, name }, free, n)) {
      added.push({ quantity: x.quantity ?? (seats && p.unit === "VEHICLE_TRIP" ? Math.ceil(pax / Math.max(1, x.seats! - 1)) : undefined), line: { dayNo: y.dayNo, sort: 0, productId: p.id, category: p.category, name, unit: p.unit, unitCost: 0, quantity: 1, times: y.times ?? 1, perPax: p.perPax ?? undefined, km: p.km ?? undefined } as Line });
    }
  }

  // Dòng tự nhập: cùng tên = sửa dòng đang có (giá, số lượng, ngày), remove = bỏ
  const own = (a.custom ?? []).flatMap((x) => {
    const name = x.name.trim(), old1 = kept.filter((l) => !l.productId && l.name === name);
    kept = kept.filter((l) => !old1.includes(l));
    if (x.remove) { if (!old1.length) notes.push(`Không có dòng tự nhập “${name}” để bỏ`); return []; }
    const ds = okDays(x.days, name), unit = manualUnit(x.category);
    const at = x.days || !old1.length ? linesForDays({ category: x.category, unit, name }, ds, n) : old1;
    return at.map((y) => ({ dayNo: y.dayNo, sort: 0, category: x.category, name, unit, unitCost: x.unitCost ?? old1[0]?.unitCost ?? 0, quantity: x.quantity ?? (old1.length ? old1[0].quantity : -1), times: y.times ?? 1 }) as Line);
  });

  // Thêm guide / xe → số ngày nước, tips… của dòng đang có tính lại như màn soạn; số sửa tay giữ nguyên
  const people = { ...input, childPct: input.childPct ?? undefined };
  const before = autoCtx(people, n, old, rules), after = autoCtx(people, n, [...kept, ...added.map((x) => x.line), ...own], rules);
  // Ngày ghi trưa + tối = 2 bữa như màn soạn; trừ bữa đã có dòng khác hoặc nằm trong tour ghép / tàu / vé kèm ăn (dinner cruise) của ngày đó
  const mealsLeft = (l: Line) => {
    const others = [...kept, ...added.map((x) => x.line)].filter((o) => o !== l && o.dayNo && (["MEAL", "JOIN_TOUR", "CRUISE"].includes(o.category) || (o.category === "TICKET" && mealTicket(o.name))) && lineDays(o, n).includes(l.dayNo!));
    return /sáng|breakfast/i.test(l.name) ? 1 : Math.max(1, mainMeals(days.find((x) => x.dayNo === l.dayNo) as Parameters<typeof mainMeals>[0]) - others.length);
  };
  const fresh = added.map(({ line: l, quantity }) => {
    const q = autoQty(l, after), times = l.category === "MEAL" && l.dayNo ? (quantity === undefined ? mealsLeft(l) : 1) : l.dayNo ? l.times : q.times ?? 1;
    const cost = costOf({ ...l, times }, pax);
    return { ...l, quantity: quantity ?? q.quantity, times, unitCost: cost ?? 0 };
  });
  const lines = [...syncAuto(kept, before, after), ...fresh, ...own.map((l) => (l.quantity < 0 ? { ...l, quantity: l.category === "TICKET" || l.category === "MEAL" ? after.pax : autoQty(l, after).quantity } : l))].map((l, i) => ({ ...l, sort: i }));
  // Bữa ghi rõ trong lần gọi này (kể cả để trống: đi sớm không kịp ăn sáng) thì giữ nguyên
  const mornings = freshMornings(old, lines, n).filter((x) => patch.get(x)?.meals === undefined && !(x === n && LEAVES_EARLY.test(days.find((y) => y.dayNo === n)?.descriptionEn ?? "")));
  if (mornings.length) days = withBreakfast(days, lines, mornings);
  // Ngày chép từ tour mẫu ghi "L/D" (hôm trước tour mẫu ngủ nơi khác) mà đêm trước ở khách sạn: vẫn có bữa sáng
  days = days.map((x) => (x.meals && !/b/i.test(x.meals) && (mornings.includes(x.dayNo) || (patch.get(x.dayNo)?.fromTour && patch.get(x.dayNo)?.meals === undefined))
    && lines.some((l) => l.category === "HOTEL" && l.dayNo && lineDays(l, n).includes(x.dayNo - 1)) ? { ...x, meals: normMeals(`B/${x.meals}`) } : x));

  // Phụ thu phòng đơn đang đúng số tự tính (hoặc trống) thì tính lại theo khách sạn mới
  // Phòng ở hơn 2 người (căn hộ gia đình): nửa giá phòng không phải phụ thu của khách ở một mình
  const beds = bedGuests(people), crowded = (ls: Line[]) => ls.some((l) => l.category === "HOTEL" && l.unit === "ROOM_NIGHT" && l.productId && l.quantity * 2 < beds);
  const sup = (ls: Line[]) => (pax > 1 && !crowded(ls) && singleSupplementSell(singleSupplementCost(ls as QuoteLine[]), input.marginLand)) || null;
  const singleSupplement = (input.singleSupplement ?? 0) === (sup(old) ?? 0) ? sup(lines) : input.singleSupplement;

  // Không gửi blocks: save_quote giữ nguyên điều khoản, lưu ý đang có
  const { blocks: _blocks, ...rest } = input;
  const next = { ...rest, ...(a.title !== undefined ? { title: a.title } : {}), ...(a.intro !== undefined ? { introEn: a.intro } : {}), ...(a.validUntil ? { validUntil: a.validUntil } : {}), days, singleSupplement, lines: lines.map((l) => ({ ...l, productId: l.productId ?? null, dayNo: l.dayNo ?? null, perPax: l.perPax ?? null, km: l.km ?? null, note: l.note ?? "", costManual: !!l.costManual })) };
  const q = c.d.quotes.find((x) => x.id === e.quoteId)!;
  const t = quoteTotals({ ...q, ...next, childPct: next.childPct ?? undefined, singleSupplement: singleSupplement ?? undefined, startDate: undefined, currency: next.currency } as Parameters<typeof quoteTotals>[0], lines);
  const gaps = coverageGaps(coverage(days as Parameters<typeof coverage>[0], lines as Parameters<typeof coverage>[1], q.coverageSkips ?? []), days.map((x) => ({ dayNo: x.dayNo, cityId: x.cityId ?? undefined })));
  // Xe local trong khu vực hạn chế xe (Sapa): từng chuyến phải có xe hoặc đánh dấu không cần
  const codeOf = new Map(cities.map((x) => [x.id, x.code]));
  const zoneDays = days.map((x) => ({ dayNo: x.dayNo, cityCode: x.cityId ? codeOf.get(x.cityId) : undefined, title: x.title, text: x.descriptionEn, meals: x.meals }));
  const tripsOf = (skips: CoverageSkip[]) => localTrips(lines, { startDate: input.startDate || undefined, days: zoneDays, skips });
  const oldSkips = q.coverageSkips ?? [], asked = tripsOf(oldSkips);
  const newSkips = (a.skipCars ?? []).flatMap((id) => {
    const t = asked.find((x) => x.id === id);
    if (!t) throw new ToolError(`Không có chuyến xe "${id}" cần bỏ qua — mã lấy từ notes`);
    return oldSkips.some((x) => x.s === id) ? [] : [{ s: id, d: t.days[0], by: c.user.name }];
  });
  const skips = [...oldSkips, ...newSkips];
  for (const t of tripsOf(skips)) {
    if (t.status !== "open") continue;
    const g = localTripGroup(t, groups.values()), p = g && defaultOption(g, pax, rules).product;
    notes.push(`Cần xe trong ${t.area}: ${t.label} ngày ${t.days.join(", ")} (${t.reason}). ${p ? `Thêm { ref: "${refOf(p)}", days: [${t.days.join(", ")}] }` : "Danh mục chưa có xe này"}, hoặc skipCars: ["${t.id}"] khi người dùng xác nhận không cần`);
  }
  // Xét mọi dòng, không chỉ dòng vừa thêm: giá 0 làm tổng thấp hơn thật
  // Hai hạng phòng cùng đêm mà không ghi quantity: mỗi dòng tự tính đủ cả đoàn → gấp đôi tiền phòng
  const over = Array.from({ length: n - 1 }, (_, i) => i + 1).filter((d) => lines.filter((l) => l.category === "HOTEL" && l.unit === "ROOM_NIGHT" && l.dayNo && lineDays(l, n).includes(d)).reduce((t, l) => t + l.quantity * 2, 0) > pax + 1 && lines.filter((l) => l.category === "HOTEL" && l.unit === "ROOM_NIGHT" && l.dayNo && lineDays(l, n).includes(d)).length > 1);
  if (over.length) notes.unshift(`THỪA PHÒNG đêm ${over.join(", ")}: đang có nhiều hạng phòng, mỗi hạng tính đủ cả đoàn ${pax} khách. Ghi quantity (số phòng) cho từng hạng, hoặc bỏ bớt`);
  const free0 = [...new Set(lines.filter((l) => !(l.unitCost > 0)).map((l) => l.name))];
  if (free0.length) notes.push(`CHƯA CÓ GIÁ, tổng đang thấp hơn thật: ${free0.join("; ")} — báo người dùng nhập giá vốn`);
  if (lines.some((l) => l.unit === "ROOM_NIGHT" && l.quantity % 1)) notes.push(`${pax} khách tính nửa phòng cho người lẻ (giá ghép đôi, như bảng tính giá); khách ở một mình trả phụ thu phòng đơn${input.children && (input.childPct ?? 100) < 100 ? `. Trẻ em đang coi là ngủ chung, chưa thêm phòng / giường: có người lớn ngủ riêng với bé thì đặt quantity = số phòng thật` : ""}`);
  const idle = days.filter((x) => x.dayNo > 1 && x.dayNo < n && x.title && !/\bfree\b|tự do|leisure/i.test(x.title) && !lines.some((l) => l.dayNo && !isNightly(l) && (lineDays(l, n).includes(x.dayNo) || (["JOIN_TOUR", "TRANSPORT", "CRUISE"].includes(l.category) && x.dayNo > l.dayNo && x.dayNo < l.dayNo + packageDays(l.name))))).map((x) => x.dayNo);
  if (idle.length) notes.push(`Ngày ${idle.join(", ")} chưa có xe / tour / vé nào — thiếu dịch vụ thì thêm, danh mục không có thì dùng custom`);
  const fly = days.filter((x) => x.dayNo > 1 && x.dayNo < n && /\b(fly|flight)\b|bay (đi|vào|ra) /i.test(x.title ?? "")).map((x) => x.dayNo);
  if (fly.length && !lines.some((l) => l.category === "FLIGHT")) notes.push(`Ngày ${fly.join(", ")} có chặng bay nội địa mà giá chưa có vé máy bay — hỏi người dùng: thêm bằng custom (category FLIGHT), hay ghi rõ chưa gồm vé`);
  // Tàu ngủ đêm bán riêng không kèm xe: thiếu là khách không có xe ra bến
  const noRideLines = [...new Set(lines.filter((l) => l.category === "CRUISE" && l.dayNo && !lines.some((x) => x.dayNo && ["TRANSPORT", "JOIN_TOUR"].includes(x.category) && x.dayNo <= l.dayNo! && x.dayNo + packageDays(x.name) > l.dayNo! && !/sân bay|airport/i.test(x.name))).map((l) => l))];
  const shipOf = (l: Line) => c.d.products.find((p) => p.id === l.productId)?.supplierId;
  const shipTerms = noRideLines.length && input.startDate ? await contractsDuring([...new Set(noRideLines.flatMap((l) => shipOf(l) ?? []))], input.startDate, addDays(input.startDate, n)) : [];
  // Hợp đồng ghi giá đã gồm xe 2 chiều thì không nhắc, tránh tính tiền xe hai lần
  const rideIn = (l: Line) => shipTerms.some((x) => x.supplierId === shipOf(l) && contractTerms(x.note).some(rideIncluded));
  const rideFee = (l: Line) => shipTerms.filter((x) => x.supplierId === shipOf(l)).flatMap((x) => contractTerms(x.note)).find((t) => /\bxe\b|limousine|shuttle|d-?car/i.test(t) && /\d/.test(t));
  const lacking = noRideLines.filter((l) => !rideIn(l)), noRide = [...new Set(lacking.map((l) => l.dayNo!))], fees = [...new Set(lacking.flatMap((l) => rideFee(l) ?? []))];
  if (noRide.length) notes.push(`Ngày ${noRide.join(", ")} lên tàu ngủ đêm mà chưa có xe ra bến và về: thêm xe Hà Nội - Hạ Long (2 ngày), hoặc xe ghép của tàu bằng custom (category TRANSPORT, quantity = số khách)${fees.length ? `. Hợp đồng tàu ghi: ${fees.join("; ")}` : ""}`);
  const missing = gapSummary(gaps);
  if (missing) notes.push(`Còn thiếu: ${missing}`);
  const shared = sharedTourNote(pax, lines);
  if (shared) notes.push(shared);
  for (const w of vehicleWarnings(lines, pax, rules)) notes.push(w.text);
  notes.push(...(await priceNotes(c, e, lines, days)));
  return {
    quoteId: e.quoteId, url: e.url, input: { ...next, ...(newSkips.length ? { coverageSkips: skips } : {}) },
    summary: {
      pax, guests: guestsOf(c, e.quoteId, input), totalCostVnd: t.totalCost, marginLandPct: input.marginLand, totalPriceVnd: t.totalPrice, pricePerPaxUsd: t.pricePerPaxUsd,
      ...(input.children ? { pricePerChildUsd: t.per.currency === "USD" ? t.child.total : Math.round(t.child.total / input.usdRate), priceNote: "pricePerPaxUsd = 1 người lớn, pricePerChildUsd = 1 trẻ em" } : {}),
      columns: "ngày | dịch vụ | số lượng × lần × giá vốn = tiền",
      lines: lines.map((l) => `${l.dayNo ? (isNightly(l) && l.times > 1 ? `${l.dayNo}–${l.dayNo + l.times - 1}` : l.dayNo) : "cả tour"} | ${l.name} | ${l.quantity} × ${l.times} × ${l.unitCost} = ${Math.round(l.quantity * l.times * l.unitCost)}`),
      // Mục "Bao gồm" khách đọc, tự suy từ dịch vụ: để soát trước khi gửi
      included: includedFromLines(lines as Parameters<typeof includedFromLines>[0], days as Parameters<typeof includedFromLines>[1], (id) => c.d.products.find((p) => p.id === id)?.nameEn).map((x) => `${x.title}: ${x.bodyEn}`),
      notes: [...new Set(notes)],
    },
  };
}
