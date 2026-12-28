import { addDays } from "./dates";
import type { CancelTier } from "./cancel-policy";
import { isTet, nearTet, sameDayYearsAgo } from "./tet";
import type { ISODate } from "./types";

/** Danh mục sản phẩm / dịch vụ dùng để báo giá (D13) */
export const PRODUCT_CATEGORIES = [
  "TRANSPORT", "JOIN_TOUR", "HOTEL", "CRUISE", "GUIDE", "MEAL", "TICKET", "WATER", "INSURANCE", "EVISA", "TIPS", "SURCHARGE", "FLIGHT", "OVERSEAS_TOUR",
] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export const PRODUCT_CATEGORY_LABEL: Record<ProductCategory, string> = {
  TRANSPORT: "Xe",
  JOIN_TOUR: "Tour ghép",
  HOTEL: "Khách sạn",
  CRUISE: "Du thuyền / Tàu ngủ đêm",
  GUIDE: "Guide",
  MEAL: "Bữa ăn",
  TICKET: "Vé thắng cảnh",
  WATER: "Nước uống",
  INSURANCE: "Bảo hiểm",
  EVISA: "eVisa",
  TIPS: "Tips",
  SURCHARGE: "Phụ thu",
  FLIGHT: "Vé máy bay / tàu",
  OVERSEAS_TOUR: "Tour nước ngoài",
};
/** Nhóm dịch vụ tương ứng trong Phiếu điều tour */
export const PRODUCT_TO_SERVICE: Record<ProductCategory, "HOTEL" | "TRANSPORT" | "GUIDE" | "JOIN_TOUR" | "MEAL" | "FLIGHT" | "TICKET" | "VISA" | "OTHER"> = {
  TRANSPORT: "TRANSPORT", JOIN_TOUR: "JOIN_TOUR", HOTEL: "HOTEL", CRUISE: "HOTEL", GUIDE: "GUIDE", MEAL: "MEAL", TICKET: "TICKET",
  WATER: "OTHER", INSURANCE: "OTHER", EVISA: "VISA", TIPS: "OTHER", SURCHARGE: "OTHER", FLIGHT: "FLIGHT", OVERSEAS_TOUR: "OTHER",
};

export const REGIONS = ["NORTH", "CENTRAL", "SOUTH", "PHU_QUOC", "CAMBODIA", "LAOS", "THAILAND"] as const;
export type Region = (typeof REGIONS)[number];
export const REGION_LABEL: Record<Region, string> = {
  NORTH: "Miền Bắc", CENTRAL: "Miền Trung", SOUTH: "Miền Nam", PHU_QUOC: "Phú Quốc", CAMBODIA: "Campuchia", LAOS: "Lào", THAILAND: "Thái Lan",
};

export const UNITS = ["VEHICLE_TRIP", "PAX", "ROOM_NIGHT", "DAY", "MEAL", "TICKET", "ITEM"] as const;
export type Unit = (typeof UNITS)[number];
export const UNIT_LABEL: Record<Unit, string> = {
  VEHICLE_TRIP: "xe/chuyến", PAX: "khách", ROOM_NIGHT: "phòng/đêm", DAY: "ngày", MEAL: "bữa", TICKET: "vé", ITEM: "lần",
};

export const SEASONS = ["NORMAL", "PEAK", "TET"] as const;
export type Season = (typeof SEASONS)[number];
export const SEASON_LABEL: Record<Season, string> = { NORMAL: "Thường", PEAK: "Cao điểm", TET: "Tết" };

export const DAY_TYPES = ["ALL", "WEEKDAY", "WEEKEND"] as const;
export type DayType = (typeof DAY_TYPES)[number];
export const DAY_TYPE_LABEL: Record<DayType, string> = { ALL: "Mọi ngày", WEEKDAY: "Ngày thường", WEEKEND: "Cuối tuần" };

