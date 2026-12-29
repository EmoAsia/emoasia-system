import { PRODUCT_CATEGORY_LABEL, UNIT_LABEL, type Product } from "../domain/catalog";
import { cityNorm, type City } from "../domain/city";
import { quoteTotals, type QuoteLine } from "../domain/quote";
import { autoCtx, autoQty, defaultOption, lineName, serviceName, syncAuto, vehicleWarnings, type ProductGroup } from "../domain/quote-auto";
import { linesForDays } from "../domain/service-suggest";
import { singleSupplementCost, singleSupplementSell } from "../domain/tour";
import { coverage, coverageGaps, freshMornings, gapSummary, hasOnDay, isNightly, lineDays, quoteSortOf, wholeKind, withBreakfast, type CoverageSkip } from "../domain/tick-grid";
import { localTripGroup, localTrips } from "../domain/vehicle-zones";
import { costerFor } from "../data/quote-source";
import { productGroupIndex } from "../data/repo";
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

async function draftOf(c: ToolCtx, quoteId: string) {
  if (!canViewCatalog(c.user)) throw new ToolError("Bạn không có quyền xem danh mục");
  const e = await quoteForEdit(c, quoteId);
  if (e.input.pricingMode === "MANUAL") throw new ToolError("Báo giá này nhập giá tay, không tính từ danh mục");
  const { input } = e;
  const costOf = costerFor(c.d, { startDate: input.startDate || undefined, usdRate: input.usdRate });
  return { ...e, input, pax: Math.max(1, input.adults + input.children), costOf };
}

const cityList = (cities: City[]) => cities.filter((x) => x.active !== false).map((x) => `${x.code} (${x.nameEn})`);
function cityOf(cities: City[], code: string): City {
  const k = code.trim().toLowerCase();
  const x = cities.find((y) => y.code.toLowerCase() === k);
  if (!x) throw new ToolError(`Không có thành phố mã "${code}". Các mã: ${cityList(cities).join(", ")}`);
  return x;
}

export interface PriceSheetArgs { quoteId: string; cityCodes?: string[]; rooms?: string }
const MAX_HOTELS = 3, MAX_ROOMS = 40;
export interface PriceSheet {
  url: string; pax: number; days: number; startDate: string | null; cities?: (string | undefined)[]; note?: string; cityCodes?: string[];
  count?: number; columns?: string; sheet?: Record<string, string[]>; rules?: string[]; rooms?: string[];
}

const NOISE = new Set(["hotel", "hotels", "khach", "san", "room", "rooms", "phong", "the", "or", "similar", "and", "by"]);
/**
 * Tìm khách sạn / tàu theo tên trước (từ càng hiếm càng nặng), rồi trả mọi hạng phòng của nơi đó, hạng khớp chữ xếp đầu:
 * "Babylon Grand Deluxe Window" vẫn ra Babylon Grand dù không có hạng Window; "Babeeni Family Deluxe" ra đủ hạng của Babeeni.
 */
export function findRooms(groups: ProductGroup[], query: string): Product[] {
  const ws = [...new Set(cityNorm(query).split(" ").filter((w) => w.length > 1 && !NOISE.has(w)))];
  const names = groups.map((g) => new Set(cityNorm(g.name).split(" ")));
  const df = new Map(ws.map((w) => [w, names.filter((n) => n.has(w)).length]));
  const scored = groups.map((g, i) => ({ g, score: ws.reduce((t, w) => t + (names[i].has(w) ? 1 / df.get(w)! : 0), 0) })).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
  const top = scored.filter((x) => x.score >= scored[0].score * 0.6).slice(0, MAX_HOTELS);
  return top.flatMap(({ g }) => {
    const fit = (p: Product) => { const t = new Set(cityNorm(`${p.name} ${p.optionLabel ?? ""}`).split(" ")); return ws.filter((w) => t.has(w)).length; };
    return g.options.map((o) => o.product).filter((p) => p.active).sort((x, y) => fit(y) - fit(x));
  });
}

