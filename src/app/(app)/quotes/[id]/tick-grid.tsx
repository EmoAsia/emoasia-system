"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { setCatalogCostFromQuote } from "@/app/actions/catalog-grid";
import { AlertTriangle, Check, Minus, ChevronDown, ChevronUp, Minimize2, Pencil, Plus, Send, Settings2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/info-tip";
import { NumCell as CostCell } from "@/components/num-cell";
import { useRun } from "@/components/use-run";
import { lowPrice } from "@/lib/domain/price-edit";
import { escExitsFull, isTyping } from "@/lib/full-screen-keys";
import { holidayPatch } from "@/lib/domain/quote-reprice";
import type { HolidayRate } from "@/lib/domain/transport";
import { NUM_ERROR, parseNumText, readNum, selectAllProps, showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { productInCity, type City } from "@/lib/domain/city";
import { marginFromMarkup } from "@/lib/domain/finance";
import { dayDate, lineAmount, type QuoteDay, type QuoteLine } from "@/lib/domain/quote";
import { isVariantGroup, variantGroups, autoQty, byGuest, defaultOption, guestsPerUnit, lineName, manualUnit, suggestedOption, withKm, guideDayWeight, type AutoCtx, type ProductGroup } from "@/lib/domain/quote-auto";
import { autoDaysFor, mainMeals, suggestDays, offPlaceDays, sameAutoDays, type AutoDays, type AutoProduct } from "@/lib/domain/auto-days";
import {
  GRID_SECTIONS, SECTION_SHORT, autoRegions, cityNights, coverage, coverageGaps, gapSummary, gridRows, hasOnDay, isNightly, sleepNights, tripNights, joinRoom, lineDays, matchSearch, mealSet, quoteSortOf, rowCity, runs, setRowDays, splitRoom, spreadTimes, wholeKind,
  type Cover, type CoverageSkip, type GridRow,
} from "@/lib/domain/tick-grid";
import { REGIONS, REGION_LABEL, type Product, type ProductCategory, type Region, type Unit } from "@/lib/domain/catalog";
import { entersZone, localTripGroup, type LocalTrip } from "@/lib/domain/vehicle-zones";
import { OptionCombo, RoomSelect } from "./option-combo";
import { WarnBody, warnText, type QuoteWarn } from "./quote-warn";

type Line = QuoteLine & { key: string; rowId?: string };
type Meal = "B" | "L" | "D";

/** Tình trạng điều hành của 1 dòng (booking): nhãn + màu */
export type OpsTag = { label: string; tone: "ok" | "wait" | "todo" | "change" };

/** Booking: so với bản đã gửi điều hành (mockup Booking · Tính giá) */
export interface GridBooking {
  title: string;
  /** "Đã gửi điều hành bản 05/12" — trống khi chưa gửi */
  sentLabel?: string;
  counts?: { added: number; changed: number; removed: number };
  /** Dòng đã gửi nay không còn (cần huỷ) */
  removed: string[];
  /** Theo vị trí dòng trong `lines` */
  kindOf: (index: number) => "NEW" | "CHANGED" | undefined;
  soldUsd: number;
  curUsd: number;
  costDelta?: number;
  onPush?: () => void;
  pushing?: boolean;
}

/** Số liệu thanh tổng dưới bảng */
export interface GridSummary {
  cost: number;
  /** Khách ở phòng đơn: nửa phòng còn lại (đã nằm trong `cost`) */
  single?: { guests: number; cost: number };
  pax: number;
  /** Tiền khách trả theo tiền tệ báo khách ("USD 588") + số VND tương đương khi báo USD */
  price: { perPax: string; /** Giá trẻ em khi khác người lớn (`perPax` là giá người lớn) */ child?: string; total: string; perPaxVnd?: string; totalVnd?: string };
  /** Giá / khách tách theo phần khi có vé máy bay / tour nước ngoài: "Land 263 · Vé MB 31" */
  parts?: string;
  profit: number;
  /** % lãi cả đoàn trên giá vốn */
  markupPct: number | null;
  /** % lãi land đang đặt và mức tối thiểu của cỡ đoàn */
  marginLand: number;
  minMargin: number;
  /** Giá land / khách (USD) theo các cỡ nhóm khác; manual = sửa tay; 0 = thiếu giá */
  tiers: { pax: number; usd: number; manual?: boolean }[];
  warnings: QuoteWarn[];
  /** Tour mẫu: "Giá từ" theo cỡ đoàn (USD / khách) thay cho tổng vốn / giá bán / lãi */
  fromPrices?: { pax: number; usd: number }[];
}

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const MEALS: [Meal, string][] = [["B", "Bữa sáng"], ["L", "Bữa trưa"], ["D", "Bữa tối"]];
const COVER_TITLE: Record<Cover, string> = { ok: "có dịch vụ", inc: "gồm trong gói / theo khách sạn", gap: "chương trình cần, chưa có dịch vụ — bấm để đánh dấu không cần", skip: "đã đánh dấu không cần", none: "" };
const TAG_CLS: Record<string, string> = { transport: "bg-sky-100 text-sky-900", hotel: "bg-emerald-100 text-emerald-900", guide: "bg-violet-100 text-violet-900", meal: "bg-amber-100 text-amber-900", ticket: "bg-cyan-100 text-cyan-900", misc: "bg-muted text-muted-foreground", flight: "bg-rose-100 text-rose-900", overseas: "bg-lime-100 text-lime-900" };
const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const TAG_SHORT: Record<string, string> = { transport: "Xe", hotel: "KS", guide: "HDV", meal: "Ăn", ticket: "Vé", misc: "Khác", flight: "Bay", overseas: "NN" };
const OPS_CLS: Record<OpsTag["tone"], string> = { ok: "bg-emerald-100 text-emerald-900", wait: "bg-primary/10 text-primary", todo: "bg-muted text-muted-foreground", change: "border border-amber-500 bg-amber-50 text-amber-900" };
/** Màu chip nơi nghỉ — theo thứ tự thành phố trong chuyến */
const CITY_CLS = ["bg-sky-100 text-sky-900", "bg-emerald-100 text-emerald-900", "bg-amber-100 text-amber-900", "bg-violet-100 text-violet-900", "bg-rose-100 text-rose-900", "bg-lime-100 text-lime-900", "bg-cyan-100 text-cyan-900", "bg-orange-100 text-orange-900"];
const UNIT_SHORT: Record<Unit, string> = { VEHICLE_TRIP: "xe", PAX: "khách", ROOM_NIGHT: "phòng", DAY: "ngày", MEAL: "suất", TICKET: "vé", ITEM: "lần" };

/** Đơn vị ngắn; du thuyền có giá theo cabin → "cabin" */
const unitShort = (l: { unit: Unit; category: ProductCategory; perPax?: number | null }) => (l.category === "CRUISE" && (l.unit === "ROOM_NIGHT" || (l.perPax && l.perPax > 1)) ? "cabin" : UNIT_SHORT[l.unit]);

const sectionOf = (c: ProductCategory) => GRID_SECTIONS.find((s) => s.cats.includes(c))?.key ?? "misc";
const optLabel = (g: ProductGroup, p: Product) => g.options.find((o) => o.product.id === p.id)?.label || g.name;
/** Cách tính ngắn cạnh tên ("1 chiếc / 2 khách") */
const captionOf = (p?: Product) => (p?.perPax && p.perPax > 1 ? `1 ${p.unit === "ITEM" ? "chiếc" : unitShort(p)} / ${p.perPax} khách` : "");
/** Ghi chú của danh mục: dài, lặp ở nhiều dòng → chỉ trong ⓘ */
const NoteTip = ({ p }: { p?: Pick<Product, "ruleNote"> }) => (p?.ruleNote ? <InfoTip label="Ghi chú">{p.ruleNote}</InfoTip> : null);

/**
 * Bảng tick dạng lưới (theo mockup Program Studio — DESIGN.md "Ghi chú bảng tick dạng lưới"):
 * - Gom theo hạng mục: hàng = dịch vụ (chia theo vùng / thành phố), cột = ngày; khách sạn 1 dòng / thành phố nghỉ đêm.
 * - Gom theo ngày: mỗi ngày 1 khối, ô thiếu có ô chọn ngay trong ngày.
 * - Bữa sáng / trưa / tối bấm được ngay trên lưới (đồng bộ với chương trình). Ô thiếu bấm "Không cần".
 * - Chip cài đặt (khách, % lãi, tỷ giá…) + thanh tổng dính đáy (cỡ nhóm, chỗ thiếu); Toàn màn hình (phím F).
 */
/** Sửa mọi dòng (ngày) của 1 hàng; hàm = tính riêng từng dòng (đổi km khi mỗi ngày một giá) */
type PriceNoteOf = (l: QuoteLine) => { oldYear?: number; noTet?: boolean; tariff?: boolean; holiday?: HolidayRate; noVat?: boolean } | undefined;
type CostOf = (l: Pick<QuoteLine, "productId" | "dayNo" | "times" | "km">) => number | undefined;
type RowPatch = Partial<QuoteLine> | ((l: QuoteLine) => Partial<QuoteLine>);

export function TickGrid({
  days, startDate, tripCities, cityName, lines, groups: rawGroups, productsById, autoOf, ctx, editable, priceOf, catalogOf, priceNote, makeKey, catalogCost,
  setLines, onAdd, onAddManual, onSwap, full, onFull, settings, settingsLabel, saveState, tiers, skips = [], onSkips, userName, opsTag, tourMode, carTrips = [],
  onMeal, onOpenDay, summary, onSend, sendLabel, dayPicker, title, booking, footerExtra,
}: {
  days: QuoteDay[];
  startDate?: string;
  tripCities: City[];
  cityName: (id: string) => string | undefined;
  lines: Line[];
  groups: ProductGroup[];
  productsById: Map<string, Product>;
  /** Dịch vụ + miền của nó cho quy tắc tự gán ngày (cùng hàm với màn soạn) */
  autoOf: (p: Product) => AutoProduct;
  ctx: AutoCtx;
  editable: boolean;
  priceOf: (p: Pick<Product, "id" | "unit">, dayNo: number | null | undefined, nights?: number) => number | undefined;
  /** Giá danh mục hiện tại của 1 dòng (theo ngày, số đêm, km) */
  catalogOf: CostOf;
  /** Dòng đang tính theo giá năm cũ / thiếu giá Tết / giá nhà xe → nhãn dưới đơn giá */
  priceNote?: PriceNoteOf;
  /** Giao diện mới (UX-PLAN 2.8): sửa giá vốn danh mục từ ô Đơn giá — người có quyền sửa giá dịch vụ đó */
  catalogCost?: CatalogCostCtx;
  makeKey: () => string;
  /** Sửa danh sách dòng (đánh dấu nháp đã đổi) */
  setLines: (fn: (ls: Line[]) => Line[]) => void;
  onAdd: (p: Product, dayNo: number | null) => void;
  /** Thêm dòng tự nhập; trả về `rowId` của dòng */
  onAddManual: (c: ProductCategory, name?: string) => string;
  onSwap: (key: string, p: Product) => void;
  full: boolean;
  onFull: (v: boolean) => void;
  /** Toàn màn hình che thanh trên → trạng thái tự lưu hiện ở đây */
  saveState?: React.ReactNode;
  /** Khối Khách & cài đặt giá (mở từ chip trên thanh công cụ) */
  settings?: React.ReactNode;
  /** Chữ tóm tắt trên chip cài đặt */
  settingsLabel?: string;
  /** Giá theo cỡ nhóm — mở từ thanh tổng */
  tiers?: React.ReactNode;
  /** Ô thiếu đã đánh dấu không cần */
  skips?: CoverageSkip[];
  /** Có = cho đánh dấu / bỏ đánh dấu không cần */
  onSkips?: (s: CoverageSkip[]) => void;
  userName?: string;
  /** Booking: tình trạng điều hành của dòng */
  opsTag?: (l: Line) => OpsTag | undefined;
  /** Tour mẫu: không có ngày tháng, thiếu dịch vụ ảnh hưởng mọi báo giá chép từ tour */
  tourMode?: boolean;
  /** Xe trong khu vực hạn chế xe (Sapa) cần hỏi, hiện ngay dưới dòng xe đi vào */
  carTrips?: LocalTrip[];
  /** Bật / tắt bữa của 1 ngày (đồng bộ với chương trình) */
  onMeal?: (dayNo: number, m: Meal) => void;
  /** Mở 1 ngày ở tab Chương trình (chọn nơi nghỉ còn thiếu) */
  onOpenDay?: (dayNo: number) => void;
  /** Có = thanh tổng dính đáy (cả khi không toàn màn hình) */
  summary?: GridSummary;
  onSend?: () => void;
  sendLabel?: string;
  /** Gom theo ngày: nút "+ Dịch vụ" (ô tìm danh mục lọc theo thành phố của ngày) */
  dayPicker?: (dayNo: number, onPick: (p: Product) => void) => React.ReactNode;
  /** Toàn màn hình: tên khách · RV */
  title?: string;
  /** Booking: thay đổi so với bản đã gửi điều hành */
  booking?: GridBooking;
  /** Nút thêm ở thanh đáy (tour mẫu: Dùng cho request…) */
  footerExtra?: React.ReactNode;
}) {
  const n = days.length;
  /**
   * Bảng luôn mở ở cả danh mục. Ô tick "Đã chọn" / "Thay đổi" là bộ lọc để kiểm lại: không nhớ giữa các báo giá,
   * chưa chọn gì thì không bật được (trước đây nhớ trên trình duyệt → báo giá mới mở ra bảng rỗng).
   */
  const [only, setOnly] = useState<"sel" | "chg" | null>(null);
  const [mode, setMode] = useState<"cat" | "day">("cat");
  // Điện thoại: mở sẵn phần đã chọn, cả danh mục dài hàng trăm thẻ
  const hasLines = useRef(lines.length > 0);
  useEffect(() => { if (hasLines.current && window.matchMedia("(max-width: 639px)").matches) setOnly("sel"); }, []);
  const changesOnly = mode === "cat" && only === "chg";
  const all = mode !== "cat" || !only || lines.length === 0;
  /** Gom theo ngày: mở hết / chỉ mở ngày đang xem / chỉ ngày còn thiếu */
  const [dayView, setDayView] = useState<"all" | "one" | "gaps">(() => (days.length > 5 ? "one" : "all"));
  const [curDay, setCurDay] = useState(1);
  const onlyGaps = dayView === "gaps";
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [q, setQText] = useState("");
  /** Dòng tự nhập thêm trong lúc tìm: vẫn hiện dù đổi tên khác chữ đang tìm */
  const [addedRows, setAddedRows] = useState<Set<string>>(new Set());
  /** Nhóm chọn cho dòng tự nhập khi đang tìm; trống = tự đoán theo kết quả tìm */
  const [manualSec, setManualSec] = useState("");
  const setQ = (v: string) => { setQText(v); setAddedRows(new Set()); setManualSec(""); };
  // Thêm khi đang tìm: cuộn tới dòng mới, con trỏ vào ô Đơn giá (tên đã có sẵn)
  const lastAdded = [...addedRows].at(-1);
  useEffect(() => {
    if (!lastAdded) return;
    const tr = document.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(lastAdded)}"]`);
    tr?.scrollIntoView({ block: "center" });
    tr?.querySelector<HTMLInputElement>('input[aria-label^="Giá vốn"]')?.focus({ preventScroll: true });
  }, [lastAdded]);
  const [gapOpen, setGapOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [setOpen, setSetOpen] = useState(false);
  // Toàn màn hình: mở sẵn khối Khách & cài đặt giá (mockup)
  useEffect(() => { if (full) setSetOpen(true); }, [full]);
  const [panel, setPanel] = useState<"tiers" | "warn" | null>(null);
  /** Dòng đang mở popup Gán ngày (+ đêm khách sạn còn thiếu của thành phố đó) */
  const [openRow, setOpenRow] = useState<string | null>(null);

  // Phím F: toàn màn hình (khi không gõ trong ô nhập); Esc: thu nhỏ
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (full && !gapOpen && escExitsFull(e)) onFull(false);
      if (!isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "f" || e.key === "F")) onFull(!full);
    };
    window.addEventListener("keydown", onKey);
    if (full) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full, onFull, gapOpen]);

  const cov = useMemo(() => coverage(days, lines, skips), [days, lines, skips]);
  const gaps = useMemo(() => coverageGaps(cov, days), [cov, days]);
  const lineIdx = useMemo(() => new Map(lines.map((l, i) => [l.key, i])), [lines]);
  /** Dòng của hàng mới / đổi so với bản đã gửi điều hành */
  const changeOf = (r: GridRow<Line>): "NEW" | "CHANGED" | undefined => {
    if (!booking) return undefined;
    const ks = r.lines.map((l) => booking.kindOf(lineIdx.get(l.key) ?? -1));
    return ks.includes("NEW") ? "NEW" : ks.includes("CHANGED") ? "CHANGED" : undefined;
  };
  const rows = useMemo(() => {
    const all = gridRows(lines, n);
    return changesOnly && booking ? all.filter((r) => { const ks = r.lines.map((l) => booking.kindOf(lines.indexOf(l))); return ks.some(Boolean); }) : all;
  }, [lines, n, changesOnly, booking]);
  // Cùng dịch vụ khác loại (13 tàu Hạ Long 1 ngày) → 1 dòng có ô chọn loại như sheet
  const groups = useMemo(() => variantGroups(rawGroups), [rawGroups]);
  const usedIds = useMemo(() => new Set(lines.map((l) => l.productId).filter(Boolean)), [lines]);
  const groupByProduct = useMemo(() => {
    const m = new Map<string, ProductGroup>();
    for (const g of groups) for (const o of g.options) m.set(o.product.id, g);
    return m;
  }, [groups]);
  const usedGroups = useMemo(() => new Set(lines.map((l) => (l.productId ? groupByProduct.get(l.productId)?.key : undefined)).filter(Boolean)), [lines, groupByProduct]);
  const cityOf = (id?: string) => (id ? tripCities.find((c) => c.id === id) : undefined);
  const dayCity = (d: number) => days.find((x) => x.dayNo === d)?.cityId;
  /** Overnight + Destinations của 1 ngày */
  const dayCities = (x?: QuoteDay) => (x ? [x.cityId, ...(x.destCityIds ?? [])].filter((c): c is string => !!c) : []);
  /** Thành phố có đêm nghỉ (theo thứ tự đêm đầu tiên) */
  const nightCities = useMemo(() => {
    const out: string[] = [];
    for (const d of days) if (d.cityId && d.dayNo < n && !out.includes(d.cityId)) out.push(d.cityId);
    return out;
  }, [days, n]);
  const cityOrder = useMemo(() => {
    const out: string[] = [];
    for (const d of days) for (const c of [...(d.destCityIds ?? []), ...(d.cityId ? [d.cityId] : [])]) if (!out.includes(c)) out.push(c);
    return out;
  }, [days]);
  const cityCls = (id: string) => CITY_CLS[Math.max(0, cityOrder.indexOf(id)) % CITY_CLS.length];
  const hotels = useMemo(() => groups.filter((g) => g.category === "HOTEL"), [groups]);
  const cruises = useMemo(() => groups.filter((g) => g.category === "CRUISE"), [groups]);
  /** Khách sạn / tàu của dòng: theo hạng phòng đã chọn, hoặc theo tên khi mới chọn khách sạn */
  const roomGroupOf = (l: Line): ProductGroup | undefined =>
    l.productId ? groupByProduct.get(l.productId) : (l.category === "HOTEL" ? hotels : l.category === "CRUISE" ? cruises : []).find((g) => g.name === l.name);
  /** Khách sạn ở 1 thành phố / nơi khác (chỉ hiện khi gõ tìm) */
  const hotelsBy = useMemo(() => {
    const m = new Map<string, { here: ProductGroup[]; other: ProductGroup[] }>();
    for (const c of tripCities) {
      const here: ProductGroup[] = [], other: ProductGroup[] = [];
      for (const g of hotels) (g.options.some((o) => productInCity(o.product, c)) ? here : other).push(g);
      m.set(c.id, { here, other });
    }
    return m;
  }, [hotels, tripCities]);
  const hotelsAt = (cityId: string) => hotelsBy.get(cityId) ?? { here: [], other: hotels };
  // Miền: tự bật theo nơi nghỉ đêm + dịch vụ đã chọn, bấm tay được
  const [regionSet, setRegionSet] = useState<Partial<Record<Region, boolean>>>({});
  const auto = autoRegions(days.flatMap(dayCities).map((c) => cityOf(c)?.region), lines.map((l) => (l.productId ? productsById.get(l.productId)?.region : undefined)));
  const regionOn = (r: Region) => regionSet[r] ?? auto.includes(r);
  const regionChips = REGIONS.filter((r, i) => i < 4 || regionOn(r) || groups.some((g) => g.region === r));
  const searching = q.trim() !== "";
  const hit = (g: ProductGroup) => matchSearch(q, g.name, g.options.map((o) => o.label).join(" "));
  /** Miền nào của mỗi loại có đặt thứ tự: chỉ hiện sẵn dịch vụ có thứ tự; chưa đặt gì thì hiện hết */
  const sorted = useMemo(() => new Set(groups.filter((g) => quoteSortOf(g.options) !== undefined).map((g) => `${g.category}|${g.region ?? ""}`)), [groups]);
  const isHidden = (g: ProductGroup) => sorted.has(`${g.category}|${g.region ?? ""}`) && quoteSortOf(g.options) === undefined;

  /** Tiêu đề vùng của 1 dịch vụ, theo thứ tự sheet: Bắc → Trung → Nam → Phú Quốc */
  const areaOf = (g?: ProductGroup): { key: string; label: string; order: number } => {
    if (!g) return { key: "_", label: "Tự nhập", order: 999 };
    if (g.region) return { key: `r:${g.region}`, label: REGION_LABEL[g.region], order: REGIONS.indexOf(g.region) };
    return { key: "_o", label: "Khác", order: 300 };
  };

  const lineFor = (p: Product, dayNo: number | null, times?: number, sort = 0): Line => {
    const a = autoQty({ ...p, name: lineName(p) }, ctx);
    return {
      key: makeKey(), dayNo, sort, productId: p.id, category: p.category, name: lineName(p), unit: p.unit,
      unitCost: priceOf(p, dayNo, times) ?? 0, quantity: a.quantity, times: times ?? (dayNo ? 1 : a.times) ?? 1, km: p.km ?? null, perPax: p.perPax ?? null,
    };
  };
  /** Thêm khách sạn cho các đêm ở thành phố (đêm chưa có chỗ ngủ) */
  const addHotel = (p: Product, cityId: string) => {
    if (!editable) return;
    const taken = new Set(lines.flatMap((l) => sleepNights(l, n)));
    const nights = cityNights(days, cityId).filter((d) => !taken.has(d));
    const use = nights.length ? nights : cityNights(days, cityId);
    if (!use.length) return onAdd(p, null);
    setLines((ls) => [...ls, ...runs(use).map(([a, b]) => lineFor(p, a, b - a + 1, ls.length))]);
  };

  /** Dòng tự nhập (chưa có trong danh mục): khách sạn phủ các đêm còn trống ở thành phố; dịch vụ khác ở 1 ngày */
  const manualLine = (category: ProductCategory, dayNo: number | null, times = 1, sort = 0, name = "", rowId?: string): Line => {
    const unit = manualUnit(category);
    const key = makeKey();
    return { key, rowId: rowId ?? key, dayNo, sort, category, name, unit, unitCost: 0, quantity: autoQty({ category, unit, name: "" }, ctx).quantity, times };
  };
  /** `name`: đã chọn khách sạn, chưa chọn hạng phòng — dòng chưa tính tiền tới khi chọn */
  const addManualHotel = (cityId: string, name = "") => {
    if (!editable) return;
    const taken = new Set(lines.flatMap((l) => sleepNights(l, n)));
    const nights = cityNights(days, cityId).filter((d) => !taken.has(d));
    const use = nights.length ? nights : cityNights(days, cityId);
    const rowId = makeKey();
    setLines((ls) => [...ls, ...(use.length ? runs(use).map(([a, b]) => manualLine("HOTEL", a, b - a + 1, ls.length, name, rowId)) : [manualLine("HOTEL", null, 1, ls.length, name)])]);
  };

  const addCruiseGroup = (g: ProductGroup) => {
    if (!editable) return;
    const p = g.options[0].product;
    const a = autoDaysFor(autoOf(p), days);
    setLines((ls) => [...ls, manualLine("CRUISE", a.days[0] ?? null, 1, ls.length, g.name)]);
  };
  /** Đổi khách sạn / tàu của hàng: bỏ hạng phòng cũ, chờ chọn hạng phòng mới */
  const setRoomGroup = (row: GridRow<Line>, g: ProductGroup) => patchRow(row, { productId: undefined, name: g.name, unitCost: 0, costManual: undefined });

  /** Tàu trọn chuyến đang tính nhiều chuyến: về đúng 1 chuyến ở ngày lên tàu */
  const oneTrip = (row: GridRow<Line>) => {
    const keep = row.lines[0].key, drop = new Set(row.lines.slice(1).map((l) => l.key));
    setLines((ls) => ls.filter((l) => !drop.has(l.key)).map((l) => (l.key === keep ? { ...l, times: 1 } : l)));
  };

  /** Các ngày có guide: tips tính cả ngày đón / tiễn, nước chỉ ngày guide đi cả ngày (như sheet) */
  const guideDayNos = (min: number) => [...new Set(lines.flatMap((l) => (l.category === "GUIDE" && l.dayNo && guideDayWeight(l.name) >= min ? [l.dayNo] : [])))].sort((a, b) => a - b);
  const byGuideDays = (l: Line) => (l.category === "TIPS" && ctx.guideDays > 0) || (l.category === "WATER" && ctx.guideDays >= 1);
  /** Nước, tips: số ngày tính tiền khi chọn hết */
  const fullTimes = (l: Line) => autoQty(l, ctx).times ?? n;
  /** Dòng nước, tips không gắn ngày: các ngày đang tính, để hiện đúng dấu tick */
  const wholeDays = (row: GridRow<Line>): number[] => {
    const l = row.lines[0];
    if (!row.whole || wholeKind(l.category) !== "daily") return row.days;
    const guided = guideDayNos(l.category === "WATER" ? 1 : 0.5);
    if (byGuideDays(l) && l.times === fullTimes(l) && guided.length) return guided;
    return Array.from({ length: Math.min(n, Math.ceil(l.times || 1)) }, (_, i) => i + 1);
  };

  /** Đặt lại ngày của 1 hàng; `times`: số lần từng ngày (bữa ăn) */
  const setDays = (row: GridRow<Line>, ds: number[], whole: boolean, times?: number[]) => {
    const base = row.lines[0];
    const daily = wholeKind(base.category) === "daily";
    const timesFor = (dayNo: number | null) => (dayNo === null ? (daily ? fullTimes(base) : 1) : tripNights(base) || row.whole || base.category === "MEAL" ? 1 : base.times);
    const make = (dayNo: number | null, times?: number): Line => {
      const l = { ...base, id: undefined, key: makeKey(), dayNo, times: isNightly(base) ? times ?? 1 : timesFor(dayNo) };
      return { ...l, unitCost: (base.costManual ? undefined : catalogOf(l)) ?? base.unitCost };
    };
    const next = setRowDays(row, ds, whole, make).map((l, i) => ({ ...l, ...(l.productId ? {} : { rowId: base.rowId ?? base.key }), ...(whole && daily ? { times: fullTimes(base) } : {}), ...(times ? { times: times[i] ?? 1 } : {}) }));
    const old = new Set(row.lines.map((l) => l.key));
    setLines((ls) => {
      const at = ls.findIndex((l) => old.has(l.key));
      const rest = ls.filter((l) => !old.has(l.key));
      rest.splice(at < 0 ? rest.length : at, 0, ...next);
      return rest;
    });
  };
  /** Hàng nước / tips / khách sạn vừa bỏ hết ngày trong khung chọn: chờ chọn ngày khác, đóng khung mà vẫn trống thì bỏ dòng */
  const [emptyRow, setEmptyRow] = useState<string | null>(null);
  /** Các ngày đang tick trong khung chọn */
  const tickedDays = (row: GridRow<Line>) => (emptyRow === row.key ? [] : wholeDays(row));
  /** Các ngày / đêm chọn được */
  const allDays = (row: GridRow<Line>) => days.map((d) => d.dayNo).filter((d) => !isNightly(row.lines[0]) || d < n);
  const pickDays = (row: GridRow<Line>, ds: number[]) => {
    if (!editable) return;
    const l = row.lines[0], kind = wholeKind(l.category), all = allDays(row);
    if (ds.length === 0) return isNightly(l) || kind === "daily" ? setEmptyRow(row.key) : setDays(row, [], true);
    setEmptyRow(null);
    const full = ds.length === all.length;
    // Nước đủ mọi ngày = Cả tour (tự theo khi đổi số ngày)
    if (full && kind === "daily" && fullTimes(l) === n) return setDays(row, [], true);
    setDays(row, ds, false, full && l.category === "MEAL" && row.whole && l.times > n ? spreadTimes(l.times, n) : undefined);
  };
  const toggle = (row: GridRow<Line>, d: number) => {
    // Tàu trọn chuyến: chọn 1 ngày lên tàu
    if (tripNights(row.lines[0])) return pickDays(row, [d]);
    const cur = tickedDays(row);
    pickDays(row, cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]);
  };
  const closeDays = (row: GridRow<Line>) => {
    if (emptyRow !== row.key) return;
    const before = lines;
    setEmptyRow(null);
    removeRow(row);
    toast(`Đã bỏ “${row.lines[0].name}” vì không chọn ngày nào`, { action: { label: "Hoàn tác", onClick: () => setLines(() => before) } });
  };
  const patchRow = (row: GridRow<Line>, patch: RowPatch) => {
    const keys = new Set(row.lines.map((l) => l.key));
    setLines((ls) => ls.map((l) => (keys.has(l.key) ? { ...l, ...(typeof patch === "function" ? patch(l) : patch) } : l)));
  };
  const patchLine = (l: Line, patch: RowPatch) => patchRow({ key: l.key, lines: [l], days: [], whole: false }, patch);
  /** Thêm dịch vụ vào 1 ngày: đã có hàng thì thêm ngày vào hàng đó, không tạo dòng trùng (tính tiền 2 lần) */
  const pickForDay = (p: Product, d: number) => {
    const has = hasOnDay(lines, p.id, d, n);
    // Dòng chưa chọn ngày: ngày vừa bấm là ngày của nó
    if (has === "day" || (has === "whole" && wholeKind(p.category) !== "dated")) return void toast.info(has === "whole" ? `“${p.name}” đã tính cho cả chuyến` : `“${p.name}” đã có trong ngày ${d}`);
    const row = rows.find((x) => x.key === `p:${p.id}`);
    if (row) setDays(row, [...row.days, d], false);
    else onAdd(p, d);
  };
  const removeRow = (row: Pick<GridRow<Line>, "lines">) => {
    const keys = new Set(row.lines.map((l) => l.key));
    setLines((ls) => ls.filter((l) => !keys.has(l.key)));
  };
  /** Dịch vụ chưa chọn: bấm ô ngày / tick đầu dòng / chọn lựa chọn = thêm */
  const addGroup = (g: ProductGroup, d: number | null | "auto", p?: Product) => {
    if (!editable) return;
    const o = p ?? defaultOption(g, ctx.pax, ctx.vehicles).product;
    if (d !== "auto") return onAdd(o, d);
    // Tự gán ngày theo chương trình (nơi nghỉ đêm)
    const a = suggestDays(autoOf(o), days, lines);
    if (a.whole) return onAdd(o, null);
    if (!a.days.length) {
      // Không đoán được ngày: để "Chưa chọn", không gán bừa
      if (!["TRANSPORT", "JOIN_TOUR", "HOTEL", "CRUISE"].includes(o.category)) return onAdd(o, null);
      // Đi trong ngày từ nơi nghỉ (Hà Nội → Ninh Bình): ngày cùng miền đầu tiên sau ngày đến chưa có xe / tour
      const busy = new Set(lines.filter((l) => l.category === "TRANSPORT" || l.category === "JOIN_TOUR").flatMap((l) => (l.dayNo ? [l.dayNo] : [])));
      const trip = (o.category === "TRANSPORT" || o.category === "JOIN_TOUR") && o.region
        ? days.find((x) => x.dayNo > 1 && x.dayNo < n && !busy.has(x.dayNo) && cityOf(x.cityId)?.region === o.region)?.dayNo : undefined;
      return onAdd(o, trip ?? null);
    }
    setLines((ls) => [...ls, ...(isNightly(o) ? runs(a.days).map(([x, y]) => lineFor(o, x, y - x + 1, ls.length)) : a.days.map((x, i) => lineFor(o, x, o.category === "MEAL" ? mainMeals(days.find((d) => d.dayNo === x)) : undefined, ls.length + i)))]);
  };
  const skipOf = (s: string, d: number) => skips.find((x) => x.s === s && x.d === d);
  const setSkip = (s: string, d: number, on: boolean, text?: string) => {
    if (!onSkips) return;
    const rest = skips.filter((x) => !(x.s === s && x.d === d));
    onSkips(on ? [...rest, { s, d, note: text?.trim() || undefined, by: userName }] : rest);
    setGapOpen(null);
    setNote("");
  };
  const jumpGap = () => {
    const g = gaps[0];
    if (!g) return;
    if (g.noStay && onOpenDay) return onOpenDay(g.dayNo);
    setMode("cat");
    setClosed((s) => { const x = new Set(s); x.delete(g.section); return x; });
    requestAnimationFrame(() => document.getElementById(`tg-sec-${g.section}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const totalCols = 8;

  /** Hàng nhóm: chip "thiếu N2" / "không cần N2" — bấm để đánh dấu / bỏ đánh dấu không cần */
  /** Ngày tháng của ngày <n> ("18/02"); tour mẫu không có ngày đến → "" */
  const dm = (d: number) => {
    const x = !tourMode && startDate ? dayDate(startDate, d) : undefined;
    return x ? `${x.slice(8, 10)}/${x.slice(5, 7)}` : "";
  };
  /** Ngày tháng theo từng đoạn như rangeText: "27/12, 30/12" · "27–28/12" · "31/12 → 01/01" */
  const datesOf = (ds: number[]) => {
    if (!ds.length || !dm(1)) return "";
    return runs(ds).map(([a, b]) => {
      if (a === b) return dm(a);
      const x = dm(a), y = dm(b);
      return x.slice(3) === y.slice(3) ? `${x.slice(0, 2)}–${y}` : `${x} → ${y}`;
    }).join(", ");
  };
  const gapChip = (sec: string, c: Cover, d: number) => {
    const id = `${sec}:${d}`;
    const clickable = !!onSkips && editable;
    const sk = skipOf(sec, d);
    const chip = c === "gap"
      ? "rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100"
      : "rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground";
    return (
      <span key={d} className="relative" title={sk?.note ? `Không cần: ${sk.note}` : COVER_TITLE[c]}>
        {clickable ? (
          <button type="button" onClick={() => { setGapOpen(gapOpen === id ? null : id); setNote(sk?.note ?? ""); }} aria-label={`${c === "gap" ? "Thiếu" : "Không cần"} ${SECTION_SHORT[sec]} ngày ${d}`} className={chip}>
            {c === "gap" ? "thiếu" : "không cần"} ngày {d}{dm(d) && <span className="ml-1 opacity-70">{dm(d)}</span>}
          </button>
        ) : <span className={chip}>{c === "gap" ? "thiếu" : "không cần"} ngày {d}{dm(d) && <span className="ml-1 opacity-70">{dm(d)}</span>}</span>}
        {gapOpen === id && (
          <div role="dialog" aria-label={`Ngày ${d}`} className="absolute left-0 top-full z-40 mt-1 w-64 rounded-lg border bg-popover p-3 text-left text-sm font-normal shadow-lg">
            <div className="font-medium">{c === "gap" ? `Thiếu ${SECTION_SHORT[sec]} · Ngày ${d}${dm(d) ? ` ${dm(d)}` : ""}` : `Không cần ${SECTION_SHORT[sec]} · Ngày ${d}${dm(d) ? ` ${dm(d)}` : ""}`}</div>
            {c === "gap" ? (
              <>
                {sec === "hotel" && !dayCity(d) && onOpenDay && (
                  <div className="mt-1 text-xs text-muted-foreground">Chương trình chưa chọn nơi nghỉ đêm này. <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => onOpenDay(d)}>Chọn nơi nghỉ</button></div>
                )}
                <Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lý do (vd. khách tự túc)" className="mt-2 h-8" aria-label="Lý do không cần" onKeyDown={(e) => e.key === "Enter" && setSkip(sec, d, true, note)} />
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => setSkip(sec, d, true, note)}>Không cần</Button>
                  <Button size="sm" variant="ghost" onClick={() => setGapOpen(null)}>Đóng</Button>
                </div>
              </>
            ) : (
              <>
                <div className="mt-1 text-xs text-muted-foreground">{sk?.note || "không ghi lý do"}{sk?.by ? ` · ${sk.by}` : ""}</div>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSkip(sec, d, false)}>Bỏ đánh dấu</Button>
                  <Button size="sm" variant="ghost" onClick={() => setGapOpen(null)}>Đóng</Button>
                </div>
              </>
            )}
          </div>
        )}
      </span>
    );
  };

  /** Ngày lệch thành phố của dịch vụ (dịch vụ gắn thành phố, ngày đó không đi qua thành phố nào của dịch vụ) */
  const warnOf = (r: GridRow<Line>) => {
    const l = r.lines[0];
    const p = l.productId ? productsById.get(l.productId) : undefined;
    if (!p || r.whole) return undefined;
    const bad = offPlaceDays(autoOf(p), r.days, days);
    return bad.length ? `Ngày ${bad.join(", ")} không ở ${p.cityIds?.map((c) => cityName(c)).filter(Boolean).join(" / ") || (p.region ? REGION_LABEL[p.region] : "nơi của dịch vụ")}, xem lại` : undefined;
  };
  /** Ngày tự gán của dòng (dịch vụ danh mục); undefined = dòng tự nhập */
  const ruleOf = (r: GridRow<Line>): AutoDays | undefined => {
    const p = r.lines[0].productId ? productsById.get(r.lines[0].productId) : undefined;
    const own = new Set(r.lines.map((l) => l.key));
    return p ? suggestDays(autoOf(p), days, lines.filter((l) => !own.has(l.key))) : undefined;
  };
  /** Dòng phải có ngày mà chưa chọn */
  const undated = (r: GridRow<Line>) => r.whole && wholeKind(r.lines[0].category) === "dated";
  const autoTagOf = (r: GridRow<Line>) => {
    const l = r.lines[0], kind = wholeKind(l.category);
    if (r.whole && kind !== "daily") return undefined;
    if (r.whole) return l.times === fullTimes(l) ? "auto" as const : "manual" as const;
    const a = ruleOf(r);
    if (!a || (a.whole ? kind !== "daily" : !a.days.length)) return undefined;
    return sameAutoDays({ days: r.days, whole: r.whole }, a) ? "auto" as const : "manual" as const;
  };
  /** Ô Ngày: đã chọn bao nhiêu ngày / đêm / bữa ("3 ngày"), không phải ngày thứ mấy */
  const countText = (r: GridRow<Line>) => {
    const l = r.lines[0], num = (k: number) => k.toLocaleString("vi-VN");
    if (emptyRow === r.key || undated(r)) return "Chưa chọn";
    if (r.whole) return `${num(l.times)} ${wholeKind(l.category) === "once" ? "lần" : "ngày"}`;
    if (tripNights(l)) return `${tripNights(l)} đêm`;
    if (isNightly(l)) return `${r.days.length} đêm`;
    return `${num(r.lines.reduce((t, x) => t + (x.times || 1), 0))} ${l.category === "MEAL" ? "bữa" : "ngày"}`;
  };
  /** Chữ cạnh ô Ngày: những ngày nào */
  const whichDays = (r: GridRow<Line>) => {
    const l = r.lines[0];
    if (emptyRow === r.key) return "";
    if (!r.whole) return datesOf(r.days) || `Ngày ${rangeText(r.days)}`;
    return wholeKind(l.category) !== "daily" || l.times !== fullTimes(l) ? "" : byGuideDays(l) ? "có guide" : "cả tour";
  };
  /** Danh sách chọn ngày của ô × Ngày: nút nhanh + ngày theo chặng (chọn nhiều) */
  const daysPanel = (r: GridRow<Line>, need?: number[]) => {
    const l = r.lines[0];
    const nightly = isNightly(l);
    const tag = autoTagOf(r), rule = ruleOf(r), trip = tripNights(l) > 0, ticked = tickedDays(r), all = allDays(r), full = ticked.length === all.length;
    const noun = nightly ? "đêm" : "ngày", empty = emptyRow === r.key;
    const amount = r.lines.reduce((t, x) => t + lineAmount(x), 0);
    return (
      <div className="grid gap-2.5">
        <div className="overflow-hidden rounded-md border">
          {trip ? <div className="border-b bg-muted/40 px-2.5 py-1.5 text-xs font-medium">Ngày lên tàu</div> : (
            <button type="button" role="checkbox" aria-checked={full ? true : ticked.length ? "mixed" : false} disabled={!editable} onClick={() => pickDays(r, full ? [] : all)}
              className="flex w-full items-center gap-2.5 border-b bg-muted/40 px-2.5 py-1.5 text-left hover:bg-muted disabled:cursor-default">
              <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded border", ticked.length ? "border-primary bg-primary text-primary-foreground" : "bg-card")}>
                {full ? <Check className="size-3" /> : ticked.length > 0 && <Minus className="size-3" />}
              </span>
              <b className="text-xs">Tất cả</b><span className="text-xs text-muted-foreground">{all.length} {noun}</span>
            </button>
          )}
        <ul className="max-h-[min(24rem,55vh)] divide-y overflow-y-auto" aria-label={`Chọn ${nightly ? "đêm" : "ngày"}`}>
          {days.filter((d) => !nightly || d.dayNo < n).map((d) => {
            const on = ticked.includes(d.dayNo), meal = l.category === "MEAL" ? r.lines.find((x) => x.dayNo === d.dayNo) : undefined;
            const iso = !tourMode && startDate ? dayDate(startDate, d.dayNo) : undefined;
            const wd = iso ? WEEKDAY[new Date(`${iso}T00:00:00`).getDay()] : "";
            const cs = [d.cityId, ...(d.destCityIds ?? [])].filter((c): c is string => !!c);
            return (
              <li key={d.dayNo} className="flex">
                <button type="button" disabled={!editable} aria-pressed={on} aria-label={`${nightly ? "Đêm" : "Ngày"} ${d.dayNo}`} onClick={() => toggle(r, d.dayNo)}
                  className={cn("flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left hover:bg-muted/50 disabled:cursor-default",
                    on ? "bg-primary/[0.06]" : need?.includes(d.dayNo) && "bg-amber-50 dark:bg-amber-500/10")}>
                  <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : need?.includes(d.dayNo) ? "border-dashed border-amber-500 bg-card" : "bg-card")}>
                    {on && <Check className="size-3" />}
                  </span>
                  <b className="w-14 shrink-0 text-xs tabular-nums">Ngày {d.dayNo}</b>
                  {iso && <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">{wd} {iso.slice(8, 10)}/{iso.slice(5, 7)}</span>}
                  <span className="min-w-0 flex-1 truncate text-xs" title={d.title ?? ""}>{d.title || <span className="text-muted-foreground">—</span>}</span>
                  {cs.length > 0 && <span className={cn("max-w-32 shrink-0 truncate rounded-full px-1.5 py-0.5 text-[10px] font-medium", cityCls(cs[0]))}>{cs.map((c) => cityName(c)).filter(Boolean).join(" · ")}</span>}
                </button>
                {meal && on && (
                  <button type="button" disabled={!editable} aria-label={`Số bữa ngày ${d.dayNo}`} title="Bấm để đổi 1 / 2 / 3 bữa" onClick={() => patchLine(meal, { times: (meal.times || 1) >= 3 ? 1 : (meal.times || 1) + 1 })}
                    className="m-1 shrink-0 rounded-md border bg-card px-2 text-xs font-medium tabular-nums hover:bg-muted disabled:cursor-default">{(meal.times || 1).toLocaleString("vi-VN")} bữa</button>
                )}
              </li>
            );
          })}
        </ul>
        </div>
        <span className="border-t pt-2 text-xs">
          <b>{empty || undated(r) ? `Chưa chọn ${noun}` : r.whole ? (wholeKind(l.category) === "once" ? `Thu ${countText(r)}, không theo ngày` : countText(r)) : countText(r)}</b>
          {!empty && !r.whole && datesOf(r.days) && <span className="text-muted-foreground"> · {datesOf(r.days)}</span>}
          {!empty && <span className="text-muted-foreground"> · thành tiền {money(amount)}</span>}
          {!empty && tag && <> · <AutoTag v={tag} /></>}
          {editable && tag === "manual" && rule && <> · <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => { setEmptyRow(null); setDays(r, rule.days, rule.whole); }}>Về theo chương trình ({rule.whole ? (byGuideDays(l) ? "ngày có guide" : "cả tour") : rangeText(rule.days)})</button></>}
        </span>
      </div>
    );
  };
  const chosen = (r: GridRow<Line>, col: SectionCols, label?: string, combo?: { options: ProductGroup[]; elsewhere?: ProductGroup[] }, need?: number[]) => (
    <ChosenRow key={r.lines[0].productId ? r.key : `m:${r.lines[0].rowId ?? r.lines[0].key}`} row={r} col={col} group={roomGroupOf(r.lines[0])} productsById={productsById} editable={editable} ctx={ctx} catalogCost={catalogCost} priceOf={priceOf} catalogOf={catalogOf} dm={dm} tourMode={tourMode} nDays={n} onPatchLine={patchLine} noteOf={priceNote} label={label} combo={combo} need={need} change={changeOf(r)}
      ops={opsTag?.(r.lines[0])} warn={warnOf(r)} dates={whichDays(r)}
      days={
        // Bảo hiểm, eVisa: luôn thu 1 lần, không chọn ngày
        r.whole && ["INSURANCE", "EVISA"].includes(r.lines[0].category) ? <span className="flex h-7 items-center pl-1.5 text-xs font-medium">{countText(r)}</span> :
        <DaysCombo value={countText(r)} label={label ?? r.lines[0].name} warn={emptyRow === r.key || undated(r) || !!warnOf(r)}
          open={openRow === r.key} onOpenChange={(o) => { if (!o) closeDays(r); setOpenRow((k) => (o ? r.key : k === r.key ? null : k)); }}>
          {openRow === r.key && daysPanel(r, need)}
        </DaysCombo>
      }
      onOneTrip={() => oneTrip(r)} onGroup={(g) => setRoomGroup(r, g)}
      onPatch={(p) => patchRow(r, p)} onSwap={(p) => r.lines.forEach((l) => onSwap(l.key, p))} onRemove={() => removeRow(r)} />
  );
  const unchosen = (g: ProductGroup, col: SectionCols) => {
    const o = defaultOption(g, ctx.pax, ctx.vehicles), many = isVariantGroup(g);
    const costs = many ? g.options.flatMap((x) => priceOf(x.product, null) ?? []) : [];
    const c = many ? (costs.length ? Math.min(...costs) : undefined) : priceOf(o.product, null);
    const only = g.key.startsWith("var:") && !many; // tìm ra đúng 1 loại
    const choose = many && <RoomSelect group={g} noun="loại" optional disabled={!editable} priceOf={(p) => priceOf(p, null)} onPick={(p) => addGroup(g, "auto", p)} />;
    const cap = many ? "" : captionOf(o.product);
    const wide = !col.type || !many; // loại xe tự chọn khi tick, không cần ghi trước
    return (
      <tr key={g.key} className={cn("text-muted-foreground", M_ROW)}>
        <td className="border-b py-1 pl-3 text-center align-top max-sm:text-left"><input type="checkbox" checked={false} disabled={!editable} onChange={(e) => {
          if (!many) return addGroup(g, "auto");
          // Nhiều loại: tick = mở ô chọn loại
          const box = e.currentTarget.closest("tr")?.querySelector("select");
          box?.focus();
          try { box?.showPicker(); } catch { /* trình duyệt cũ: đã đưa con trỏ vào ô */ }
        }} aria-label={`Chọn ${only ? o.product.name : g.name}`} className="mt-1.5 block size-4 sm:mx-auto" /></td>
        <td colSpan={wide ? 2 : 1} className="border-b py-1 pr-3 pl-1 align-top text-foreground/80 max-sm:col-span-2">
          <div className="flex min-h-7 items-center gap-3 max-sm:flex-wrap max-sm:gap-y-1">
            <span className="min-w-0 flex-1 leading-tight">{only ? o.product.name : g.name}<NoteTip p={o.product} />{cap && <span className="ml-1.5 text-[11px] text-muted-foreground max-sm:ml-0 max-sm:block">{cap}</span>}</span>
            {many && !col.type && <div className="w-56 shrink-0 max-sm:w-full">{choose}</div>}
          </div></td>
        {!wide && <td className="border-b py-1 pr-3 align-top text-xs max-sm:order-1 max-sm:col-span-3 max-sm:col-start-2 max-sm:!pt-0">{choose}</td>}
        <td className="border-b max-sm:hidden" />
        <td className="border-b pr-2 text-right tabular-nums max-sm:hidden">{col.mid && o.product.km ? o.product.km.toLocaleString("vi-VN") : ""}</td>
        <td className="border-b max-sm:hidden" />
        <td className="border-b pr-1 text-right tabular-nums">{c === undefined ? "chưa có giá" : `${many ? "từ " : ""}${money(c)}`}</td>
        <td className="border-b max-sm:hidden" />
      </tr>
    );
  };
  /** Xe trong khu vực hạn chế xe (Sapa), như các dòng con dưới xe Hà Nội – Sapa của sheet: Thêm xe hoặc Không cần */
  const askTrips = carTrips.filter((t) => t.status !== "done");
  const carAnchor = askTrips.length ? rows.find((r) => entersZone(r.lines[0]))?.key : undefined;
  const addCar = (t: LocalTrip, p: Product) => setLines((ls) => [...ls, ...t.days.map((d, i) => lineFor(p, d, undefined, ls.length + i))]);
  const carRows = (r: GridRow<Line>, row: React.ReactNode) => (
    <SectionRows key={`cars-${r.key}`}>
      {row}
      <tr className={M_BLOCK}>
        <td className="border-b max-sm:!hidden" />
        <td colSpan={totalCols - 1} className="border-b py-1.5 pr-3 pl-1 max-sm:px-3">
          <div className="border-l-2 border-amber-500 pl-3">
            <div className="flex items-center text-xs font-medium">Xe trong {askTrips[0]?.area}<InfoTip>{askTrips[0]?.reason}. Chọn Thêm hoặc Không cần cho từng chuyến; loại xe và số xe tính theo số khách.</InfoTip></div>
            <ul>
              {askTrips.map((t) => {
                const g = localTripGroup(t, groups), p = g && defaultOption(g, ctx.pax, ctx.vehicles).product;
                const l = p && lineFor(p, t.days[0]), amount = l && l.unitCost > 0 ? lineAmount(l) * t.days.length : 0;
                return (
                  <li key={t.id} className={cn("flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-sm", t.status !== "open" && "text-muted-foreground")}>
                    <span className="w-full min-w-0 sm:w-72">{t.label}</span>
                    <span className="w-24 text-xs">Ngày {t.days.join(", ")}</span>
                    {t.status === "skip" ? <span className="text-xs">Không cần</span> : t.status === "open" ? <span className="text-xs font-medium text-amber-800 dark:text-amber-200">Chưa có xe</span> : null}
                    {editable && (
                      <span className="ml-auto flex gap-1.5">
                        {t.status === "skip" ? (
                          onSkips && <Button type="button" size="sm" variant="ghost" className="h-7" aria-label={`Bỏ đánh dấu không cần: ${t.label}`} onClick={() => onSkips(skips.filter((x) => x.s !== t.id))}>Bỏ đánh dấu</Button>
                        ) : (
                          <>
                            {p ? <Button type="button" size="sm" variant="outline" className="h-7" aria-label={`Thêm xe: ${t.label}`} onClick={() => addCar(t, p)}><Plus /> Thêm{amount ? ` ${money(amount)}` : ""}</Button> : <span className="self-center text-xs">Danh mục chưa có xe</span>}
                            {t.status === "open" && onSkips && <Button type="button" size="sm" variant="ghost" className="h-7" aria-label={`Không cần xe: ${t.label}`} onClick={() => onSkips([...skips.filter((x) => x.s !== t.id), { s: t.id, d: t.days[0], by: userName }])}>Không cần</Button>}
                          </>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </td>
      </tr>
    </SectionRows>
  );
  /** Tàu ngủ đêm chưa chọn: 1 dòng / miền */
  const cruiseSlot = (r: Region) => (
    <tr key={`cruise-${r}`} className={cn("text-muted-foreground", M_BLOCK)}>
      <td className="border-b max-sm:!hidden" />
      <td colSpan={2} className="border-b py-1 pr-3 pl-1 align-top max-sm:px-3 max-sm:py-2">
        <OptionCombo ariaLabel={`Chọn tàu ngủ đêm ${REGION_LABEL[r]}`} noun="loại" disabled={!editable} options={cruises.filter((g) => g.region === r)} elsewhere={cruises.filter((g) => g.region !== r)}
          placeholder={`${REGION_LABEL[r]}: gõ tìm tàu (${cruises.filter((g) => g.region === r).length})…`} priceOf={(p) => priceOf(p, null)}
          onPick={(p) => { const g = groupByProduct.get(p.id); if (g) addGroup(g, "auto", p); }} onPickGroup={addCruiseGroup} />
      </td>
      <td colSpan={5} className="border-b max-sm:!hidden" />
    </tr>
  );
  const areaRow = (label: string, key: string) => (
    <tr key={`a-${key}`} className={M_BLOCK}>
      <td colSpan={totalCols} className="border-b pt-1.5 pb-0.5 pl-3 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{label}</td>
    </tr>
  );

  /** Đang tìm: nhóm có kết quả khớp → đoán nhóm cho dòng tự nhập (chỉ khớp 1 nhóm thì lấy nhóm đó, không thì nhóm Khác) */
  const foundSecs = searching
    ? COL_SECTIONS.filter((s) => groups.some((g) => s.cats.includes(g.category) && hit(g)) || rows.some((r) => s.cats.includes(r.lines[0].category) && matchSearch(q, r.lines[0].name)))
    : [];
  const manualTo = COL_SECTIONS.find((s) => s.key === (manualSec || (foundSecs.length === 1 ? foundSecs[0].key : "other")))!;
  const addSearched = () => {
    const id = onAddManual(manualTo.add, q.trim().slice(0, 140));
    setManualSec(manualTo.key);
    setClosed((s) => new Set([...s].filter((k) => k !== manualTo.key)));
    setAddedRows((s) => new Set(s).add(id));
  };

  /** Cuối bảng (cả 2 kiểu xem): nửa phòng của khách phòng đơn + tổng vốn */
  const totalFoot = (cols: number) => (
    <tfoot className="max-sm:block">
      {summary?.single && (
        <tr className="text-sm text-muted-foreground max-sm:flex max-sm:justify-between">
          <td colSpan={cols - 1} className="border-b py-2 pl-3 max-sm:border-0">Phòng đơn × {summary.single.guests} (nửa phòng còn lại)</td>
          <td className="border-b py-2 pr-3 text-right tabular-nums max-sm:border-0">{money(summary.single.cost)}</td>
        </tr>
      )}
      <tr className="max-sm:flex max-sm:justify-between">
        <td colSpan={cols - 1} className="bg-card py-3 pl-3 font-semibold">Tổng vốn · {ctx.pax} khách</td>
        <td className="py-3 pr-3 text-right font-semibold tabular-nums">{money(lines.reduce((t, l) => t + lineAmount(l), summary?.single?.cost ?? 0))}</td>
      </tr>
    </tfoot>
  );

  const byCategory = (
    <table className="w-full table-fixed border-separate border-spacing-0 text-sm max-sm:block sm:min-w-[68rem]">
      <colgroup className="max-sm:hidden"><col className="w-9" /><col /><col className="w-56" /><col className="w-52" /><col className="w-24" /><col className="w-24" /><col className="w-32" /><col className="w-32" /></colgroup>
      <tbody className="max-sm:block">
        {changesOnly && booking && booking.removed.length > 0 && (
          <tr className={M_BLOCK}>
            <td colSpan={totalCols} className="border-b bg-rose-50 py-2 pl-3 text-sm text-rose-900">
              <span><b>Cần huỷ:</b> {booking.removed.join(" · ")}</span>
            </td>
          </tr>
        )}
        {COL_SECTIONS.map((sec) => {
          const secRows = rows.filter((r) => sec.cats.includes(r.lines[0].category));
          const isHotel = sec.key === "hotel";
          /** Tour ghép, tàu: độ phủ theo ngày hiện ở nhóm Xe (cùng nhóm vận chuyển) */
          const covOf = cov[sec.key] ?? [];
          // Khách sạn: 1 dòng / thành phố nghỉ đêm
          const hotelRows = isHotel ? secRows.filter((r) => r.lines[0].category === "HOTEL") : [];
          const cityOfRow = (r: GridRow<Line>) => rowCity(r.days, dayCity);
          const slots = isHotel ? nightCities.map((c) => ({ c, rows: hotelRows.filter((r) => cityOfRow(r) === c) })) : [];
          const loose = isHotel && !searching ? secRows.filter((r) => !hotelRows.includes(r) || !nightCities.includes(cityOfRow(r) ?? "")) : secRows;
          const pool = isHotel ? [] : groups.filter((g) => sec.cats.includes(g.category) && g.category !== "CRUISE").flatMap((g) => {
            if (!isVariantGroup(g) || !searching) return usedGroups.has(g.key) ? [] : [g];
            // Đang tìm: chỉ các loại khớp chưa dùng (thêm được loại thứ 2 của cùng dịch vụ)
            const left = g.options.filter((o) => !usedIds.has(o.product.id)), fit = left.filter((o) => matchSearch(q, o.product.name));
            return fit.length ? [{ ...g, options: fit }] : [];
          });
          // Gõ tìm: mọi miền, kể cả dịch vụ không hiện sẵn; không gõ: miền đang bật
          const inView = searching ? pool.filter(hit) : all ? pool.filter((g) => !g.region || regionOn(g.region)) : [];
          const others = inView.filter((g) => searching || !isHidden(g));
          const hasGap = covOf.some((c) => c === "gap");
          if (!all && secRows.length === 0 && !hasGap && !(isHotel && slots.length)) return null;
          const shown = searching ? loose.filter((r) => matchSearch(q, r.lines[0].name) || addedRows.has(r.lines[0].rowId ?? "")) : loose;
          if (searching && !shown.length && !others.length) return null;
          const total = secRows.reduce((t, r) => t + r.lines.reduce((s, l) => s + lineAmount(l), 0), 0);
          const isOpen = !closed.has(sec.key);
          // Chia theo vùng, trong vùng xếp theo thứ tự của sheet (đã chọn hay chưa cũng ở đúng chỗ)
          type Item = { area: ReturnType<typeof areaOf>; sort: number; node: React.ReactNode };
          const groupOf = (r: GridRow<Line>) => roomGroupOf(r.lines[0]);
          const LAST = 1e9;
          const items: Item[] = [
            ...shown.map((r) => {
              const g = groupOf(r);
              const cruise = r.lines[0].category === "CRUISE" && !!g;
              if (isHotel && g) return { area: areaOf(g), sort: LAST, node: chosen(r, sec, cityName(cityOfRow(r) ?? "") ?? "Chưa rõ thành phố", { options: hotels }) };
              return { area: areaOf(g), sort: (g && quoteSortOf(g.options)) ?? LAST, node: cruise ? chosen(r, sec, undefined, { options: cruises }) : r.key === carAnchor ? carRows(r, chosen(r, sec)) : chosen(r, sec) };
            }),
            ...others.map((g) => ({ area: areaOf(g), sort: quoteSortOf(g.options) ?? LAST, node: unchosen(g, sec) })),
            // Tàu ngủ đêm: 1 dòng / miền, gõ để tìm tàu + cabin
            ...(sec.cats.includes("CRUISE") && all && !searching
              ? REGIONS.filter((x) => regionOn(x) && cruises.some((g) => g.region === x) && !loose.some((r) => groupOf(r)?.region === x))
                .map((x) => ({ area: { key: `r:${x}`, label: REGION_LABEL[x], order: REGIONS.indexOf(x) }, sort: LAST + 1, node: cruiseSlot(x) }))
              : []),
          ].sort((x, y) => x.sort - y.sort);
          const areas = [...new Map(items.map((x) => [x.area.key, x.area])).values()].sort((a, b) => a.order - b.order);
          const showAreas = !isHotel && sec.key !== "cruise" && areas.filter((a) => a.key.startsWith("r:")).length > 1;
          return (
            <SectionRows key={sec.key}>
              <tr id={`tg-sec-${sec.key}`} className="scroll-mt-48 text-xs text-muted-foreground max-sm:grid max-sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
                {(() => {
                  const th = cn("border-b bg-[color-mix(in_oklab,var(--muted)_60%,var(--card))] py-1 font-medium", "sticky z-10", full ? "top-0" : "xl:top-[9.25rem]");
                  return (
                    <>
                      <th className={cn(th, "pl-1")}>
                        <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Thu" : "Mở"} ${sec.title}`} onClick={() => setClosed((s) => { const x = new Set(s); if (x.has(sec.key)) x.delete(sec.key); else x.add(sec.key); return x; })} className="size-6">
                          {isOpen ? "▾" : "▸"}
                        </button>
                      </th>
                      <th colSpan={sec.type ? 1 : 2} className={cn(th, "pl-1 text-left text-sm font-semibold text-foreground")}>{sec.title}
                        {isOpen && editable && !searching && !sec.noAdd && <button type="button" aria-label={sec.addLabel} title={sec.addLabel} onClick={() => onAddManual(sec.add)} className="ml-3 inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs font-medium text-primary hover:bg-muted"><Plus className="size-3" />Tự nhập</button>}
                      </th>
                      {sec.type && <th className={cn(th, "pr-3 text-left max-sm:hidden")}>{sec.type}</th>}
                      <th colSpan={sec.mid ? 1 : 2} className={cn(th, "text-left max-sm:hidden")}>Ngày</th>
                      {sec.mid && <th className={cn(th, "pr-2 text-right max-sm:hidden")}>{sec.mid}</th>}
                      <th className={cn(th, "pr-2 text-right max-sm:hidden")}>{sec.qty}{sec.key === "hotel" && <InfoTip>{ROOM_INFO}</InfoTip>}</th>
                      <th className={cn(th, "pr-1 text-right max-sm:hidden")}>Đơn giá</th>
                      <th className={cn(th, "pr-3 text-right tabular-nums")}>{total ? <b className="text-sm font-semibold text-foreground">{money(total)}</b> : <span className="max-sm:hidden">Thành tiền</span>}</th>
                    </>
                  );
                })()}
              </tr>
              {covOf.some((c, i) => (c === "gap" || c === "skip") && i < n) && (
                <tr className={M_BLOCK}><td colSpan={totalCols} className="border-b py-1 pl-3"><span className="flex flex-wrap items-center gap-1.5">{covOf.map((c, i) => ((c === "gap" || c === "skip") && i < n ? gapChip(sec.key, c, i + 1) : null))}</span></td></tr>
              )}
              {isOpen && !searching && slots.map(({ c, rows: rs }) => {
                const { here: options, other } = hotelsAt(c);
                const label = cityName(c) ?? "";
                const need = cityNights(days, c);
                // Đêm ở thành phố này chưa có chỗ ngủ (khách sạn / du thuyền)
                const taken = new Set(lines.flatMap((l) => sleepNights(l, n)));
                const open = need.filter((d) => !taken.has(d));
                if (rs.length) return rs.map((r, i) => chosen(r, sec, label, { options, elsewhere: other }, i === 0 ? open : undefined));
                // Mọi đêm đã có du thuyền → "gồm"
                if (need.length && open.length === 0) {
                  return (
                    <tr key={`slot-${c}`} className={cn("text-muted-foreground", M_BLOCK)}>
                      <td colSpan={totalCols} className="border-b py-2 pl-3 text-xs"><span className="mr-2 text-sm text-foreground/80">Khách sạn {label}</span><span className="mr-1 rounded bg-muted px-1.5 py-0.5 font-medium">gồm</span>gồm trong du thuyền / tour</td>
                    </tr>
                  );
                }
                return (
                  <tr key={`slot-${c}`} className={cn("bg-amber-50/40 dark:bg-amber-500/5", M_BLOCK)}>
                    <td className="border-b max-sm:!hidden" />
                    <td colSpan={2} className="border-b py-1 pr-3 pl-1 align-top max-sm:border-0 max-sm:px-3 max-sm:pt-2">
                      <div className="flex items-center gap-2 max-sm:block"><span className="w-16 shrink-0 truncate text-xs text-muted-foreground max-sm:block" title={cityName(c)}>{cityName(c)}</span><div className="min-w-0 flex-1">
                      <OptionCombo ariaLabel={`Chọn khách sạn ở ${cityName(c)}`} missing disabled={!editable} options={options} elsewhere={other}
                        placeholder={options.length ? `Gõ tìm khách sạn (${options.length})…` : "Danh mục chưa có KS ở đây, gõ tìm…"}
                        priceOf={(p) => priceOf(p, need[0] ?? null, need.length)} onPick={(p) => addHotel(p, c)} onPickGroup={(g) => addManualHotel(c, g.name)} onManual={() => addManualHotel(c)} /></div></div>
                    </td>
                    <td className="border-b py-1 pr-2 text-xs font-medium text-amber-800 max-sm:px-3 max-sm:pt-0 dark:text-amber-200">{open.length} đêm <span className="font-normal">{datesOf(open) || `Ngày ${rangeText(open)}`}</span></td>
                    <td colSpan={3} className="border-b max-sm:!hidden" />
                    <td className="border-b pr-3 text-right text-xs text-amber-800 max-sm:!hidden dark:text-amber-200">chưa có</td>
                  </tr>
                );
              })}
              {isOpen && (showAreas
                ? areas.flatMap((a) => [areaRow(a.label, `${sec.key}-${a.key}`), ...items.filter((x) => x.area.key === a.key).map((x) => x.node)])
                : items.map((x) => x.node))}
            </SectionRows>
          );
        })}
        {searching && editable && (
          <tr className={M_BLOCK}>
            <td colSpan={totalCols} className="border-b px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {!foundSecs.length && <span className="text-muted-foreground">Không có dịch vụ nào khớp “{q.trim()}”.</span>}
                <span className="font-medium">Tự nhập vào nhóm</span>
                <select aria-label="Nhóm của dòng tự nhập" value={manualTo.key} onChange={(e) => setManualSec(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                  {COL_SECTIONS.filter((x) => !x.noAdd).map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
                </select>
                <Button type="button" variant="outline" size="sm" className="max-w-full" onClick={addSearched}><Plus /> <span className="truncate">Thêm “{q.trim()}”</span></Button>
              </div>
            </td>
          </tr>
        )}
      </tbody>
      {totalFoot(totalCols)}
    </table>
  );

  // ---------------- Gom theo ngày ----------------
  const byDay = (
    <table className="w-full border-separate border-spacing-0 text-sm max-sm:block sm:min-w-[52rem]">
      <thead className={cn("max-sm:hidden", full && "sticky top-0 z-20")}>
        <tr className="text-xs text-muted-foreground">
          <th className="w-8 border-b bg-card" />
          <th className="w-72 border-b bg-card py-2 pl-1 text-left font-medium">Hạng mục</th>
          <th className="min-w-56 border-b bg-card text-left font-medium">Dịch vụ</th>
          <th className="w-36 border-b bg-card text-left font-medium">Ngày khác</th>
          <th className="w-28 border-b bg-card pr-2 text-right font-medium">Số lượng</th>
          <th className="w-32 border-b bg-card pr-1 text-right font-medium">Đơn giá</th>
          <th className="w-28 border-b bg-card pr-3 text-right font-medium">Thành tiền</th>
        </tr>
      </thead>
      <tbody className="max-sm:block">
        {days.filter((day) => !onlyGaps || GRID_SECTIONS.some((s) => cov[s.key]?.[day.dayNo - 1] === "gap")).map((day) => {
          const d = day.dayNo;
          const date = !tourMode && startDate ? dayDate(startDate, d) : undefined;
          const dayRows = rows.filter((r) => r.days.includes(d));
          const dayGaps = GRID_SECTIONS.filter((s) => cov[s.key]?.[d - 1] === "gap");
          const dayCost = dayRows.reduce((t, r) => t + r.lines.filter((l) => lineDays(l, n).includes(d)).reduce((s, l) => s + (isNightly(l) ? l.unitCost * l.quantity : lineAmount(l)), 0), 0);
          const isOpen = dayView === "one" ? d === curDay : !closed.has(`d${d}`);
          const m = mealSet(day.meals);
          return (
            <SectionRows key={d}>
              <tr id={`tg-day-${d}`} className="scroll-mt-40 max-sm:grid max-sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
                <td className="border-b border-t-2 bg-primary/5 text-center">
                  <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Thu" : "Mở"} ngày ${d}`} onClick={() => {
                    if (dayView === "one") { setCurDay(isOpen ? 0 : d); return; }
                    setClosed((s) => { const x = new Set(s); if (x.has(`d${d}`)) x.delete(`d${d}`); else x.add(`d${d}`); return x; });
                  }} className="size-6 text-xs text-muted-foreground">{isOpen ? "▾" : "▸"}</button>
                </td>
                <td colSpan={5} className="border-b border-t-2 bg-primary/5 py-2 pl-1">
                  <span className="mr-2 rounded-md bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">Ngày {d}</span>
                  {date && <span className="mr-2 text-xs text-muted-foreground">{DOW[new Date(`${date}T00:00:00`).getDay()]} {date.slice(8, 10)}/{date.slice(5, 7)}</span>}
                  <b>{day.title || "—"}</b>
                  <span className="ml-2 inline-flex gap-0.5 align-middle">
                    {MEALS.map(([x, label]) => (
                      <button key={x} type="button" disabled={!editable || !onMeal} aria-pressed={m.has(x)} aria-label={`${label} ngày ${d}`} onClick={() => onMeal?.(d, x)}
                        className={cn("grid size-5 place-items-center rounded text-[10px] font-bold disabled:cursor-default", m.has(x) ? "bg-primary/15 text-primary" : "border border-dashed text-muted-foreground/40")}>{x}</button>
                    ))}
                  </span>
                  {day.cityId && <span className={cn("ml-2 rounded px-1.5 text-xs font-medium", cityCls(day.cityId))}>đêm {cityName(day.cityId)}</span>}
                  {isOpen ? (dayGaps.length > 0
                    ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-100">{dayGaps.length} thiếu</span>
                    : <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-900">đủ</span>) : (
                    <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                      {GRID_SECTIONS.map((sec) => {
                        const c = cov[sec.key]?.[d - 1];
                        if (!c || c === "none") return null;
                        return (
                          <span key={sec.key} className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold",
                            c === "ok" ? "bg-emerald-100 text-emerald-900" : c === "gap" ? "border border-dashed border-amber-500 bg-amber-50 text-amber-900" : "bg-muted text-muted-foreground")}>
                            {TAG_SHORT[sec.key]} {c === "ok" ? "✓" : c === "inc" ? "gồm" : c === "gap" ? "thiếu" : "không cần"}
                          </span>
                        );
                      })}
                    </span>
                  )}
                </td>
                <td className="border-b border-t-2 bg-primary/5 pr-3 text-right text-xs">vốn <b className="tabular-nums">{money(dayCost)}</b></td>
              </tr>
              {isOpen && GRID_SECTIONS.map((sec) => {
                const rs = dayRows.filter((r) => sec.cats.includes(r.lines[0].category));
                const c = cov[sec.key]?.[d - 1];
                const out: React.ReactNode[] = rs.map((r) => {
                  const l = r.lines.find((x) => lineDays(x, n).includes(d)) ?? r.lines[0];
                  const g = l.productId ? groupByProduct.get(l.productId) : undefined;
                  const p = l.productId ? productsById.get(l.productId) : undefined;
                  const others = r.days.filter((x) => x !== d);
                  const amt = isNightly(l) ? l.unitCost * l.quantity : lineAmount(l);
                  const ops = opsTag?.(l);
                  return (
                    <tr key={`${l.productId ? r.key : `m:${r.lines[0].rowId ?? r.lines[0].key}`}-${d}`} className={M_ROW}>
                      <td className="border-b text-center max-sm:text-left"><input type="checkbox" checked disabled={!editable} onChange={() => toggle(r, d)} aria-label={`Bỏ ${l.name} ngày ${d}`} className="size-4" /></td>
                      <td className="border-b py-1.5 pl-1 max-sm:col-span-2"><Tag s={sec.key} cat={l.category} />{sec.key === "hotel" && day.cityId ? `Khách sạn · ${cityName(day.cityId)}` : g?.name ?? l.name}</td>
                      <td className="border-b py-1 pr-3 text-xs max-sm:order-1 max-sm:col-span-3 max-sm:col-start-2">
                        {(() => {
                          const swap = (p: Product) => r.lines.forEach((x) => onSwap(x.key, p));
                          const rg = roomGroupOf(l);
                          if (rg && (l.category === "CRUISE" || l.category === "HOTEL")) {
                            const h = l.category === "CRUISE" || !day.cityId ? { here: l.category === "CRUISE" ? cruises : hotels, other: [] } : hotelsAt(day.cityId);
                            return (
                              <div className="grid gap-1 sm:grid-cols-2">
                                <OptionCombo ariaLabel={`${l.category === "CRUISE" ? "Tàu" : "Khách sạn"} ngày ${d}`} currentKey={rg.key} current={rg.name} placeholder="Chọn…"
                                  disabled={!editable} options={h.here} elsewhere={h.other} priceOf={(x) => priceOf(x, l.dayNo, l.times)} onPick={swap} onPickGroup={(x) => setRoomGroup(r, x)} />
                                <RoomSelect group={rg} value={l.productId} noun={l.category === "CRUISE" ? "loại cabin" : "hạng phòng"} disabled={!editable} priceOf={(x) => priceOf(x, l.dayNo, l.times)} onPick={swap} />
                              </div>
                            );
                          }
                          const opts = g ? g.options.map((o) => ({ p: o.product, label: o.label || g.name })) : [];
                          if (!l.productId && editable) {
                            const isRoom = l.category === "HOTEL" || l.category === "CRUISE";
                            const t = splitRoom(l.name);
                            const cruise = l.category === "CRUISE";
                            return isRoom ? (
                              <div className="grid gap-1 sm:grid-cols-2">
                                <TextCell label={cruise ? "Tên tàu" : "Tên khách sạn"} value={t.hotel} autoFocus={!l.name && !!l.rowId} missing={!t.hotel} onCommit={(v) => patchRow(r, { name: joinRoom(v, t.room) })} />
                                <TextCell label={cruise ? "Loại cabin" : "Hạng phòng"} value={t.room} onCommit={(v) => patchRow(r, { name: joinRoom(t.hotel, v) })} />
                              </div>
                            ) : <TextCell label="Tên dịch vụ" value={l.name} autoFocus={!l.name && !!l.rowId} missing={!l.name} onCommit={(name) => patchRow(r, { name })} />;
                          }
                          if (!l.productId || opts.length < 2) return <span className="text-sm text-foreground">{l.name}</span>;
                          return (
                            <select aria-label={`Dịch vụ ${l.name} ngày ${d}`} value={l.productId} disabled={!editable} onChange={(e) => { const o = opts.find((x) => x.p.id === e.target.value); if (o) r.lines.forEach((x) => onSwap(x.key, o.p)); }}
                              className="h-7 w-full rounded-md border bg-card px-1.5 text-xs font-medium disabled:opacity-70">
                              {!opts.some((o) => o.p.id === l.productId) && <option value={l.productId}>{l.name}</option>}
                              {opts.map((o) => <option key={o.p.id} value={o.p.id}>{o.label}</option>)}
                            </select>
                          );
                        })()}
                        {(() => { const cap = captionOf(p); return cap && !(g && p && optLabel(g, p).includes(cap)) ? <span className="block truncate text-[11px] text-muted-foreground">{cap}</span> : null; })()}
                        {ops && <span className={cn("mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium", OPS_CLS[ops.tone])}>{ops.label}</span>}
                      </td>
                      <td className="border-b max-sm:order-2 max-sm:col-start-2">{others.length > 0 && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary"><span className="sm:hidden">cả ngày </span>{rangeText(others)}</span>}</td>
                      <td data-label="Số lượng" className={cn("border-b py-1 pr-2 text-right tabular-nums max-sm:order-3 max-sm:col-start-3", M_LABEL)}><QtyCell l={l} ctx={ctx} editable={editable} unit={qtyUnit(l)} onPatch={(p) => patchLine(l, p)} /></td>
                      <td data-label="Đơn giá" className={cn("border-b py-1 pr-1 text-right tabular-nums max-sm:order-4 max-sm:col-start-4", M_LABEL)}><PriceCell lines={[l]} ctx={ctx} label={`Giá vốn ${l.name} ngày ${d}`} editable={editable} tourMode={tourMode} catalogOf={catalogOf} onPatch={(p) => patchLine(l, p)} /></td>
                      <td className="border-b pr-3 text-right font-medium tabular-nums max-sm:col-start-4 max-sm:row-start-1">{money(amt)}</td>
                    </tr>
                  );
                });
                if (c === "gap") {
                  const cityId = day.cityId;
                  const hotel = sec.key === "hotel" && !!cityId;
                  const region = dayCities(day).map((c) => cityOf(c)?.region);
                  const pool = rawGroups.filter((g) => sec.cats.includes(g.category)).sort((x, y) => (quoteSortOf(x.options) ?? 1e9) - (quoteSortOf(y.options) ?? 1e9));
                  const near = (g: ProductGroup) => !isHidden(g) && (!g.region || !region.some(Boolean) || region.includes(g.region));
                  /** Xe: chọn tuyến là đủ, loại xe theo số khách */
                  const one = (g: ProductGroup): ProductGroup => (g.category === "TRANSPORT" ? { ...g, options: [defaultOption(g, ctx.pax, ctx.vehicles)] } : g);
                  const { here: options, other } = hotel ? hotelsAt(cityId!) : { here: pool.filter(near).map(one), other: pool.filter((g) => !near(g)).map(one) };
                  out.push(
                    <tr key={`gap-${sec.key}-${d}`} className={cn("bg-amber-50/60 dark:bg-amber-500/5", M_ROW)}>
                      <td className="border-b" />
                      <td className="border-b py-1.5 pl-1 font-medium text-amber-900 max-sm:col-span-2 dark:text-amber-100"><Tag s={sec.key} />{`${SECTION_SHORT[sec.key][0].toUpperCase()}${SECTION_SHORT[sec.key].slice(1)}${cityId ? ` · ${cityName(cityId) ?? ""}` : sec.key === "hotel" ? " · chưa chọn nơi nghỉ" : ""}`}</td>
                      <td className="border-b py-1 pr-2 max-sm:order-1 max-sm:col-span-3 max-sm:col-start-2">
                        <OptionCombo ariaLabel={`Chọn ${SECTION_SHORT[sec.key]} ngày ${d}`} missing disabled={!editable} options={options} elsewhere={other} elsewhereLabel={hotel ? "nơi khác" : "khác"}
                          placeholder={options.length ? `Gõ tìm (${options.length})…` : "Danh mục chưa có, gõ tìm…"} priceOf={(x) => priceOf(x, d)}
                          onPick={(x) => (hotel ? addHotel(x, cityId!) : pickForDay(x, d))} onPickGroup={(g) => (hotel ? addManualHotel(cityId!, g.name) : setLines((ls) => [...ls, manualLine(g.category, d, 1, ls.length, g.name)]))}
                          onManual={() => (hotel ? addManualHotel(cityId!) : setLines((ls) => [...ls, manualLine(sec.cats[0], d, 1, ls.length)]))} />
                      </td>
                      <td className="border-b">{onSkips && editable && <Button size="sm" variant="outline" className="h-7" onClick={() => setSkip(sec.key, d, true)}>Không cần</Button>}</td>
                      <td colSpan={3} className="border-b max-sm:hidden" />
                    </tr>,
                  );
                } else if ((c === "inc" || c === "skip") && rs.length === 0) {
                  const sk = skipOf(sec.key, d);
                  out.push(
                    <tr key={`inc-${sec.key}-${d}`} className={cn("text-muted-foreground", M_ROW)}>
                      <td className="border-b" />
                      <td className="border-b py-1 pl-1 max-sm:col-span-3"><Tag s={sec.key} />{SECTION_SHORT[sec.key][0].toUpperCase() + SECTION_SHORT[sec.key].slice(1)}</td>
                      <td colSpan={5} className="border-b text-xs max-sm:col-span-3 max-sm:col-start-2">
                        {c === "inc" ? <><span className="mr-1 rounded bg-muted px-1.5 py-0.5 font-medium">gồm</span>{sec.key === "meal" && m.has("B") && !m.has("L") && !m.has("D") ? "bữa sáng theo khách sạn" : "trong tour ghép / du thuyền"}</>
                          : <><span className="mr-1 rounded border px-1.5 py-0.5 font-medium">không cần</span>{sk?.note}{sk?.by ? ` · ${sk.by}` : ""}{onSkips && editable && <button type="button" onClick={() => setSkip(sec.key, d, false)} className="ml-2 font-medium text-primary underline-offset-2 hover:underline">Bỏ đánh dấu</button>}</>}
                      </td>
                    </tr>,
                  );
                }
                return out;
              })}
              {isOpen && editable && dayPicker && (
                <tr className={M_ROW}>
                  <td className="border-b" />
                  <td colSpan={6} className="border-b py-1 pl-1">{dayPicker(d, (p) => pickForDay(p, d))}</td>
                </tr>
              )}
            </SectionRows>
          );
        })}
        {rows.some((r) => r.whole) && (
          <SectionRows>
            <tr className={M_BLOCK}><td colSpan={7} className="border-b border-t-2 bg-muted/40 py-2 pl-3 font-semibold">Chung cả tour</td></tr>
            {rows.filter((r) => r.whole).map((r) => {
              const l = r.lines.find((x) => !x.dayNo) ?? r.lines[0];
              return (
                <tr key={`w-${r.key}`} className={M_ROW}>
                  <td className="border-b text-center max-sm:text-left"><input type="checkbox" checked disabled={!editable} onChange={() => removeRow({ lines: r.lines.filter((x) => !x.dayNo) })} aria-label={`Bỏ ${l.name}`} className="size-4" /></td>
                  <td className="border-b py-1.5 pl-1 max-sm:col-span-2"><Tag s={sectionOf(l.category)} />{l.name}</td>
                  <td className="border-b max-sm:hidden" />
                  <td className="border-b text-xs text-muted-foreground max-sm:order-1 max-sm:col-start-2">{undated(r) ? <span className="font-medium text-amber-700 dark:text-amber-300">chưa chọn ngày</span> : [countText(r), whichDays(r)].filter(Boolean).join(" · ")}</td>
                  <td data-label="Số lượng" className={cn("border-b py-1 pr-2 text-right tabular-nums max-sm:order-2 max-sm:col-start-3", M_LABEL)}><QtyCell l={l} ctx={ctx} editable={editable} unit={qtyUnit(l)} onPatch={(p) => patchLine(l, p)} /></td>
                  <td data-label="Đơn giá" className={cn("border-b py-1 pr-1 text-right tabular-nums max-sm:order-3 max-sm:col-start-4", M_LABEL)}><PriceCell lines={[l]} ctx={ctx} label={`Giá vốn ${l.name}`} editable={editable} tourMode={tourMode} catalogOf={catalogOf} onPatch={(p) => patchLine(l, p)} /></td>
                  <td className="border-b pr-3 text-right font-medium tabular-nums max-sm:col-start-4 max-sm:row-start-1">{money(lineAmount(l))}</td>
                </tr>
              );
            })}
          </SectionRows>
        )}
      </tbody>
      {totalFoot(7)}
    </table>
  );

  /** Gom theo ngày: dải ô ngày — bấm để mở ngày đó (ô thiếu viền vàng) */
  const dayStrip = mode === "day" && (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
      {days.map((d) => {
        const gap = GRID_SECTIONS.some((s) => cov[s.key]?.[d.dayNo - 1] === "gap");
        const on = dayView === "one" ? curDay === d.dayNo : false;
        return (
          <button key={d.dayNo} type="button" aria-pressed={on} onClick={() => { setCurDay(d.dayNo); if (dayView === "gaps" && !gap) setDayView("one"); if (dayView === "all") setDayView("one"); requestAnimationFrame(() => document.getElementById(`tg-day-${d.dayNo}`)?.scrollIntoView({ behavior: "smooth", block: "start" })); }}
            title={[dm(d.dayNo), d.title].filter(Boolean).join(" · ")}
            className={cn("grid min-w-11 place-items-center rounded-md border px-1.5 py-1 leading-tight", on ? "border-primary bg-primary/10 ring-1 ring-primary" : gap ? "border-dashed border-amber-500 bg-amber-50" : "hover:bg-muted")}>
            <b className="text-xs whitespace-nowrap">Ngày {d.dayNo}</b>
            <span className="text-[10px] text-muted-foreground">{d.cityId ? abbr(cityName(d.cityId)) : "–"}</span>
          </button>
        );
      })}
      <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><span className="size-3 rounded border border-primary bg-primary/10" /> đang mở <span className="ml-2 size-3 rounded border border-dashed border-amber-500 bg-amber-50" /> còn thiếu</span>
    </div>
  );
  /** Miền đang hiện dịch vụ chưa chọn; tắt miền không bỏ dòng đã chọn */
  const regionBar = mode === "cat" && all && (
    <div role="group" aria-label="Vùng" className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
      <span className="mr-1 text-xs text-muted-foreground">Vùng</span>
      {regionChips.map((r) => (
        <button key={r} type="button" aria-pressed={regionOn(r)} disabled={searching} onClick={() => setRegionSet((x) => ({ ...x, [r]: !regionOn(r) }))}
          className={cn("rounded-full border px-3 py-1 text-xs font-medium disabled:opacity-50", regionOn(r) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}>{REGION_LABEL[r]}</button>
      ))}
      <InfoTip>Tự bật theo nơi nghỉ đêm và dịch vụ đã chọn, bấm để bật / tắt. Tắt một vùng chỉ ẩn dịch vụ chưa chọn, dòng đã chọn vẫn giữ và vẫn tính tiền.</InfoTip>
      {searching && <span className="text-xs text-muted-foreground">đang tìm ở mọi vùng</span>}
    </div>
  );
  const nSel = useMemo(() => gridRows(lines, n).length, [lines, n]);
  const nChg = booking?.counts ? booking.counts.added + booking.counts.changed + booking.counts.removed : 0;
  const onlyBox = (k: "sel" | "chg", label: string, num: number) => (
    <label className={cn("inline-flex h-8 items-center gap-2 text-sm", num === 0 && only !== k ? "text-muted-foreground opacity-60" : "cursor-pointer")}>
      <input type="checkbox" className="size-4 accent-primary" checked={only === k} disabled={num === 0 && only !== k} onChange={(e) => { setOnly(e.target.checked ? k : null); if (e.target.checked) setQ(""); }} />
      {label} ({num})
    </label>
  );
  /** Đang lọc: nói rõ bảng chỉ hiện một phần + nút về cả danh mục (thay hàng Vùng) */
  const onlyBar = mode === "cat" && !all && (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b bg-gold/15 px-3 py-2 text-sm">
      <span>Đang lọc: <b>{only === "chg" ? `Thay đổi (${nChg})` : `Đã chọn (${nSel})`}</b></span>
      <Button variant="outline" size="sm" className="h-7" onClick={() => setOnly(null)}>Bỏ lọc</Button>
    </div>
  );
  const table = <>{onlyBar}{regionBar}{dayStrip}<div className={cn("overflow-x-auto", full ? "overflow-visible" : mode === "cat" && "xl:overflow-visible")}>{mode === "cat" ? byCategory : byDay}</div></>;

  const seg = (label: string, items: readonly (readonly [string, string])[], value: string, set: (v: string) => void) => (
    <div role="group" aria-label={label} className="flex rounded-lg bg-muted p-0.5 text-sm">
      {items.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => set(v)} className={cn("rounded-md px-3 py-1", value === v ? "bg-card font-medium shadow-sm" : "text-muted-foreground")}>{l}</button>
      ))}
    </div>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      {full && <Button variant="outline" size="sm" onClick={() => onFull(false)}><Minimize2 /> Thu nhỏ <kbd className="ml-1 rounded border px-1 text-[10px]">Esc</kbd></Button>}
      {full && <span className="font-semibold">{booking ? booking.title : title ? `${title} · Tính giá` : "Tính giá"}</span>}
      {full && saveState}
      {settings && (
        <button type="button" onClick={() => setSetOpen(!setOpen)} aria-expanded={setOpen}
          className={cn("inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-left text-sm", setOpen ? "border-primary bg-primary/5" : "hover:bg-muted")}>
          <Settings2 className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{full && setOpen ? "Cài đặt" : settingsLabel ?? "Cài đặt"}</span>
          <ChevronDown className={cn("size-4 shrink-0 transition-transform", setOpen && "rotate-180")} />
        </button>
      )}
      {!full && !settings && <h3 className="text-sm font-semibold">Dịch vụ</h3>}
      <InfoTip>Tick để chọn dịch vụ. Ô Ngày là số ngày đã chọn, bấm để chọn ngày. Ô viền vàng là số đã sửa tay, xoá trống để về số tự tính / giá danh mục. Chip vàng là ngày còn thiếu, bấm nếu không cần. Phím F phóng to.</InfoTip>
      {booking && (
        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", booking.sentLabel ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground")}>
          {booking.sentLabel ? `${booking.sentLabel}${booking.counts ? ` · ${booking.counts.added + booking.counts.changed + booking.counts.removed} thay đổi chưa gửi` : ""}` : "Chưa gửi điều hành"}
        </span>
      )}
      {tourMode && gaps.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">{gaps.length} chỗ cần dịch vụ · báo giá chép từ tour cũng thiếu</span>}
      <div className="flex-1" />
<Input aria-label="Tìm dịch vụ" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value) { setMode("cat"); setOnly(null); } }} placeholder="Tìm dịch vụ, tuyến xe, vé…" className="h-8 w-52" />
      {mode === "cat" && onlyBox("sel", "Đã chọn", nSel)}
      {mode === "cat" && booking?.counts && onlyBox("chg", "Thay đổi", nChg)}
      {seg("Gom hàng theo", [["cat", "Hạng mục"], ["day", "Ngày"]], mode, (v) => setMode(v as "cat" | "day"))}
      {mode === "day" && seg("Mở ngày", [["all", "Tất cả"], ["one", "1 ngày"], ["gaps", "Thiếu"]], dayView, (v) => { setDayView(v as "all" | "one" | "gaps"); setClosed(new Set()); })}
    </div>
  );

  const sum = summary;
  const bk = booking;
  /** Điện thoại: thanh đáy 1 dòng (giá / khách · lãi), chạm để mở thêm */
  const [footOpen, setFootOpen] = useState(false);
  const fold = footOpen ? undefined : "max-sm:hidden";
  const stat = (label: string, value: React.ReactNode, sub?: React.ReactNode, o: { title?: string; cls?: string } = {}) => (
    <span title={o.title} className={o.cls}>
      <span className="block text-[10px] uppercase opacity-70">{label}</span>
      <b className="tabular-nums">{value}</b>{sub && <span className="ml-1 text-xs tabular-nums opacity-80">{sub}</span>}
    </span>
  );
  const usd = (v: number) => `USD ${v.toLocaleString("en-US")}`;
  /** Lãi: đỏ khi lỗ, vàng khi % lãi land dưới mức tối thiểu của cỡ đoàn */
  const profitCls = !sum ? undefined : sum.profit < 0 ? "rounded bg-destructive px-1 text-white" : sum.marginLand < sum.minMargin ? "text-amber-300" : undefined;
  const pctText = sum?.markupPct == null ? "–" : `${sum.markupPct.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
  const footerBar = sum && (
    <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-1 bg-primary px-4 py-2 text-primary-foreground max-sm:gap-x-4 max-sm:px-3", !full && "sticky bottom-0 z-20 rounded-b-xl")}>
      {!sum.fromPrices && (
        <button type="button" onClick={() => setFootOpen(!footOpen)} aria-expanded={footOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left sm:hidden">
          {footOpen ? <ChevronDown className="size-4 shrink-0" /> : <ChevronUp className="size-4 shrink-0" />}
          <span className="truncate"><b className="tabular-nums">{sum.price.perPax}</b><span className="text-xs opacity-80 max-[430px]:hidden"> / {sum.price.child ? "người lớn" : "khách"}</span> · lãi <b className={cn("tabular-nums", profitCls)}>{pctText}</b></span>
        </button>
      )}
      {bk && bk.soldUsd > 0 && (
        <>
          {stat("Đã chốt / khách", usd(bk.soldUsd), undefined, { cls: fold })}
          {stat("Hiện tại / khách", usd(bk.curUsd), bk.curUsd !== bk.soldUsd && <span className={cn("font-semibold", bk.curUsd > bk.soldUsd ? "text-amber-300" : "text-emerald-300")}>{bk.curUsd > bk.soldUsd ? "+" : ""}{(bk.curUsd - bk.soldUsd).toLocaleString("en-US")}</span>, { cls: fold })}
        </>
      )}
      {bk?.counts && (
        <span className={fold}>
          <span className="block text-[10px] uppercase opacity-70">Thay đổi</span>
          <span className="flex gap-1 text-[11px] font-semibold">
            {bk.counts.changed > 0 && <span className="rounded-full bg-amber-300 px-2 text-amber-950">{bk.counts.changed} cần đổi</span>}
            {bk.counts.added > 0 && <span className="rounded-full bg-sky-200 px-2 text-sky-950">{bk.counts.added} mới</span>}
            {bk.counts.removed > 0 && <span className="rounded-full bg-rose-200 px-2 text-rose-950" title={bk.removed.join(", ")}>{bk.counts.removed} cần huỷ</span>}
            {bk.counts.changed + bk.counts.added + bk.counts.removed === 0 && <span className="opacity-80">không có</span>}
          </span>
        </span>
      )}
      {sum.fromPrices ? stat("Giá từ (USD / khách)", sum.fromPrices.map((t, i) => <span key={t.pax}>{i > 0 && " · "}{t.pax} khách <span className="text-amber-300">{t.usd.toLocaleString("en-US")}</span></span>)) : (
        <>
          {stat(`Tổng vốn · ${sum.pax} khách`, money(sum.cost), !!bk?.costDelta && `(${bk.costDelta > 0 ? "+" : "−"}${money(Math.abs(bk.costDelta))} so bản chính)`, { cls: fold })}
          {stat("Tổng bán", sum.price.total, sum.price.totalVnd, { cls: fold })}
          {stat("Lãi", <span className={profitCls}>{money(sum.profit)} · {pctText}</span>, undefined, { cls: fold, title: `Lãi trên vốn. Lãi land đặt ${sum.marginLand}% (= ${onPrice(sum.marginLand)} giá bán), mức chuẩn đoàn ${sum.pax} khách ${sum.minMargin}%` })}
          {!bk?.soldUsd && stat(sum.price.child ? "Giá người lớn" : "Giá / khách", sum.price.perPax, sum.parts ?? sum.price.perPaxVnd, { cls: "max-sm:hidden", title: sum.price.perPaxVnd })}
          {sum.price.child && stat("Giá trẻ em", sum.price.child, undefined, { cls: fold })}
        </>
      )}
      {tiers && (
        <button type="button" onClick={() => setPanel(panel === "tiers" ? null : "tiers")} aria-expanded={panel === "tiers"} className={cn("rounded-md border border-white/30 px-2.5 py-1 text-left hover:bg-white/10", panel === "tiers" && "bg-white/15", !sum.fromPrices && fold)}>
          <span className="block text-[10px] uppercase opacity-70">{sum.fromPrices ? "Cỡ nhóm" : "Theo cỡ nhóm"} {panel === "tiers" ? "▾" : "▴"}</span>
          <b className="tabular-nums">
            {sum.fromPrices ? "bảng giá từ" : sum.tiers.length === 0 ? "+ thêm cỡ nhóm" : sum.tiers.map((t, i) => <span key={t.pax}>{i > 0 && " · "}{t.pax} khách <span className="text-amber-300">{t.usd ? t.usd.toLocaleString("en-US") : "thiếu giá"}</span></span>)}
            {sum.tiers.some((t) => t.manual) && <span className="ml-1.5 rounded bg-amber-300 px-1 text-[10px] font-semibold text-amber-950">{sum.tiers.filter((t) => t.manual).length} sửa tay</span>}
          </b>
        </button>
      )}
      <span className="flex-1 max-sm:hidden" />
      {sum.warnings.length > 0 && (
        <button type="button" onClick={() => setPanel(panel === "warn" ? null : "warn")} aria-expanded={panel === "warn"} aria-label={`${sum.warnings.length} cảnh báo`} className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-sm hover:bg-white/25 max-sm:px-2">
          <AlertTriangle className="size-3.5" /> {sum.warnings.length}<span className="max-sm:hidden"> cảnh báo</span>
        </button>
      )}
      {gaps.length > 0 ? (
        <button type="button" onClick={jumpGap} className="max-w-md truncate rounded-full bg-amber-300 px-3 py-1 text-sm font-semibold text-amber-950 hover:bg-amber-200 max-sm:px-2" title={gapSummary(gaps)}>
          {gaps.length} <span className="sm:hidden">thiếu</span><span className="max-sm:hidden">chỗ thiếu · {gapSummary(gaps.slice(0, 1))}</span>
        </button>
      ) : (
        <span className={cn("rounded-full bg-white/15 px-3 py-1 text-sm", fold)}>{lines.length ? "Đủ dịch vụ" : "Chưa có dịch vụ"}</span>
      )}
      {bk?.onPush && bk.counts && bk.counts.added + bk.counts.changed + bk.counts.removed > 0 && (
        <Button size="sm" disabled={bk.pushing} className="bg-amber-300 font-semibold text-amber-950 hover:bg-amber-200" onClick={bk.onPush}><Send /> Gửi điều hành</Button>
      )}
      {footerExtra}
      {full && onSend && !bk?.counts && <Button size="sm" className="bg-amber-300 font-semibold text-amber-950 hover:bg-amber-200" onClick={onSend}><Send /> {sendLabel ?? "Gửi báo giá"}</Button>}
    </div>
  );
  const panelEl = panel && (
    <div className={cn("border-t bg-card px-3 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]", full ? "max-h-[45vh] overflow-auto" : "sticky bottom-14 z-20")}>
      {panel === "tiers" ? tiers : (
        <ul className="space-y-1.5">
          {sum?.warnings.map((w) => <li key={warnText(w)} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-100"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /><WarnBody w={w} /></li>)}
        </ul>
      )}
    </div>
  );

  if (full)
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="Tính giá toàn màn hình">
        <div className="bg-background">{toolbar}</div>
        <div className="min-h-0 flex-1 overflow-auto">
          {settings && setOpen && <div className="border-b bg-muted/20 px-3 pt-3 pb-1">{settings}<div className="text-right"><button type="button" onClick={() => setSetOpen(false)} className="text-xs text-muted-foreground hover:text-foreground">▴ Thu gọn</button></div></div>}
          {table}
        </div>
        {panelEl}
        {footerBar}
      </div>
    );
  return (
    <div className="rounded-xl border bg-card">
      {toolbar}
      {settings && setOpen && <div className="border-b bg-muted/20 px-3 pt-3 pb-1">{settings}<div className="text-right"><button type="button" onClick={() => setSetOpen(false)} className="text-xs text-muted-foreground hover:text-foreground">▴ Thu gọn</button></div></div>}
      {table}
      {panelEl}
      {footerBar}
    </div>
  );
}

/** "14,5%": % trên giá bán ứng với % lãi trên vốn */
const onPrice = (markup: number): string => `${marginFromMarkup(markup).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

function SectionRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function Tag({ s, cat }: { s: string; cat?: ProductCategory }) {
  const label = cat === "JOIN_TOUR" ? "Tour" : cat === "CRUISE" ? "Tàu" : TAG_SHORT[s] ?? "Khác";
  return <span className={cn("mr-2 inline-block w-9 rounded text-center text-[10px] font-bold", TAG_CLS[s] ?? TAG_CLS.misc)}>{label}</span>;
}

/** Tiêu đề cột riêng của từng nhóm (CATALOG.md): loại xe / hạng phòng · km / đêm / ngày · số xe / phòng / khách */
interface SectionCols { key: string; title: string; cats: ProductCategory[]; add: ProductCategory; addLabel: string; type?: string; mid?: "Km"; qty: string; /** Khoản tự ghi nằm ở nhóm Khác, nhóm này không có nút Tự nhập */ noAdd?: boolean }
const secOf = (key: string) => GRID_SECTIONS.find((s) => s.key === key)!;
const COL_SECTIONS: SectionCols[] = [
  { ...secOf("transport"), title: "Xe", cats: ["TRANSPORT"], type: "Loại xe", mid: "Km", qty: "Số xe" },
  { key: "join", title: "Tour ghép", cats: ["JOIN_TOUR"], add: "JOIN_TOUR", addLabel: "Tự nhập tour ghép", qty: "Số khách" },
  { key: "cruise", title: "Tàu ngủ đêm", cats: ["CRUISE"], add: "CRUISE", addLabel: "Tự nhập tàu", type: "Loại cabin", qty: "Số lượng" },
  { ...secOf("hotel"), type: "Hạng phòng", qty: "Số khách" },
  { ...secOf("guide"), qty: "Số guide" },
  { ...secOf("meal"), qty: "Số suất" },
  { ...secOf("ticket"), qty: "Số lượng" },
  { ...secOf("misc"), title: "Nước, bảo hiểm, eVisa, tips", cats: ["WATER", "INSURANCE", "EVISA", "TIPS"], qty: "Số lượng", noAdd: true },
  { ...secOf("flight"), qty: "Số khách" },
  { ...secOf("overseas"), qty: "Số lượng" },
  { key: "other", title: "Khác", cats: ["SURCHARGE"], add: "SURCHARGE", addLabel: "Tự nhập khoản khác", type: "Cách tính", qty: "Số lượng" },
];
/** Đơn vị của ô Số lượng: dịch vụ giá / ngày thì số lượng là guide, xe hoặc khách (số ngày ở cột riêng) */
const qtyUnit = (l: Line) => (byGuest(l) ? "khách" : l.unit === "DAY" ? (l.category === "GUIDE" ? "guide" : l.category === "TRANSPORT" ? "xe" : "khách") : unitShort(l));
/** Đơn vị ghi cạnh số lượng khi tiêu đề cột chưa nói đủ */
const unitTag = (col: SectionCols, l: Line) => (["ticket", "misc", "flight", "overseas"].includes(col.key) || (col.key === "transport" && l.unit !== "VEHICLE_TRIP") || ((col.key === "hotel" || col.key === "cruise") && (l.category === "CRUISE" || l.unit !== "ROOM_NIGHT")) ? qtyUnit(l) : "");

const ROOM_INFO = "Tính theo đầu người như Bảng tính giá: giá phòng ÷ 2 × số đêm × số khách. Trẻ em ngủ chung không tính. Khách ở một mình ghi ở ô Khách ở phòng đơn. Phiếu điều tour tự đổi ra đủ số phòng.";

const CELL = "h-7 rounded-md border bg-transparent px-1 text-right tabular-nums disabled:opacity-70";
const CELL_MAN = "border-amber-500 bg-amber-50 dark:bg-amber-500/10";
const NOTE = "block text-[10px] font-medium text-amber-700 dark:text-amber-300";

/**
 * Điện thoại: mỗi hàng của bảng thành 1 thẻ — tên + thành tiền ở trên, ngày và số đêm × số lượng × đơn giá ở dưới (không phải kéo ngang).
 * Từ 640px là bảng như thường.
 */
const M_ROW = "max-sm:grid max-sm:grid-cols-[1.75rem_repeat(3,minmax(0,1fr))] max-sm:gap-x-2 max-sm:border-b max-sm:px-3 max-sm:py-2 max-sm:[&>td]:border-0 max-sm:[&>td]:px-0 max-sm:[&>td]:py-1";
const M_BLOCK = "max-sm:block max-sm:[&>td]:block";
/** Nhãn cột hiện ngay trên ô khi ở dạng thẻ */
const M_LABEL = "max-sm:text-left max-sm:before:block max-sm:before:text-[10px] max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]";

type Patch = (p: RowPatch) => void;

/** Giá phòng / cabin đôi: phần của 1 khách, để thấy thành tiền tính theo đầu người */
function shareText(l: Line, ctx: AutoCtx): string {
  const share = guestsPerUnit(l, ctx);
  return share > 1 && l.unitCost > 0 ? `÷ ${share} = ${money(l.unitCost / share)} / khách` : "";
}

/**
 * Ô đơn giá của 1 hay nhiều dòng đang cùng giá. Viền vàng = sales sửa tay (không đổi theo ngày / số khách);
 * khác giá danh mục thì hiện giá danh mục kèm nút lấy lại. Tour mẫu luôn tính theo danh mục nên dịch vụ có giá danh mục chỉ xem.
 */
function PriceCell({ lines, ctx, label, editable, tourMode, catalogOf, onPatch, shareAside, children }: {
  /** Phần của 1 khách đã ghi ở cột bên cạnh (máy tính) để hàng không cao hơn hàng khác */
  shareAside?: boolean;
  lines: Line[]; ctx: AutoCtx; label: string; editable: boolean; tourMode?: boolean; catalogOf: CostOf; onPatch: Patch; children?: React.ReactNode;
}) {
  const l = lines[0];
  const cats = lines.map((x) => catalogOf(x));
  const off = lines.some((x, i) => cats[i] !== undefined && cats[i] !== x.unitCost);
  const manual = lines.some((x) => x.costManual);
  const share = shareText(l, ctx);
  const perGuest = share && <span className={cn("block text-[10px] text-muted-foreground", shareAside && "sm:hidden")}>{share}</span>;
  if (!editable || (tourMode && cats.every((c) => c !== undefined))) return <>{l.unitCost ? money(l.unitCost) : "–"}{perGuest}</>;
  const set = (v: number | null) => onPatch((x) => { const c = catalogOf(x); return v === null || v === c ? { unitCost: c ?? 0, costManual: false } : { unitCost: v, costManual: !!x.productId }; });
  return (
    <>
      <span className="inline-flex items-center gap-0.5"><MoneyCell value={l.unitCost} onChange={set} label={label} manual={manual} />{children}</span>
      {perGuest}
      {off && (
        <span className={NOTE} title={manual ? "Giá đã sửa tay" : "Danh mục đã đổi giá sau khi soạn"}>
          {manual ? "danh mục" : "danh mục nay"} {cats.every((c) => c === cats[0]) ? money(cats[0]!) : "theo ngày"} · <button type="button" className="underline underline-offset-2" onClick={() => set(null)}>dùng</button>
        </span>
      )}
    </>
  );
}

/** Ô số lượng: viền vàng = sửa tay, xoá trống để về số tự tính. Phòng / cabin đôi hiện và nhập theo số khách */
function QtyCell({ l, ctx, editable, unit, onPatch }: { l: Line; ctx: AutoCtx; editable: boolean; unit?: string; onPatch: Patch }) {
  const auto = autoQty(l, ctx).quantity, per = guestsPerUnit(l, ctx), guests = byGuest(l);
  return (
    <>
      <span className="inline-flex items-center justify-end gap-1">
        <NumCell value={l.quantity * per} label={`${guests ? "Số khách" : "Số lượng"} ${l.name}`} disabled={!editable} decimal={!guests} max={10_000} manual={l.quantity !== auto} onChange={(v) => onPatch({ quantity: v === null ? auto : v / per })} />
        {unit && <span className="text-[10px] text-muted-foreground">{unit}</span>}
      </span>
      {l.quantity !== auto ? <span className={NOTE} title="Đã sửa tay, không đổi theo số khách. Xoá trống ô để về số tự tính.">tự tính {(auto * per).toLocaleString("vi-VN")}</span>
        : guests && per === 1 && <span className="block text-[10px] text-muted-foreground" title="Đi 1 khách: tính đủ giá phòng, không có phụ thu phòng đơn.">đủ phòng</span>}
    </>
  );
}

/** Các ngày khác giá / khác số lượng: xem và sửa từng ngày, hoặc đặt một giá cho mọi ngày */
function ByDayCell({ row, text, editable, tourMode, ctx, dm, nDays, catalogOf, onPatch, onPatchLine }: {
  row: GridRow<Line>; text: string; editable: boolean; tourMode?: boolean; ctx: AutoCtx; dm: (d: number) => string; nDays: number; catalogOf: CostOf; onPatch: Patch; onPatchLine: (l: Line, p: RowPatch) => void;
}) {
  const name = row.lines[0].name;
  const nightly = isNightly(row.lines[0]);
  const at = (l: Line) => { const ds = lineDays(l, nDays); return ds.length ? { no: rangeText(ds), date: [dm(ds[0]), ds.length > 1 ? dm(ds.at(-1)!) : ""].filter(Boolean).join(" – ") } : { no: "Cả tour", date: "" }; };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Giá và số lượng từng ngày ${name}`} className="inline-flex min-h-7 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-right text-xs leading-tight font-medium hover:bg-muted">{text}<ChevronDown className="size-3.5 shrink-0 opacity-60" /></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[26rem] max-w-[calc(100vw-2rem)] p-3 text-sm">
        <div className="mb-2 font-medium">{name}</div>
        <table className="w-full tabular-nums">
          <thead className="text-xs text-muted-foreground"><tr><th className="pb-1 text-left font-medium">{nightly ? "Đêm" : "Ngày"}</th><th className="pb-1 text-right font-medium">{nightly ? "Số khách" : "Số lượng"}</th><th className="pb-1 text-right font-medium">Đơn giá</th><th className="pb-1 text-right font-medium">Thành tiền</th></tr></thead>
          <tbody>
            {row.lines.map((l) => (
              <tr key={l.key} className="border-t align-top">
                <td className="py-1.5">{at(l).no}<span className="block text-[11px] text-muted-foreground">{at(l).date}</span></td>
                <td className="py-1.5 text-right"><QtyCell l={l} ctx={ctx} editable={editable} onPatch={(p) => onPatchLine(l, p)} /></td>
                <td className="py-1.5 text-right"><PriceCell lines={[l]} ctx={ctx} label={`Giá vốn ${name} ngày ${at(l).no}`} editable={editable} tourMode={tourMode} catalogOf={catalogOf} onPatch={(p) => onPatchLine(l, p)} /></td>
                <td className="py-1.5 text-right font-medium">{money(lineAmount(l))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && !tourMode && (
          <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2 text-xs">
            <span>Một giá cho mọi {nightly ? "đêm" : "ngày"}</span>
            <MoneyCell value={0} label={`Một giá cho mọi ngày ${name}`} onChange={(v) => { if (v) onPatch((x) => ({ unitCost: v, costManual: !!x.productId && v !== catalogOf(x) })); }} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ChosenRow({
  catalogCost, priceOf, catalogOf, dm, nDays, tourMode, onPatchLine, noteOf, col, group: g, onOneTrip, onGroup,
  row, productsById, editable, ctx, label, combo, ops, onPatch, onSwap, onRemove, need, change, days, warn, dates,
}: {
  col: SectionCols;
  noteOf?: PriceNoteOf;
  /** Tuyến xe / khách sạn / tàu / dịch vụ của dòng */
  group?: ProductGroup;
  /** Tàu trọn chuyến tính nhiều chuyến → về 1 chuyến */
  onOneTrip: () => void;
  /** Đổi khách sạn / tàu (chưa chọn hạng phòng) */
  onGroup: (g: ProductGroup) => void;
  /** "18/02 → 20/02" */
  dates?: string;
  /** Ô Ngày (số đếm, bấm để chọn ngày) */
  days: React.ReactNode;
  onRemove: () => void;
  /** Ngày lệch thành phố của dịch vụ */
  warn?: string;
  /** Booking: mới / đổi so với bản đã gửi điều hành */
  change?: "NEW" | "CHANGED";
  row: GridRow<Line>;
  productsById: Map<string, Product>;
  editable: boolean;
  ctx: AutoCtx;
  /** Chữ nhỏ trên ô khách sạn (thành phố) */
  label?: string;
  /** Khách sạn / tàu: ô gõ tìm để đổi */
  combo?: { options: ProductGroup[]; elsewhere?: ProductGroup[] };
  ops?: OpsTag;
  /** Đêm thành phố này chưa có chỗ ngủ */
  need?: number[];
  onPatch: Patch;
  onPatchLine: (l: Line, p: RowPatch) => void;
  onSwap: (p: Product) => void;
  catalogCost?: CatalogCostCtx;
  catalogOf: CostOf;
  /** "18/02" của ngày thứ n */
  dm: (d: number) => string;
  nDays: number;
  tourMode?: boolean;
  priceOf?: (p: Pick<Product, "id" | "unit">, dayNo: number | null | undefined, nights?: number) => number | undefined;
}) {
  const l = row.lines[0];
  const p = l.productId ? productsById.get(l.productId) : undefined;
  const amount = row.lines.reduce((t, x) => t + lineAmount(x), 0);
  const notes = noteOf ? row.lines.map(noteOf) : [];
  const note = (k: "noTet" | "oldYear" | "tariff" | "noVat" | "holiday") => notes.find((x) => x?.[k]);
  const noteText = [note("noTet") && "chưa có giá Tết", note("oldYear") && `giá ${note("oldYear")!.oldYear}`, note("tariff") && "giá nhà xe", note("noVat") && "chưa VAT"].filter(Boolean).join(" · ");
  // Đón ngày thường, tiễn đúng lễ: chỉ ngày lễ mới cộng
  const holiday = note("holiday")?.holiday, holidayDays = row.lines.flatMap((x, i) => (notes[i]?.holiday && x.dayNo ? [dm(x.dayNo)] : []));
  const same = <K extends keyof QuoteLine>(k: K) => row.lines.every((x) => x[k] === l[k]);
  const nightly = isNightly(l);
  const price = (x: Product) => priceOf?.(x, l.dayNo, nightly ? l.times : undefined);
  const caption = captionOf(p);
  const rooms = combo && g;
  const noun = l.category === "CRUISE" ? "loại cabin" : "hạng phòng";
  // Xe: "Tự chọn" theo số khách, đổi tay thì giữ nguyên
  const pick = l.category === "TRANSPORT" && l.productId && g ? suggestedOption(g, ctx.pax, ctx.vehicles) : undefined;
  const vehicle = l.category === "TRANSPORT" && l.productId && g && g.options.length > 1;
  const byHand = !!pick && pick.product.id !== l.productId;
  // Khách sạn / tàu nhập tay: 2 ô tên + hạng phòng, lưu chung trong tên dòng
  const room = !l.productId && (l.category === "HOTEL" || l.category === "CRUISE");
  const typed = splitRoom(l.name);
  /** Dịch vụ nhiều loại: ô chọn loại như sheet */
  const variant = !!g && isVariantGroup(g) && !!l.productId && <RoomSelect group={g} value={l.productId} noun="loại" disabled={!editable} priceOf={price} onPick={onSwap} />;
  const type = !col.type ? null : col.key === "other" ? (
    editable && !l.productId ? (
      <select aria-label={`Cách tính ${l.name || "khoản khác"}`} value={l.unit === "PAX" ? "PAX" : "ITEM"} className="h-7 w-full rounded-md border bg-card px-1.5 text-xs font-medium"
        onChange={(e) => { const unit = e.target.value as Unit; onPatch({ unit, quantity: autoQty({ category: l.category, unit, perPax: null }, ctx).quantity }); }}>
        <option value="ITEM">Cả đoàn</option><option value="PAX">Theo khách</option>
      </select>
    ) : <span className="text-xs">{l.unit === "PAX" ? "Theo khách" : "Cả đoàn"}</span>
  ) : room && !rooms ? (
    editable ? <TextCell label={l.category === "CRUISE" ? "Loại cabin" : "Hạng phòng"} value={typed.room} onCommit={(v) => onPatch({ name: joinRoom(typed.hotel, v) })} /> : <span className="text-xs">{typed.room}</span>
  ) : rooms ? (
    <RoomSelect group={g} value={l.productId} noun={noun} disabled={!editable} priceOf={price} onPick={onSwap} />
  ) : variant ? variant : vehicle ? (
    <select aria-label={`Loại xe ${g.name}`} value={pick && !byHand ? "" : l.productId!} disabled={!editable}
      onChange={(e) => { const o = e.target.value ? g.options.find((x) => x.product.id === e.target.value) : pick; if (o) onSwap(o.product); }}
      className={cn("h-7 w-full rounded-md border bg-card px-1.5 text-xs font-medium disabled:opacity-70", byHand && CELL_MAN)}>
      {pick && <option value="">Tự chọn: {pick.label || pick.product.vehicle}</option>}
      {!g.options.some((o) => o.product.id === l.productId) && <option value={l.productId!}>{l.name}</option>}
      {g.options.map((o) => <option key={o.product.id} value={o.product.id}>{o.label || g.name}{price(o.product) === undefined ? " (chưa có giá)" : ""}</option>)}
    </select>
  ) : <span className="text-xs">{l.productId ? g?.options.find((o) => o.product.id === l.productId)?.label ?? "" : ""}</span>;
  /** Tàu giá trọn chuyến: số đêm của chuyến (0 = không phải) */
  const trip = tripNights(l);
  // Các đêm có giá khác nhau (cuối tuần, giao mùa) → đơn giá là bình quân / đêm
  const nights = nightly && p && priceOf && l.dayNo ? Array.from({ length: Math.max(1, Math.round(l.times || 1)) }, (_, i) => priceOf(p, l.dayNo! + i)) : [];
  const mixed = same("unitCost") && nights.length > 1 && nights.some((c) => c !== nights[0]) && l.unitCost === priceOf?.(p!, l.dayNo, l.times);
  /** Xe theo km: giá danh mục × km / km định mức; giá sửa tay đổi theo cùng tỉ lệ */
  const setKm = (km: number) => onPatch((x) => { const c = x.costManual ? undefined : catalogOf({ ...x, km }); return c === undefined ? withKm(x, km, p?.km) : { km, unitCost: c }; });
  /** "800.000–1.200.000" khi các ngày khác nhau */
  const range = (k: "unitCost" | "quantity") => { const v = row.lines.map((x) => x[k] * (k === "quantity" ? guestsPerUnit(x, ctx) : 1)); return [Math.min(...v), Math.max(...v)].map((x) => x.toLocaleString("vi-VN")).join("–"); };
  const byDay = (text: string) => <ByDayCell row={row} text={text} editable={editable} tourMode={tourMode} ctx={ctx} dm={dm} nDays={nDays} catalogOf={catalogOf} onPatch={onPatch} onPatchLine={onPatchLine} />;
  return (
    <tr data-row={l.rowId} className={M_ROW}>
      <td className="border-b py-1 pl-3 text-center align-top max-sm:text-left"><input type="checkbox" checked disabled={!editable} onChange={onRemove} aria-label={`Bỏ ${l.name || "dòng"}`} className="mt-1.5 size-4" /></td>
      <td colSpan={col.type ? 1 : 2} className="border-b py-1 pr-3 pl-1 align-top max-sm:col-span-2">
        <div className="flex min-h-7 items-center gap-1.5 max-sm:flex-wrap">
          {label && <span className="w-16 shrink-0 truncate text-xs text-muted-foreground max-sm:w-full" title={label}>{label}</span>}
          <div className="min-w-0 flex-1">
            {rooms ? (
              <OptionCombo ariaLabel={`${l.category === "CRUISE" ? "Tàu" : "Khách sạn"} ${label ?? g.name}`} current={g.name} currentKey={g.key} placeholder="Chọn…" noun={l.category === "CRUISE" ? "loại" : "hạng"}
                disabled={!editable} options={combo.options} elsewhere={combo.elsewhere} priceOf={price} onPick={onSwap} onPickGroup={onGroup} />
            ) : l.productId || !editable ? (
              <span className="line-clamp-2 font-medium leading-tight" title={l.name}>{g?.name ?? ((room ? typed.hotel : l.name) || "Dòng tự nhập")}<NoteTip p={p} /></span>
            ) : room ? (
              <TextCell label={l.category === "CRUISE" ? "Tên tàu" : "Tên khách sạn"} value={typed.hotel} autoFocus={!l.name && !!l.rowId} missing={!typed.hotel.trim()} onCommit={(v) => onPatch({ name: joinRoom(v, typed.room) })} />
            ) : (
              <TextCell label="Tên dịch vụ" value={l.name} autoFocus={!l.name && !!l.rowId} missing={!l.name.trim()} onCommit={(name) => onPatch({ name })} />
            )}
          </div>
          {caption && <span className="max-w-[45%] truncate text-[11px] text-muted-foreground" title={caption}>{caption}</span>}
          {variant && !col.type && <div className="w-56 shrink-0 max-sm:w-full">{variant}</div>}
          {change && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", change === "NEW" ? "bg-sky-100 text-sky-900" : "border border-amber-500 bg-amber-50 text-amber-900")} title="So với bản đã gửi điều hành">{change === "NEW" ? "mới" : "đổi"}</span>}
          {ops && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", OPS_CLS[ops.tone])}>{ops.label}</span>}
        </div>
              </td>
      {col.type && <td data-label={col.type} className={cn("border-b py-1 pr-3 align-top max-sm:order-1 max-sm:col-span-3 max-sm:col-start-2", M_LABEL)}>{type}</td>}
      <td data-label="Ngày" colSpan={col.mid ? 1 : 2} className={cn("border-b py-1 pr-2 align-top max-sm:order-2 max-sm:col-span-3 max-sm:col-start-2", M_LABEL)}>
        <div className="flex items-center gap-1.5">
          <div className="w-28 shrink-0 max-sm:w-auto max-sm:flex-1">{days}</div>
          <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={dates || undefined}>
            {dates}
          </span>
          {same("unitCost") && <span className="ml-auto shrink-0 text-[11px] whitespace-nowrap text-muted-foreground max-sm:hidden">{shareText(l, ctx)}</span>}
        </div>
        {trip > 0 && row.lines.length * (l.times || 1) > 1 && (
          <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-300">tính {row.lines.length * (l.times || 1)} chuyến{editable && <> · <button type="button" className="underline underline-offset-2" onClick={onOneTrip}>1 chuyến</button></>}</span>
        )}
        {warn && <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-300">{warn}</span>}
        {need && need.length > 0 && <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-300">đêm {need.join(", ")} chưa có chỗ ngủ</span>}
      </td>
      {col.mid && <td data-label={col.mid} className={cn("border-b py-1 pr-2 text-right align-top tabular-nums max-sm:order-3 max-sm:col-start-2", !p?.km && "max-sm:hidden", M_LABEL)}>
        {p?.km && same("km") ? (
          <>
            <NumCell value={l.km ?? p.km} label={`Số km ${l.name}`} disabled={!editable} max={20_000} manual={!!l.km && l.km !== p.km} onChange={(km) => setKm(km ?? p.km!)} className="w-16" />
            {!!l.km && l.km !== p.km && <button type="button" disabled={!editable} className="block w-full text-right text-[10px] font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-300" onClick={() => setKm(p.km!)}>gốc {p.km.toLocaleString("vi-VN")}</button>}
          </>
        ) : null}
      </td>}
      <td data-label={col.qty} className={cn("border-b py-1 pr-2 text-right align-top tabular-nums max-sm:order-4", col.mid ? "max-sm:col-start-3" : "max-sm:col-start-2", M_LABEL)}>
        {same("quantity") ? <QtyCell l={l} ctx={ctx} editable={editable} unit={unitTag(col, l)} onPatch={onPatch} /> : byDay(range("quantity"))}
      </td>
      <td data-label="Đơn giá" className={cn("border-b py-1 pr-1 text-right align-top tabular-nums max-sm:order-5 max-sm:col-start-4", M_LABEL)}>
        {same("unitCost") ? (
          <PriceCell shareAside lines={row.lines} ctx={ctx} label={`Giá vốn ${l.name}`} editable={editable} tourMode={tourMode} catalogOf={catalogOf} onPatch={onPatch}>
            {catalogCost && p && !p.transportRouteId && !mixed && catalogCost.canEdit(p) && (
              <CatalogCostButton
                product={p}
                date={catalogCost.dateOf(l.dayNo)}
                pax={catalogCost.pax}
                catalog={priceOf?.(p, l.dayNo)}
                value={l.unitCost}
                onApply={(v, saved) => onPatch((x) => ({ unitCost: v, costManual: !saved && v !== catalogOf(x) }))}
              />
            )}
          </PriceCell>
        ) : byDay(range("unitCost"))}
        {noteText && <span className={NOTE}>{noteText}</span>}
        {holiday && <span className={NOTE} title={holiday.pct ? `${holiday.name}: nhà xe cộng ${holiday.pct}%, giá định mức chưa cộng` : `${holiday.name}: nhà xe chưa ghi % lễ tết, hỏi giá rồi sửa tay`}>lễ{holidayDays.length < row.lines.length && ` ${holidayDays.join(", ")}`}, nhà xe {holiday.pct ? `+${holiday.pct}%` : "chưa ghi %"}{editable && holiday.pct > 0 && <> · <button type="button" className="underline underline-offset-2" onClick={() => onPatch((x) => { const h = noteOf?.(x)?.holiday; return h?.pct ? holidayPatch(x, h.pct) : {}; })}>cộng</button></>}</span>}
        {mixed && <span className="block text-[10px] text-muted-foreground" title={nights.map((c, i) => `Đêm ${l.dayNo! + i}: ${c === undefined ? "chưa có giá" : money(c)}`).join("\n")}>bình quân {nights.length} đêm</span>}
      </td>
      <td className="border-b py-1 pr-3 pt-1.5 text-right align-top font-medium tabular-nums max-sm:col-start-4 max-sm:row-start-1">{money(amount)}</td>
    </tr>
  );
}

/** Ô Ngày: số ngày đã chọn, bấm để mở danh sách chọn ngày */
function DaysCombo({ value, label, warn, open, onOpenChange, children }: {
  value: string;
  label: string;
  warn?: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Ngày dùng ${label}: ${value}`} className={cn("flex h-7 w-full items-center justify-between gap-1 rounded-md border bg-card px-1.5 text-left text-xs font-medium tabular-nums hover:bg-muted/50", warn && "border-amber-500")}>
          <span className="truncate">{value}</span><ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[28rem] max-w-[calc(100vw-2rem)]">{children}</PopoverContent>
    </Popover>
  );
}