export interface Supplier {
  id: string;
  /** Mã ổn định (D22) — import / xuất khớp theo mã */
  code: string;
  name: string;
  legalName?: string;
  taxCode?: string;
  /** Loại NCC (SUPPLIER_TYPES, suppliers.ts); rỗng → suy từ `category` cũ */
  types?: string[];
  status?: "DRAFT" | "ACTIVE" | "INACTIVE" | "BLOCKED";
  cityId?: string;
  address?: string;
  website?: string;
  currency?: "VND" | "USD";
  paymentMethod?: "PREPAY" | "ON_SERVICE" | "AFTER_SERVICE" | "MONTHLY";
  paymentDays?: number;
  depositPct?: number;
  /** Chính sách huỷ theo mốc ngày (cancel-policy.ts); trống = chưa có */
  cancelPolicy?: CancelTier[] | null;
  rating?: number;
  /** Hạng sao khách sạn / du thuyền (1–6) — khác `rating` (đánh giá nội bộ) */
  star?: number;
  createdById?: string;
  createdAt?: string;
  /** Cột cũ (D1) — giữ để đọc dữ liệu cũ; giao diện mới dùng supplier_contact / supplier_bank_account */
  category?: string;
  region?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  /** Ghi chú thanh toán (chữ tự do) */
  paymentTerms?: string;
  bankInfo?: string;
  note?: string;
  /** = status DRAFT / ACTIVE (chọn được trong điều hành) */
  active: boolean;
}

export interface Product {
  id: string;
  /** Mã lựa chọn (D22) — unique; luôn có khi đọc từ DB */
  code?: string;
  /** Mã dịch vụ gom các lựa chọn (xe theo tuyến, hạng phòng của 1 khách sạn…) */
  serviceCode?: string;
  /** Nhãn lựa chọn: "16 chỗ", "Deluxe Double" */
  optionLabel?: string;
  nameEn?: string;
  vehicleSeats?: number;
  category: ProductCategory;
  region?: Region;
  name: string;
  unit: Unit;
  vehicle?: string;
  km?: number;
  supplierId?: string;
  /** Hạng sao của NCC (khách sạn / du thuyền) — chỉ gắn khi gửi xuống màn soạn (`slimProduct`), không có cột trong DB */
  supplierStar?: number;
  ruleNote?: string;
  descriptionEn?: string;
  /** Thành phố (bảng city) — rỗng = chưa gắn / dịch vụ chung */
  cityIds?: string[];
  /** Thứ tự ở bảng tính giá (như sheet); trống = không hiện sẵn, gõ tìm mới ra */
  quoteSort?: number;
  /** Tick sẵn khi tạo báo giá mới (nước, phụ thu khác — như ô TRUE có sẵn trong sheet) */
  quoteDefault?: boolean;
  /** 1 đơn vị giá cho N khách (thuyền 2 khách / chiếc) — số lượng = khách / N làm tròn lên */
  perPax?: number;
  /** perPax suy từ ghi chú giá (cabin du thuyền), chưa ai chọn */
  perPaxAuto?: boolean;
  /** Cabin chưa rõ giá / cabin hay giá / khách (đang tính theo khách) */
  perPaxUnclear?: boolean;
  /** Dịch vụ xe tự sinh từ tuyến × loại xe (docs/TRANSPORT.md) — giá tính từ biểu giá nhà xe, không sửa tay */
  transportRouteId?: string;
  vehicleTypeId?: string;
  /** Dịch vụ "Phụ phí xe" tự sinh: NIGHT · OVERTIME · OVERNIGHT */
  transportFee?: string;
  active: boolean;
}

export interface ProductPrice {
  id: string;
  productId: string;
  season: Season;
  validFrom: ISODate;
  validTo: ISODate;
  dayType: DayType;
  minPax?: number;
  maxPax?: number;
  cost: number;
  note?: string;
  /** Trống = giá chuẩn (báo giá); có = giá riêng của NCC này (điều tour) — D22 */
  supplierId?: string;
  contractId?: string;
  /** Mặc định VND; USD chỉ dùng cho giá NCC */
  currency?: "VND" | "USD";
  /** Mặc định ALL; ADULT tính như ALL khi tra giá */
  paxType?: PaxType;
  vatIncluded?: boolean;
  /** Giá sinh từ biểu giá nhà xe / từ định mức (xoá, sinh lại mỗi lần tính) */
  tariffId?: string;
  stdAuto?: boolean;
}