/** Bảng tính giá gọn: dịch vụ đang hiện ở bảng tick, đúng nơi của chương trình, giá theo ngày đi. Khách sạn / tàu ngủ đêm chỉ trả khi có `rooms` */
export async function priceSheet(c: ToolCtx, cities: City[], a: PriceSheetArgs): Promise<PriceSheet> {
  const { input, pax, costOf, url } = await draftOf(c, a.quoteId);
  const byId = new Map(cities.map((x) => [x.id, x]));
  const placed = [...input.days.flatMap((x) => [x.cityId, ...x.destCityIds]).filter((x): x is string => !!x), ...(a.cityCodes ?? []).map((x) => cityOf(cities, x).id)];
  const near = (ids: string[]) => ids.some((id) => at.has(id));
  const q = a.rooms?.trim();
  const at = new Set(placed), regions = new Set(placed.map((id) => byId.get(id)?.region).filter(Boolean));
  const head = { url, pax, days: input.days.length, startDate: input.startDate || null };
  // Chưa có nơi nghỉ: bảng 3 miền dài gấp đôi mà giá cũng chưa đúng ngày → đưa mã thành phố để điền trước
  if (!at.size) return { ...head, note: "Chương trình chưa có nơi nghỉ. Điền cityCode từng ngày bằng set_quote_services (kèm title, meals) rồi gọi lại price_sheet; hoặc truyền cityCodes để xem trước, giá khi đó tạm theo ngày đến", cityCodes: cityList(cities) };

  /** Giá theo ngày đầu chương trình ở nơi của dịch vụ */
  const priceText = (p: Product) => {
    const dayNo = input.days.find((x) => [x.cityId, ...x.destCityIds].some((id) => id && p.cityIds?.includes(id)))?.dayNo ?? null;
    const cost = costOf({ productId: p.id, dayNo, times: 1, km: p.km }, pax);
    return cost === undefined ? "CHƯA CÓ GIÁ" : String(cost);
  };
  /** Phòng / cabin: giá bình quân đúng các đêm ở đó (đêm cuối tuần, lễ khác giá) */
  const n = input.days.length;
  const roomText = (p: Product) => {
    const nights = input.days.filter((x) => x.cityId && p.cityIds?.includes(x.cityId)).map((x) => x.dayNo);
    if (!isNightly(p) || !nights.length) return `${priceText(p)}${nights.length ? "" : " (tạm theo ngày đến: chương trình chưa có đêm ở đây)"}`;
    return linesForDays(p, nights, n).map((l) => {
      const cost = costOf({ productId: p.id, dayNo: l.dayNo, times: l.times ?? 1, km: null }, pax);
      return `${cost ?? "CHƯA CÓ GIÁ"} (đêm ${l.times! > 1 ? `${l.dayNo}–${l.dayNo! + l.times! - 1}` : l.dayNo})`;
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
  const line = (p: Product, name: string) => `${refOf(p)} | ${name} | ${isRoom(p) ? roomText(p) : priceText(p)} / ${UNIT_LABEL[p.unit] ?? p.unit}${p.perPax ? ` (${p.perPax} khách)` : ""}${p.km ? ` | ${p.km} km` : ""}${have(p)}`;

  if (q) {
    const rooms = [...new Set(groupsById.values())].filter((g) => isRoom(g)).map((g) => ({ ...g, options: g.options.filter((o) => near(o.product.cityIds ?? [])) })).filter((g) => g.options.length);
    const found = findRooms(rooms, q);
    // Bảng dịch vụ đã lấy ở lần gọi trước
    return {
      ...head, rooms: found.slice(0, MAX_ROOMS).map((p) => line(p, serviceName(p))),
      note: found.length ? "Mọi hạng phòng của khách sạn khớp tên nhất; không có đúng hạng khách cần thì hỏi người dùng" : "Không có khách sạn / tàu tên này ở các nơi của chương trình",
    };
  }

  const rows: { g: ProductGroup; sort: number }[] = [];
  for (const g of new Set(groupsById.values())) {
    const sort = quoteSortOf(g.options);
    if (sort === undefined || isRoom(g)) continue;
    const ids = [...new Set(g.options.flatMap((o) => o.product.cityIds ?? []))];
    if (ids.length ? !near(ids) : g.region && !regions.has(g.region)) continue;
    rows.push({ g, sort });
  }
  rows.sort((x, y) => x.sort - y.sort);
  const sheet: Record<string, string[]> = {};
  // Lưu ý ở danh mục (điều kiện đặt xe, cỡ xe được chạy…): nhiều dòng chung 1 câu → gom lại, ghi mã các dòng
  const rules = new Map<string, string[]>();
  for (const { g } of rows) {
    const p = defaultOption(g, pax, c.d.settings.vehicleRules).product;
    const label = g.options.length > 1 ? `${g.name} · ${g.options.find((o) => o.product.id === p.id)?.label ?? ""}` : serviceName(p);
    const rule = p.ruleNote?.trim();
    if (rule) rules.set(rule, [...(rules.get(rule) ?? []), refOf(p)]);
    (sheet[PRODUCT_CATEGORY_LABEL[g.category] ?? g.category] ??= []).push(line(p, label));
  }

  // Hai dòng AI hay thắc mắc: vì sao có sẵn, vì sao số ngày ít hơn số ngày tour
  const auto = [
    `Nước: tính theo số ngày có guide cả ngày (chưa có guide: số ngày tour), như bảng tính giá của công ty; số ngày tự đổi khi thêm guide`,
    ...c.d.products.filter((p) => p.active && p.quoteDefault).map((p) => `${lineName(p)}: dòng mặc định của mọi báo giá, giữ nguyên trừ khi người dùng yêu cầu bỏ`),
  ];
  return {
    ...head, cities: [...at].map((id) => byId.get(id)?.code).filter(Boolean), count: rows.length, columns: "mã | dịch vụ | giá vốn VND / đơn vị",
    sheet, rules: [...rules].map(([t, refs]) => `${refs.join(", ")}: ${t}`).concat(auto),
  };
}

export interface SetServicesArgs {
  quoteId: string;
  days?: { dayNo: number; title?: string; meals?: string; cityCode?: string; visitCodes?: string[] }[];
  add?: { ref: string; days?: number[]; seats?: number; quantity?: number }[];
  remove?: { ref: string; days?: number[] }[];
  /** Mã chuyến xe local không cần (vd. SAPA:fansipan) */
  skipCars?: string[];
}

type Line = Omit<QuoteLine, "id" | "quoteId">;

/** Tính báo giá mới từ báo giá đang có + phần AI gửi; không ghi. Phần khác (điều khoản, ảnh, lời mở đầu…) giữ nguyên */
export async function planServices(c: ToolCtx, cities: City[], a: SetServicesArgs) {
  const e = await draftOf(c, a.quoteId);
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
    return {
      ...x,
      ...(v.title !== undefined ? { title: v.title } : {}), ...(v.meals !== undefined ? { meals: v.meals } : {}),
      ...(city === undefined ? {} : { cityId: city?.id ?? null, overnight: city?.nameEn ?? "" }),
      ...(v.visitCodes ? { destCityIds: v.visitCodes.map((k) => cityOf(cities, k).id) } : {}),
    };
  });

  const same = (id: string | null | undefined) => (id ? groups.get(id)?.options.map((o) => o.product.id) ?? [id] : []);
  const notes: string[] = [];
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
    // Đã có (kể cả khác loại xe / hạng phòng): không thêm trùng
    const now = [...kept, ...added.map((z) => z.line)];
    const has = (d: number | null) => (isRoom(p) ? [p.id] : same(p.id)).some((id) => hasOnDay(now, id, d, n));
    const free = all.filter((d) => !has(d));
    if (all.length ? !free.length : has(null)) { notes.push(`Đã có sẵn, không thêm lại: ${name}`); continue; }
    for (const y of linesForDays({ ...p, name }, free, n)) {
      added.push({ quantity: x.quantity, line: { dayNo: y.dayNo, sort: 0, productId: p.id, category: p.category, name, unit: p.unit, unitCost: 0, quantity: 1, times: y.times ?? 1, perPax: p.perPax ?? undefined, km: p.km ?? undefined } as Line });
    }
  }

  // Thêm guide / xe → số ngày nước, tips… của dòng đang có tính lại như màn soạn; số sửa tay giữ nguyên
  const people = { ...input, childPct: input.childPct ?? undefined };
  const before = autoCtx(people, n, old, rules), after = autoCtx(people, n, [...kept, ...added.map((x) => x.line)], rules);
  const fresh = added.map(({ line: l, quantity }) => {
    const q = autoQty(l, after), times = l.dayNo ? l.times : q.times ?? 1;
    const cost = costOf({ ...l, times }, pax);
    if (cost === undefined) notes.push(`Chưa có giá cho ngày đi: ${l.name} — cần sales nhập giá vốn`);
    return { ...l, quantity: quantity ?? q.quantity, times, unitCost: cost ?? 0 };
  });
  const lines = [...syncAuto(kept, before, after), ...fresh].map((l, i) => ({ ...l, sort: i }));
  const mornings = freshMornings(old, lines, n);
  if (mornings.length) days = withBreakfast(days, lines, mornings);

  // Phụ thu phòng đơn đang đúng số tự tính (hoặc trống) thì tính lại theo khách sạn mới
  const sup = (ls: Line[]) => (pax > 1 && singleSupplementSell(singleSupplementCost(ls as QuoteLine[]), input.marginLand)) || null;
  const singleSupplement = (input.singleSupplement ?? 0) === (sup(old) ?? 0) ? sup(lines) : input.singleSupplement;

  // Không gửi blocks: save_quote giữ nguyên điều khoản, lưu ý đang có
  const { blocks: _blocks, ...rest } = input;
  const next = { ...rest, days, singleSupplement, lines: lines.map((l) => ({ ...l, productId: l.productId ?? null, dayNo: l.dayNo ?? null, perPax: l.perPax ?? null, km: l.km ?? null, note: l.note ?? "", costManual: !!l.costManual })) };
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
  const missing = gapSummary(gaps);
  if (missing) notes.push(`Còn thiếu: ${missing}`);
  for (const w of vehicleWarnings(lines, pax, rules)) notes.push(w.text);
  return {
    quoteId: e.quoteId, url: e.url, input: { ...next, ...(newSkips.length ? { coverageSkips: skips } : {}) },
    summary: {
      pax, totalCostVnd: t.totalCost, marginLandPct: input.marginLand, totalPriceVnd: t.totalPrice, pricePerPaxUsd: t.pricePerPaxUsd,
      columns: "ngày | dịch vụ | số lượng × lần × giá vốn = tiền",
      lines: lines.map((l) => `${l.dayNo ? (isNightly(l) && l.times > 1 ? `${l.dayNo}–${l.dayNo + l.times - 1}` : l.dayNo) : "cả tour"} | ${l.name} | ${l.quantity} × ${l.times} × ${l.unitCost} = ${Math.round(l.quantity * l.times * l.unitCost)}`),
      notes: [...new Set(notes)],
    },
  };
}