export interface CatalogCostCtx {
  canEdit: (p: Product) => boolean;
  /** Ngày áp giá của dòng (trống = ngày đến) */
  dateOf: (dayNo: number | null | undefined) => string | undefined;
  pax: number;
}

/** Nút ✎ cạnh ô Đơn giá: sửa giá chỉ cho báo giá này hoặc lưu luôn vào danh mục (dòng giá đang áp dụng ngày + số khách đó) */
function CatalogCostButton({ product, date, pax, catalog, value, onApply }: {
  product: Product;
  date?: string;
  pax: number;
  /** Giá danh mục đang áp dụng (theo bộ nhớ của màn soạn) */
  catalog?: number;
  value: number;
  /** saved = đã ghi vào danh mục */
  onApply: (v: number, saved?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, start] = useRun();
  const n = readNum(text, "VND"), bad = n === undefined ? NUM_ERROR.VND : n ? lowPrice(n) : undefined, v = bad ? 0 : n ?? 0;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setText(showNum(value || catalog, "VND")); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Sửa giá danh mục ${product.name}`} title="Sửa giá danh mục" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <Pencil className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 text-left text-sm">
        <div>
          <div className="font-medium leading-tight">{product.name}</div>
          <div className="text-xs text-muted-foreground">
            Giá danh mục{date ? ` ngày ${date.split("-").reverse().join("/")}` : ""} · {pax} khách: <b className="text-foreground tabular-nums">{catalog !== undefined ? money(catalog) : "chưa có"}</b>
          </div>
        </div>
        <input
          autoFocus
          inputMode="decimal"
          aria-label="Giá vốn mới"
          aria-invalid={!!bad || undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (v) setText(showNum(v, "VND")); }}
          className={cn("h-8 w-full rounded-md border bg-card px-2 text-right tabular-nums", bad && "border-destructive")}
        />
        {bad && <p className="text-xs text-destructive">{bad}</p>}
        <div className="flex flex-col gap-1.5">
          <Button size="sm" variant="outline" disabled={!v} onClick={() => { onApply(v); setOpen(false); }}>Chỉ báo giá này</Button>
          <Button
            size="sm"
            disabled={!v || !date || pending}
            onClick={() => start(async () => {
              const r = await setCatalogCostFromQuote({ productId: product.id, date: date!, pax: Math.max(1, pax), cost: v });
              if (r.error) return void toast.error(r.error);
              onApply(v, true);
              setOpen(false);
              toast.success("Đã lưu giá vào danh mục — báo giá khác không đổi");
            })}
          >
            {pending ? "Đang lưu…" : "Lưu vào danh mục"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Ô tiền: áp dụng khi Enter / rời ô; xoá trống → null (về giá danh mục) */
function MoneyCell({ value, onChange, label, manual }: { value: number; onChange: (v: number | null) => void; label: string; manual?: boolean }) {
  return <CostCell value={value || null} label={label} clearable check={(v) => lowPrice(v)} placeholder="" onSave={onChange} className={cn("h-7 w-24 bg-transparent px-1 max-sm:w-full", manual ? CELL_MAN : !value && "border-amber-500")} />;
}

/** Ô chữ: giữ chữ đang gõ trong ô, áp dụng khi Enter / rời ô (tên dòng đổi giữa chừng có thể trùng dòng khác hoặc danh mục) */
function TextCell({ value, label, onCommit, autoFocus, missing }: { value: string; label: string; onCommit: (v: string) => void; autoFocus?: boolean; missing?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input aria-label={label} placeholder={label} autoFocus={autoFocus} maxLength={140} value={text ?? value} onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (text !== null && text.trim() !== value) onCommit(text.trim()); setText(null); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.stopPropagation(); setText(null); } }}
      className={cn("h-7 text-xs", missing && text === null && "border-amber-500")} />
  );
}

/**
 * Ô số: áp dụng khi Enter / rời ô; xoá trống → null (về số tự tính / số gốc).
 * Số không dùng được (quá mức, số lẻ ở ô đếm nguyên) → giữ số cũ và viền đỏ, không tự đoán ("2,5" không thành 25).
 */
function NumCell({ value, onChange, label, disabled, decimal, max, manual, className }: { value: number; onChange: (v: number | null) => void; label: string; disabled?: boolean; decimal?: boolean; max: number; manual?: boolean; className?: string }) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const commit = () => {
    if (text !== null) {
      const v = parseNumText(text);
      const error = !text.trim() ? null : v === null ? "Không phải số" : v > max ? `Tối đa ${max.toLocaleString("vi-VN")}` : !decimal && v % 1 ? "Chỉ nhận số nguyên" : null;
      setBad(error);
      if (!text.trim()) onChange(null);
      else if (!error && v !== value) onChange(v);
    }
    setText(null);
  };
  return (
    <>
      <input inputMode={decimal ? "decimal" : "numeric"} aria-label={label} aria-invalid={!!bad || undefined} disabled={disabled} value={text ?? value.toLocaleString("vi-VN")}
        {...selectAllProps} onChange={(e) => { setText(e.target.value); setBad(null); }} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setText(null); setBad(null); } }}
        className={cn(CELL, "w-12", manual && CELL_MAN, bad && "border-destructive ring-1 ring-destructive/30", className)} />
      {bad && <span role="alert" className="block text-[10px] font-medium text-destructive">{bad}</span>}
    </>
  );
}

function AutoTag({ v }: { v: "auto" | "manual" }) {
  return (
    <span className={cn("whitespace-nowrap rounded px-1.5 py-px text-[10px] font-medium", v === "auto" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200" : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200")}
      title={v === "auto" ? "Theo chương trình (nơi nghỉ đêm) — đổi chương trình là tự đổi theo" : "Đã sửa tay — không tự đổi theo chương trình"}>
      {v === "auto" ? "theo chương trình" : "sửa tay"}
    </span>
  );
}

/** "1–3, 5" — chỉ dùng dưới nhãn Ngày */
function rangeText(ds: number[]): string {
  if (!ds.length) return "chưa chọn ngày";
  const s = [...ds].sort((a, b) => a - b);
  const parts: string[] = [];
  let a = s[0], b = s[0];
  for (let i = 1; i <= s.length; i++) {
    if (s[i] === b + 1) { b = s[i]; continue; }
    parts.push(a === b ? `${a}` : `${a}–${b}`);
    a = s[i]; b = s[i];
  }
  return parts.join(", ");
}

/** "Hà Nội" → "HN", "Huế" → "Huế" */
function abbr(name?: string): string {
  if (!name) return "";
  const w = name.split(/\s+/).filter(Boolean);
  return w.length > 1 ? w.map((x) => x[0]).join("").toUpperCase() : name.slice(0, 4);
}