export const PAX_TYPES = ["ALL", "ADULT", "CHILD", "INFANT"] as const;
export type PaxType = (typeof PAX_TYPES)[number];
/** Loại khách chọn được khi nhập giá: giá trẻ em tính theo % của báo giá (`quote.childPct`), không theo giá riêng từng dịch vụ */
export const PRICE_PAX_TYPES: readonly PaxType[] = ["ALL", "ADULT"];
/** Lựa chọn ở form giá; dòng cũ đang là Trẻ em / Em bé thì vẫn hiện đúng */
export const paxTypeOptions = (cur?: PaxType): PaxType[] => [...PRICE_PAX_TYPES, ...(cur && !PRICE_PAX_TYPES.includes(cur) ? [cur] : [])];
export const PAX_TYPE_LABEL: Record<PaxType, string> = { ALL: "Mọi khách", ADULT: "Người lớn", CHILD: "Trẻ em", INFANT: "Em bé" };

/** NCC nào cung cấp dịch vụ chung nào (D22 §3.6) */
export interface SupplierProduct {
  id: string;
  supplierId: string;
  productId: string;
  preferred: boolean;
  supplierRef?: string;
  active: boolean;
  note?: string;
}

/**
 * Cuối tuần: với phòng/đêm là đêm thứ Sáu & thứ Bảy (cách khách sạn tính);
 * các đơn vị khác là thứ Bảy & Chủ nhật.
 */
export function isWeekend(date: ISODate, unit: Unit): boolean {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
  return unit === "ROOM_NIGHT" ? dow === 5 || dow === 6 : dow === 6 || dow === 0;
}

const SEASON_RANK: Record<Season, number> = { NORMAL: 0, PEAK: 1, TET: 2 };

/**
 * Tìm giá vốn áp dụng cho 1 ngày và số khách.
 * Nhiều dòng cùng khớp → lấy dòng cụ thể nhất: mùa (Tết > Cao điểm > Thường), rồi có phân biệt ngày,
 * rồi có giới hạn số khách, cuối cùng là dòng có hiệu lực bắt đầu muộn nhất.
 */
export function priceFor(
  prices: ProductPrice[],
  unit: Unit,
  date: ISODate,
  pax?: number,
  /** Mặc định: giá chuẩn (bỏ giá NCC), giá mọi khách / người lớn */
  opts: { supplierId?: string; paxType?: PaxType } = {},
): ProductPrice | undefined {
  return pickPrice(prices, isWeekend(date, unit), date, pax, opts);
}

/** `weekend` tách khỏi ngày: lấy giá năm trước thì ngày trong tuần vẫn theo ngày khách đi */
function pickPrice(prices: ProductPrice[], weekend: boolean, date: ISODate, pax: number | undefined, opts: { supplierId?: string; paxType?: PaxType }): ProductPrice | undefined {
  const wantPax = opts.paxType ?? "ALL";
  const ok = prices.filter(
    (p) =>
      (p.supplierId ?? undefined) === opts.supplierId &&
      (wantPax === "ALL" || wantPax === "ADULT" ? (p.paxType ?? "ALL") === "ALL" || p.paxType === "ADULT" : p.paxType === wantPax) &&
      p.validFrom <= date &&
      date <= p.validTo &&
      (p.dayType === "ALL" || (p.dayType === "WEEKEND") === weekend) &&
      (pax === undefined || ((p.minPax ?? 0) <= pax && pax <= (p.maxPax ?? Infinity))),
  );
  const score = (p: ProductPrice) => SEASON_RANK[p.season] * 4 + (p.dayType !== "ALL" ? 2 : 0) + (p.minPax !== undefined || p.maxPax !== undefined ? 1 : 0);
  return ok.sort((a, b) => score(b) - score(a) || b.validFrom.localeCompare(a.validFrom) || dearer(a, b))[0];
}

/** Giá áp dụng cho một ngày; `oldYear` = chưa có giá cho ngày đó, đang lấy giá của năm này */
export type EffectivePrice = ProductPrice & { oldYear?: number };
export interface PriceOpts { supplierId?: string; paxType?: PaxType; /** % cộng thêm mỗi năm khi phải dùng giá cũ (Thông số kinh doanh) */ oldPct?: number }

/**
 * Giá vốn để báo giá: có giá cho ngày đó thì dùng; chưa có thì tự lấy giá CÙNG NGÀY năm trước, năm trước nữa… (đúng mùa; quanh Tết theo ngày Tết),
 * vẫn không có thì giá gần nhất đã hết hạn. Không ghi gì vào DB — nhập giá mới là tự dùng giá mới.
 * Không lấy giá cũ khi bảng giá của ngày đó có rồi mà chỉ thiếu cỡ đoàn này. `priceFor` là bản chính xác (sửa giá, nhập / xuất file).
 */
export function effectivePrice(prices: ProductPrice[], unit: Unit, date: ISODate, pax?: number, opts: PriceOpts = {}): EffectivePrice | undefined {
  const exact = priceFor(prices, unit, date, pax, opts);
  if (exact) return exact;
  const own = prices.filter((x) => (x.supplierId ?? undefined) === opts.supplierId);
  if (!own.length || (pax !== undefined && pickPrice(own, isWeekend(date, unit), date, undefined, opts))) return undefined;
  const weekend = isWeekend(date, unit), year = Number(date.slice(0, 4));
  const old = (p: ProductPrice, from: number): EffectivePrice => {
    const cost = p.cost * (1 + (opts.oldPct ?? 0) / 100) ** Math.max(1, year - from);
    return { ...p, cost: !opts.oldPct ? p.cost : p.currency === "USD" ? Math.round(cost * 100) / 100 : Math.round(cost / 1000) * 1000, oldYear: from };
  };
  const first = own.reduce((m, x) => Math.min(m, Number(x.validFrom.slice(0, 4))), year);
  const tet = nearTet(date);
  for (let n = 1; year - n >= first; n++) {
    const ref = sameDayYearsAgo(date, n);
    // Ngày thường rơi đúng dịp Tết của năm cũ → bỏ giá Tết năm đó
    const hit = pickPrice(!tet && nearTet(ref) ? own.filter((x) => x.season !== "TET") : own, weekend, ref, pax, opts);
    if (hit) return old(hit, Number(ref.slice(0, 4)));
  }
  const ended = own.filter((x) => x.season !== "TET" && x.validTo < date).sort((a, b) => b.validTo.localeCompare(a.validTo));
  for (const d of new Set(ended.map((x) => x.validTo))) {
    const hit = pickPrice(ended, weekend, d, pax, opts);
    if (hit) return old(hit, Number(d.slice(0, 4)));
  }
  return undefined;
}

/** Hai giá cùng mùa, cùng ngày bắt đầu mà khác tiền (vd. giá giường phụ nhập lẫn giá cabin) → lấy giá cao hơn: không báo giá dưới vốn, lần nào cũng ra một số */
const roughVnd = (x: { cost: number; currency?: string }) => (x.currency === "USD" ? x.cost * 25_500 : x.cost); // chỉ để so hai giá khác tiền tệ, máy chủ và trình duyệt ra cùng kết quả
type Priced = Pick<ProductPrice, "cost" | "id" | "currency">;
export const dearer = (a: Priced, b: Priced) => roughVnd(b) - roughVnd(a) || (a.id ?? "").localeCompare(b.id ?? "");

/** Dịch vụ có hai giá chuẩn cùng mùa, cùng loại ngày / khách / cỡ đoàn, cùng ngày bắt đầu mà khác tiền, còn hạn → cần người rà */
export function hasPriceClash(prices: ProductPrice[], today: ISODate): boolean {
  const live = prices.filter((x) => !x.supplierId && x.validTo >= today);
  return live.length > 1 && overlappingPrices(live).some(([a, b]) => a.validFrom === b.validFrom && (a.cost !== b.cost || (a.currency ?? "VND") !== (b.currency ?? "VND")));
}

/** Dòng tự nó đủ để báo giá người lớn mọi ngày trong tuần (dòng chỉ cuối tuần / chỉ trẻ em thì không) */
const fullRows = (prices: ProductPrice[]) => prices.filter((x) => !x.supplierId && ["ALL", "ADULT"].includes(x.paxType ?? "ALL") && x.dayType !== "WEEKEND");

/** Ngày cuối còn giá chuẩn liền mạch kể từ dòng `from` (kỳ sau đã nhập / đã chép thì tính tiếp) */
export function pricedUntil(prices: ProductPrice[], from: Pick<ProductPrice, "validTo">): ISODate {
  const xs = fullRows(prices);
  let end = from.validTo;
  for (let i = 0; i <= xs.length; i++) {
    const next = addDays(end, 1);
    const more = xs.reduce((m, x) => (x.validFrom <= next && x.validTo > m ? x.validTo : m), end);
    if (more === end) break;
    end = more;
  }
  return end;
}
/** Đã nhập đủ giá cả năm chưa */
export const pricedYear = (prices: ProductPrice[], year: number): boolean => pricedUntil(prices, { validTo: `${year - 1}-12-31` }) >= `${year}-12-31`;

/** Xe theo tuyến + phụ phí xe: giá do app.sync_transport_catalog() sinh từ định mức / biểu giá, không sửa tay giá chuẩn */
export const isAutoPriced = (p: Pick<Product, "transportRouteId" | "transportFee">) => !!(p.transportRouteId || p.transportFee);

/**
 * "Giá vốn" hiện ở danh sách dịch vụ và cột giá vốn của file xuất: giá Thường, không phân cỡ nhóm / cuối tuần, đang hiệu lực.
 * Không có dòng như vậy thì mới lấy dòng đang áp dụng ngày đó. Hiển thị, sửa tại chỗ, xuất / nhập đều phải qua hàm này
 * (trước đây mỗi nơi tự chọn: ngày cao điểm / cuối tuần hiện một dòng mà sửa dòng khác).
 */
export function listPrice(prices: ProductPrice[], unit: Unit, date: ISODate): ProductPrice | undefined {
  const general = prices.filter((x) => x.season === "NORMAL" && x.minPax == null && x.maxPax == null && x.dayType !== "WEEKEND");
  // Ưu tiên dòng "mọi ngày" → chọn như nhau dù mở app vào thứ mấy
  const all = general.filter((x) => !x.supplierId && ["ALL", "ADULT"].includes(x.paxType ?? "ALL") && x.validFrom <= date && date <= x.validTo);
  const best = all.sort((a, b) => Number(b.dayType === "ALL") - Number(a.dayType === "ALL") || b.validFrom.localeCompare(a.validFrom) || dearer(a, b))[0];
  return best ?? priceFor(prices, unit, date);
}

/** Cảnh báo: 2 dòng giá trùng mùa + loại ngày + khoảng khách và chồng ngày hiệu lực (không biết dùng dòng nào) */
export function overlappingPrices(prices: ProductPrice[]): [ProductPrice, ProductPrice][] {
  const out: [ProductPrice, ProductPrice][] = [];
  const paxOverlap = (a: ProductPrice, b: ProductPrice) => (a.minPax ?? 0) <= (b.maxPax ?? Infinity) && (b.minPax ?? 0) <= (a.maxPax ?? Infinity);
  for (let i = 0; i < prices.length; i++) {
    for (let j = i + 1; j < prices.length; j++) {
      const a = prices[i];
      const b = prices[j];
      if (a.season !== b.season || a.dayType !== b.dayType) continue;
      if ((a.supplierId ?? "") !== (b.supplierId ?? "") || (a.paxType ?? "ALL") !== (b.paxType ?? "ALL")) continue;
      if (Boolean(a.minPax ?? a.maxPax) !== Boolean(b.minPax ?? b.maxPax)) continue;
      if (a.validFrom <= b.validTo && b.validFrom <= a.validTo && paxOverlap(a, b)) out.push([a, b]);
    }
  }
  return out;
}

/** Những ngày trong khoảng không có giá nào (để nhắc cập nhật bảng giá) — trả về các đoạn [từ, đến] */
export function uncoveredRanges(prices: ProductPrice[], from: ISODate, to: ISODate, addDays: (d: ISODate, n: number) => ISODate): [ISODate, ISODate][] {
  const gaps: [ISODate, ISODate][] = [], rows = prices.filter((p) => ["ALL", "ADULT"].includes(p.paxType ?? "ALL"));
  let start: ISODate | null = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    // Chỉ có giá cuối tuần hoặc chỉ giá trẻ em thì ngày thường vẫn tra không ra giá
    const on = new Set(rows.filter((p) => p.validFrom <= d && d <= p.validTo).map((p) => p.dayType));
    const covered = on.has("ALL") || (on.has("WEEKDAY") && on.has("WEEKEND"));
    if (!covered && !start) start = d;
    if (covered && start) {
      gaps.push([start, addDays(d, -1)]);
      start = null;
    }
  }
  if (start) gaps.push([start, to]);
  return gaps;
}

/** Giá chuẩn (bỏ các dòng giá riêng của NCC) */
export const standardPrices = <P extends Pick<ProductPrice, "supplierId">>(prices: P[]): P[] => prices.filter((p) => !p.supplierId);

/**
 * Giá của một NCC cho dịch vụ (điều tour, D22 §3.7): dịch vụ của chính NCC đó → giá chuẩn của dịch vụ;
 * dịch vụ chung → dòng giá riêng của NCC; không có / hết hạn → undefined: về giá chuẩn, không lấy giá cũ của NCC (CATALOG.md).
 */
export function supplierPriceFor(
  prices: ProductPrice[],
  product: Pick<Product, "supplierId" | "unit">,
  supplierId: string,
  date: ISODate,
  pax?: number,
  oldPct?: number,
): EffectivePrice | undefined {
  if (product.supplierId === supplierId) return effectivePrice(prices, product.unit, date, pax, { oldPct });
  return priceFor(prices, product.unit, date, pax, { supplierId });
}

/** Giá đổi ra VND (giá USD × tỷ giá) — điều tour ghi VND, ghi chú giá gốc */
export function priceVnd(p: Pick<ProductPrice, "cost" | "currency">, usdRate: number): number {
  return p.currency === "USD" ? Math.round(p.cost * usdRate) : p.cost;
}

/** Giá từng đêm (phòng/đêm: `nights` đêm từ `date`; đơn vị khác: 1 lần); thiếu giá đêm nào → undefined ở đêm đó */
export function nightlyPrices(prices: ProductPrice[], unit: Unit, date: ISODate, pax?: number, nights = 1, oldPct?: number): (EffectivePrice | undefined)[] {
  const n = unit === "ROOM_NIGHT" ? Math.max(1, Math.round(nights || 1)) : 1;
  return Array.from({ length: n }, (_, i) => effectivePrice(prices, unit, i ? addDays(date, i) : date, pax, { oldPct }));
}

export interface CostOpts { usdRate: number; pax?: number; nights?: number; oldPct?: number }

/**
 * Giá vốn danh mục của 1 dòng báo giá, VND (giá USD × tỷ giá). Ở nhiều đêm có giá khác nhau (cuối tuần, giao mùa)
 * → bình quân / đêm, để đơn giá × số đêm đúng tổng các đêm. Dịch vụ chưa từng có giá → undefined (không đoán).
 * `oldYear`: có đêm phải lấy giá cũ (năm cũ nhất đang dùng); `noTet`: có đêm Tết mà giá đang dùng không phải giá Tết;
 * `tariff`: xe chưa có định mức, đang lấy giá nhà xe; `noVat`: giá ghi rõ chưa gồm VAT (chưa ghi rõ thì không nhắc).
 */
export function catalogCostInfo(prices: ProductPrice[], unit: Unit, date: ISODate, o: CostOpts): { cost: number; oldYear?: number; noTet?: boolean; tariff?: boolean; noVat?: boolean } | undefined {
  const ps = nightlyPrices(prices, unit, date, o.pax, o.nights, o.oldPct);
  if (ps.some((p) => !p)) return undefined;
  const costs = ps.map((p) => priceVnd(p!, o.usdRate));
  const years = ps.flatMap((p) => (p!.oldYear ? [p!.oldYear] : []));
  return {
    cost: costs.every((c) => c === costs[0]) ? costs[0] : Math.round(costs.reduce((t, c) => t + c, 0) / costs.length),
    ...(years.length ? { oldYear: Math.min(...years) } : {}),
    ...(ps.some((p, i) => p!.season !== "TET" && isTet(i ? addDays(date, i) : date)) ? { noTet: true } : {}),
    ...(ps.some((p) => p!.tariffId) ? { tariff: true } : {}),
    ...(ps.some((p) => p!.vatIncluded === false) ? { noVat: true } : {}),
  };
}
export const catalogCost = (prices: ProductPrice[], unit: Unit, date: ISODate, o: CostOpts): number | undefined => catalogCostInfo(prices, unit, date, o)?.cost;

/**
 * NCC mặc định cho dịch vụ: NCC sở hữu (khách sạn / du thuyền…) → NCC ưu tiên → NCC duy nhất đang cung cấp.
 */
export function defaultSupplierFor(product: Pick<Product, "id" | "supplierId">, links: Pick<SupplierProduct, "productId" | "supplierId" | "preferred" | "active">[]): string | undefined {
  if (product.supplierId) return product.supplierId;
  const live = links.filter((l) => l.productId === product.id && l.active);
  return (live.find((l) => l.preferred) ?? (live.length === 1 ? live[0] : undefined))?.supplierId;
}

export const PRODUCT_CODE_PREFIX: Record<ProductCategory, string> = {
  TRANSPORT: "TRN", JOIN_TOUR: "JTR", HOTEL: "HTL", CRUISE: "CRU", GUIDE: "GDE", MEAL: "MEA", TICKET: "TKT", WATER: "WAT",
  INSURANCE: "INS", EVISA: "EVS", TIPS: "TIP", SURCHARGE: "SUR", FLIGHT: "FLT", OVERSEAS_TOUR: "OVS",
};
export const PRODUCT_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,59}$/;

const slugUp = (s: string, max: number) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");

/** Mã dịch vụ gợi ý: {LOẠI}-{TÊN}, vd TRN-HA-NOI-HA-LONG; thêm số nếu trùng với dịch vụ khác */
export function suggestServiceCode(category: ProductCategory, name: string, taken: string[]): string {
  const base = `${PRODUCT_CODE_PREFIX[category]}-${slugUp(name.split(" — ")[0], 30) || "SVC"}`;
  const set = new Set(taken.map((x) => x.toUpperCase()));
  let c = base;
  for (let i = 2; set.has(c); i++) c = `${base}-${i}`;
  return c;
}

/** Mã lựa chọn gợi ý: {MÃ DỊCH VỤ}-{LỰA CHỌN}, vd TRN-HA-NOI-HA-LONG-16S; thêm số nếu trùng */
export function suggestProductCode(serviceCode: string, option: string | undefined, seats: number | undefined, taken: string[]): string {
  const opt = seats ? `${seats}S` : option ? slugUp(option, 16) : "";
  const base = (opt ? `${serviceCode}-${opt}` : serviceCode).slice(0, 56);
  const set = new Set(taken.map((x) => x.toUpperCase()));
  let c = base;
  for (let i = 2; set.has(c); i++) c = `${base}-${i}`;
  return c;
}
