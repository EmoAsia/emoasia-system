"use client";

import { InfoTip } from "@/components/info-tip";
import { zoneVehicleWarnings } from "@/lib/domain/vehicle-zones";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { unpackRows, type PackedRows } from "@/lib/pack-rows";
import { loadDayTours } from "@/app/actions/day-tours";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QuickOptionDialog } from "./quick-option-dialog";
import { QuoteMessageDialog, SendQuoteDialog, type QuoteMessaging } from "./quote-send";
import { fixTitleDays, sendErrors, titleDaysWarning } from "@/lib/domain/quote-check";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink, AlertTriangle, Ban, Maximize2, Check, ChevronDown, Copy, CopyPlus, Eye, MessageCircle, Link2, Link2Off, Lock, Map as MapIcon, MapPin, MapPinned, MoreHorizontal, PackagePlus, Plus, RefreshCw, Send, Sparkles, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import { allowedItinerarySources, allowedPricingModes } from "@/lib/domain/quote-owner";
import { TickGrid, type OpsTag } from "./tick-grid";
import { pushQuoteToOps, quoteOpsChanges, useTourForRequest } from "@/app/actions/quotes";
import type { OpsChanges } from "@/lib/data/booking-quote";
import { tripDiffers, tripLabel, type TripNow } from "@/lib/domain/quote-source";
import { QuoteSourceDialog } from "../../_trip/quote-source-dialog";
import { ProgramStudio, dayFlag, type StudioSel } from "./program-studio";
import { DayContent, type Snippet } from "./day-content";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import type { ServiceStatus } from "@/lib/domain/types";
import { tripNights, coverage, coverageGaps, gapSummary, repriceNights, type CoverageSkip } from "@/lib/domain/tick-grid";
import { insertProgramDay, moveProgramDay, movedDayNo, realignAfterInsert, removeProgramDay, resizeProgram, syncAutoDays } from "@/lib/domain/auto-days";
import { createQuote, declineQuote, deleteQuote, saveQuote, sendQuote, setRequestTourFromQuote, shareQuote, unshareQuote } from "@/app/actions/quotes";
import { duplicateTour, saveQuoteAsTour, saveTour } from "@/app/actions/tours";
import {
  durationLabel, insertDayTour, insertTourDaysAfter, normRegions, quoteFromTour, tourDayCount, regionsLabel, regionsOfLines, singleSupplementCost, singleSupplementSell, tourLinesFromQuote, tourPriceGrid, type TourBlock, type TourDay, type TourLine, type TourProduct,
} from "@/lib/domain/tour";
import { programChanges, replaceName } from "@/lib/domain/program-diff";
import { BLOCK_KINDS, BLOCK_KIND_LABEL, includedFromLines, isAutoIncluded, suggestDescription, type BlockKind, type ContentBlock, type QuoteBlock } from "@/lib/domain/program";
import { ToneBadge } from "@/components/status-badge";
import { Pill } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import {
  PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, effectivePrice, type Product, type ProductCategory, type ProductPrice, type Region, type Unit,
  catalogCostInfo, priceVnd,
} from "@/lib/domain/catalog";
import { fmtDate } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import { singleGuestsOf,
  type ItinerarySource, PRICE_GROUP_LABEL, BOOKING_QUOTE_STATUS_LABEL, QUOTE_STATUS_LABEL, dayDate, toUsd, markupFromMargin, lineAmount, quoteTotals, MAX_QUOTE_DAYS,
  type PriceGroup, type Quote, type QuoteDay, type QuoteLine,
} from "@/lib/domain/quote";
import {
  PRICE_LINE_CATEGORIES, PRICE_LINE_CATEGORY_LABEL, PRICE_PER, PRICE_PER_LABEL, PRICING_MODE_LABEL, QUOTE_CURRENCIES, catalogCurrency, fmtMoney, lineTotal, manualRate, manualTotals, newPriceLine, singleUnit,
  type ManualPriceLine, type PricingMode, type QuoteCurrency,
} from "@/lib/domain/quote-price";
import { COMMON_GROUP_SIZES, MAX_TIERS, catalogTier, cleanTiers, mainSplit, overrideMargin, type CatalogTierResult, type PaxTier } from "@/lib/domain/quote-tiers";
import {
  autoCtx, autoQty, cabinPerPaxFor, groupProducts, hotelNightsWarning, kmCost, lineName, manualUnit, staleLines, withKm, swapVehicles, syncAuto, vehicleFor, vehicleWarnings, type AutoCtx, type ProductGroup, type VehicleRule,
} from "@/lib/domain/quote-auto";
import { cityNorm, cityOfText, cityTerms, productInCity, productInRegion, type City } from "@/lib/domain/city";
import { overnightWarnings, staysForNight } from "@/lib/domain/overnight";
import { money } from "@/lib/format";
import { numText, parseNumText, selectAllProps } from "@/lib/num-text";
import { cn } from "@/lib/utils";

type Line = QuoteLine & { key: string; rowId?: string };
/** Dòng tự nhập chưa gõ gì thì chưa lưu; có giá mà chưa có tên thì lưu tên tạm (server bắt buộc có tên) */
const savable = (ls: Line[]): Line[] =>
  ls.filter((l) => l.name.trim() || l.unitCost > 0).map((l) => (l.name.trim() ? l : { ...l, name: `${PRODUCT_CATEGORY_LABEL[l.category]} chưa có tên` }));
type PLine = ManualPriceLine & { key: string };
type Tier = PaxTier & { key: string };
type Header = Pick<
  Quote,
  "title" | "startDate" | "adults" | "children" | "rooms" | "marginLand" | "marginFlight" | "marginOverseas" | "usdRate" | "singleSupplement" | "singleGuests" | "note" | "introEn" | "coverImageUrl" | "showPrice" | "validUntil" | "rounding" | "depositPercent" | "itinerarySource" | "itineraryUrl"
> & { pricingMode: PricingMode; currency: QuoteCurrency };
type Block = QuoteBlock & { key: string };
/** Booking: so với bản đã gửi điều hành (Tính giá) và bản khách đã xác nhận / đã gửi (Chương trình) — mockup Booking */
export interface BookingCtx {
  bookingNo?: string;
  isMain: boolean;
  mainRevision?: number;
  opsSent: boolean;
  /** Giá bán đã chốt của booking, USD / khách */
  soldUsd: number;
  /** Giá bán booking (VND, cả đoàn) */
  soldVnd?: number;
  /** Vốn của bản chính (khi đang xem bản khác) */
  mainCost?: number;
  changes: OpsChanges;
  opsHref: string;
  /** Bản để so chương trình (khách đã xác nhận → bản chính → bản đã gửi mới nhất) */
  base?: {
    revision: number;
    label: string;
    href: string;
    days: QuoteDay[];
    lines: Pick<QuoteLine, "dayNo" | "category" | "name" | "productId" | "unit" | "times">[];
    blocks: Pick<QuoteBlock, "kind" | "title" | "bodyEn">[];
    introEn?: string;
  };
}

export interface DayTourData {
  tour: TourProduct;
  days: TourDay[];
  lines: TourLine[];
  blocks?: TourBlock[];
}

const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: "UTC" });
const dayLabel = (iso?: string) => (iso ? `${weekday.format(new Date(`${iso}T00:00:00Z`))}, ${fmtDate(iso)}` : "Chưa có ngày");
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
let seq = 0;
const newKey = () => `n${++seq}`;
/** Báo giá vừa khoá ở bước 1 của "Gửi khách" → lần dựng lại kế tiếp mở bước soạn tin */
let openComposeFor: string | null = null;
const enDateVar = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export function QuoteEditor({
  quote, initialDays, initialLines, initialBlocks, library, products: packedProducts, prices: packedPrices, editable, canRevise, margins, tripHref, acceptSlot, notice, revisionPicker, tourMode, canSaveAsTour, cities, canQuickOption, catalogEdit, customerName, messaging, validUntilDefault, opsServices, bookingCtx, trip, dayTourCount, dayToursExclude,
}: {
  /** Booking: so với bản đã gửi điều hành / khách đã xác nhận */
  bookingCtx?: BookingCtx;
  /** Ngày đi, số khách đang ghi ở request / booking — bản này khác thì nhắc + nút Áp dụng */
  trip?: TripNow;
  quote: Quote;
  initialDays: QuoteDay[];
  initialLines: QuoteLine[];
  /** Danh mục gửi dạng cột (`packRows`) — vài nghìn dịch vụ / dòng giá */
  products: PackedRows<Product>;
  prices: PackedRows<ProductPrice>;
  editable: boolean;
  canRevise: boolean;
  initialBlocks: QuoteBlock[];
  /** Thư viện đoạn nội dung mẫu */
  library: ContentBlock[];
  /** Thông số kinh doanh: margin tối thiểu + quy tắc chọn xe */
  margins: { minMarginB2C: number; minMarginGroup10: number; minMarginGroup20: number; vehicleRules?: VehicleRule[]; depositPercent?: number; oldPricePct?: number };
  tripHref: string;
  /** Tên khách — gợi ý lời mở đầu */
  customerName?: string;
  /** Nút "Khách chốt → tạo booking" (server dựng sẵn) */
  acceptSlot?: React.ReactNode;
  /** Dải thông báo dưới thanh công cụ (vd. đang xem bản không phải revision chính) */
  notice?: React.ReactNode;
  /** Ô chọn revision (thay nhãn RV ở thanh công cụ) */
  revisionPicker?: React.ReactNode;
  /** Sửa tour / chương trình mẫu bằng chính màn soạn này (quote là bản xem thử dựng từ tour) */
  tourMode?: {
    tour: TourProduct;
    /** Đang dùng ở đâu (báo giá chép từ tour) */
    usage?: { requests: number; bookings: number; drafts: number };
    /** "Dùng cho request…" */
    requestOptions?: { id: string; label: string }[];
  };
  /** Số tour mẫu chèn được (nội dung tải sau khi trang hiện — `loadDayTours`); 0 / trống = không có nút */
  dayTourCount?: number;
  /** Tour đang sửa (tour mẫu) — không tự chèn chính nó */
  dayToursExclude?: string;
  /** Hiện nút "Lưu thành tour mẫu" */
  canSaveAsTour?: boolean;
  /** Thành phố (điểm đến) cho ô Điểm đến của từng ngày + lọc dịch vụ */
  cities?: City[];
  /** Cho tạo nhanh lựa chọn mới (hạng phòng, loại xe…) ngay ở bảng tick — CATALOG.md §8b */
  canQuickOption?: boolean;
  /** Giao diện mới: sửa giá vốn danh mục từ ô Đơn giá (all = mọi dịch vụ; supplier = dịch vụ thuộc 1 NCC) */
  catalogEdit?: { all: boolean; supplier: boolean };
  /** Soạn tin gửi khách (mẫu tin, SĐT / email) — trống khi vai trò không liên hệ khách */
  messaging?: QuoteMessaging;
  /** Hạn báo giá mặc định (ngày gửi + số ngày ở Thông số kinh doanh) khi chưa đặt tay */
  validUntilDefault?: string;
  /** Booking (bản chính): dịch vụ trên phiếu điều tour — hiện tình trạng đặt theo dòng ở Bảng tick */
  opsServices?: { quoteLineId?: string; productId?: string; description?: string; date?: string; status: ServiceStatus; pendingAction?: "CHANGE" | "CANCEL" }[];
}) {
  const router = useRouter();
  // Lựa chọn vừa tạo nhanh: dùng ngay, không chờ tải lại danh mục
  // Tour mẫu cho Chèn từ tour / Thay bằng tour mẫu: tải nền sau khi trang hiện (không gửi kèm trang)
  const [dayTours, setDayTours] = useState<DayTourData[] | null>(null);
  const hasDayTours = editable && (dayTourCount ?? 0) > 0;
  useEffect(() => {
    if (!hasDayTours || dayTours) return;
    let stale = false;
    loadDayTours(dayToursExclude).then((x) => { if (!stale) setDayTours(x); }, () => { if (!stale) setDayTours([]); });
    return () => { stale = true; };
  }, [hasDayTours, dayTours, dayToursExclude]);
  const tourList = dayTours ?? [];
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);
  const [extraPrices, setExtraPrices] = useState<ProductPrice[]>([]);
  const catalogProducts = unpackRows(packedProducts);
  const catalogPrices = unpackRows(packedPrices);
  const products = useMemo(() => {
    const ids = new Set(catalogProducts.map((p) => p.id));
    return [...catalogProducts, ...extraProducts.filter((p) => !ids.has(p.id))];
  }, [catalogProducts, extraProducts]);
  const prices = useMemo(() => {
    const ids = new Set(catalogPrices.map((p) => p.id));
    return [...catalogPrices, ...extraPrices.filter((p) => !ids.has(p.id))];
  }, [catalogPrices, extraPrices]);
  const [quickFor, setQuickFor] = useState<{ lineKey: string; fromId: string; groupName: string; dayNo: number | null; cost: number } | null>(null);
  const [h, setH] = useState<Header>({
    title: quote.title, startDate: quote.startDate, adults: quote.adults, children: quote.children, rooms: quote.rooms,
    marginLand: quote.marginLand, marginFlight: quote.marginFlight, marginOverseas: quote.marginOverseas, usdRate: quote.usdRate,
    singleSupplement: quote.singleSupplement, singleGuests: quote.singleGuests ?? 0, note: quote.note,
    introEn: quote.introEn, coverImageUrl: quote.coverImageUrl, showPrice: quote.showPrice ?? true, validUntil: quote.validUntil,
    pricingMode: quote.pricingMode ?? "CATALOG", currency: quote.currency ?? "USD",
    rounding: quote.rounding ?? "UP", depositPercent: quote.depositPercent,
    itinerarySource: quote.itinerarySource ?? "BUILDER", itineraryUrl: quote.itineraryUrl,
  });
  const [priceLines, setPriceLines] = useState<PLine[]>((quote.priceLines ?? []).map((l) => ({ ...l, key: newKey() })));
  const [tiers, setTiers] = useState<Tier[]>((quote.paxTiers ?? []).map((t) => ({ ...t, key: newKey() })));
  // Bảng tick: ô thiếu dịch vụ đã đánh dấu "không cần"
  const [skips, setSkips] = useState<CoverageSkip[]>(quote.coverageSkips ?? []);
  // Ngày cuối không có Overnight: thành phố cũ ở ô đó chuyển sang Destinations
  const [days, setDays] = useState<QuoteDay[]>(() => (initialDays.length ? initialDays : [{ dayNo: 1 }]));
  const [blocks, setBlocks] = useState<Block[]>(initialBlocks.map((b) => ({ ...b, key: b.id ?? newKey() })));
  const [shareToken, setShareToken] = useState(quote.shareToken);
  // Xe theo km: dòng cũ chưa ghi km → km định mức của sản phẩm (để hiện ô km)
  const [lines, setLines] = useState<Line[]>(
    initialLines.map((l) => ({ ...l, key: l.id ?? newKey(), km: l.km ?? (l.productId ? products.find((p) => p.id === l.productId)?.km : undefined) ?? null })),
  );
  const [dirty, setDirty] = useState(false);
  // Ref chứ không phải state: bấm Back lúc đang tự lưu thì lượt lưu cuối chạy sau khi màn đã đóng, vẫn phải có mốc mới
  const updatedAt = useRef(quote.updatedAt);
  const [pending, start] = useTransition();

  const pricesBy = useMemo(() => {
    const m = new Map<string, ProductPrice[]>();
    for (const x of prices) {
      // Giá USD đổi ra VND ngay từ đầu: mọi chỗ trong màn soạn tính bằng VND
      const p = x.currency === "USD" ? { ...x, cost: priceVnd(x, h.usdRate), currency: "VND" as const } : x;
      const xs = m.get(p.productId);
      if (xs) xs.push(p);
      else m.set(p.productId, [p]);
    }
    return m;
  }, [prices, h.usdRate]);
  const pax = Math.max(1, h.adults + h.children);
  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const groups = useMemo(() => groupProducts(products), [products]);
  const groupIndex = useMemo(() => new Map(groups.flatMap((g) => g.options.map((o) => [o.product.id, g] as const))), [groups]);
  const groupOf = useCallback((id: string) => groupIndex.get(id), [groupIndex]);
  /** Giá vốn danh mục (VND) của 1 sản phẩm theo ngày của dòng (trống = ngày đến), số đêm và số khách */
  const costOf = useCallback(
    (p: Pick<Product, "id" | "unit">, dayNo: number | null | undefined, nights: number = 1, n: number = pax) => {
      const date = dayNo ? dayDate(h.startDate, dayNo) : h.startDate;
      return date ? catalogCostInfo(pricesBy.get(p.id) ?? [], p.unit, date, { usdRate: h.usdRate, pax: n, nights, oldPct: margins.oldPricePct }) : undefined;
    },
    [h.startDate, h.usdRate, pricesBy, pax, margins.oldPricePct],
  );
  const priceOf = useCallback((...a: Parameters<typeof costOf>) => costOf(...a)?.cost, [costOf]);
  /** Dòng đang tính theo giá năm cũ / ngày Tết chưa có giá Tết (giá sửa tay khác danh mục thì không tính) */
  const priceNote = useCallback((l: Pick<QuoteLine, "productId" | "dayNo" | "times" | "km" | "unitCost">) => {
    const p = l.productId ? productsById.get(l.productId) : undefined;
    const c = p ? costOf(p, l.dayNo, l.times) : undefined;
    if (!c || kmCost(c.cost, p!.km, l.km) !== l.unitCost) return undefined;
    // Vé, tour ghép… thường không có giá Tết riêng → không nhắc
    const noTet = c.noTet && ["HOTEL", "CRUISE", "TRANSPORT", "GUIDE"].includes(p!.category);
    return c.oldYear || noTet ? { oldYear: c.oldYear, noTet } : undefined;
  }, [productsById, costOf]);
  const catalogOf = useCallback(
    (l: Pick<QuoteLine, "productId" | "dayNo" | "times" | "km">) => {
      const p = l.productId ? productsById.get(l.productId) : undefined;
      return p ? kmCost(priceOf(p, l.dayNo, l.times), p.km, l.km) : undefined;
    },
    [productsById, priceOf],
  );
  const minMargin = minMarginFor(pax, margins);
  const totals = useMemo(() => quoteTotals(h, lines, minMargin), [h, lines, minMargin]);
  const manual = h.pricingMode === "MANUAL";
  const mTotals = useMemo(() => manualTotals(h, priceLines), [h, priceLines]);
  const tierCalc = useMemo(() => {
    const m = new Map<number, CatalogTierResult>();
    if (manual) return m;
    for (const t of tiers) {
      if (!(t.pax >= 1) || m.has(t.pax)) continue;
      m.set(
        t.pax,
        catalogTier(h, lines, t.pax, {
          repick: (l, n) => {
            const p = l.productId ? productsById.get(l.productId) : undefined;
            return p ? kmCost(priceOf(p, l.dayNo, l.times, n), p.km, l.km) : undefined;
          },
          minMargin: (n) => minMarginFor(n, margins),
          // giống lúc lưu (actions/quotes.ts): đổi loại xe theo cỡ nhóm
          groupOf,
          vehicleRules: margins.vehicleRules,
        }),
      );
    }
    return m;
  }, [manual, tiers, h, lines, productsById, priceOf, margins, groupOf]);
  const main = useMemo(
    // Màn soạn (nội bộ) luôn tách giá danh mục theo USD; "Báo khách bằng" chỉ đổi đơn vị trên chương trình gửi khách
    () => mainSplit({ ...h, currency: manual ? h.currency : "USD", pricePerPaxUsd: totals.pricePerPaxUsd, priceLines }, lines),
    [h, totals.pricePerPaxUsd, priceLines, lines],
  );
  const setPriceLine = (key: string, patch: Partial<ManualPriceLine>) => edit<PLine[]>((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)), setPriceLines);
  // Bản của request: chỉ từ danh mục + soạn trong app (bản cũ đang là giá tay / link thì vẫn đổi qua lại được tới khi lưu cách khác)
  // Tour mẫu: chỉ từ danh mục — tour không có chỗ lưu bảng giá tay / link ngoài, nhập xong báo "Đã lưu" mà mất
  const modeOptions: PricingMode[] = tourMode ? ["CATALOG"] : allowedPricingModes(quote, quote.pricingMode);
  const sourceOptions: ItinerarySource[] = tourMode ? ["BUILDER"] : allowedItinerarySources(quote, quote.itinerarySource);
  const setMode = (m: PricingMode) => {
    setHeader({ pricingMode: m });
    // Đổi cách tính: từ danh mục → app tự tính lại; giá tay → sales nhập lại giá từng cỡ nhóm
    setTiers((ts) => ts.map((t) => (m === "CATALOG" ? { ...t, auto: true } : { ...t, auto: false, price: 0 })));
    if (m === "MANUAL" && priceLines.length === 0) setPriceLines([{ ...newPriceLine(h), key: newKey() }]);
  };

  const edit = <T,>(fn: (x: T) => T, set: React.Dispatch<React.SetStateAction<T>>) => {
    set(fn);
    setDirty(true);
  };
  const setHeader = (patch: Partial<Header>) => edit<Header>((x) => ({ ...x, ...patch }), setH);
  /** Đổi số khách: số phòng đang đúng mức ghép đôi thì đổi theo (không thì đoàn 2 → 5 khách vẫn tính 1 phòng); sales đã đặt số khác thì giữ */
  const setGuests = (patch: Partial<Pick<Header, "adults" | "children">>) => edit<Header>((x) => {
    const y = { ...x, ...patch };
    const twin = (v: Header) => Math.max(1, Math.ceil((v.adults + v.children) / 2));
    return { ...y, rooms: x.rooms === twin(x) ? twin(y) : x.rooms };
  }, setH);
  const setLine = (key: string, patch: Partial<QuoteLine>) => edit<Line[]>((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)), setLines);
  const setDay = (dayNo: number, patch: Partial<QuoteDay>) => edit<QuoteDay[]>((ds) => ds.map((d) => (d.dayNo === dayNo ? { ...d, ...patch } : d)), setDays);

  // Số lượng tự tính (quote-auto.ts): đổi số khách / phòng / số ngày / ngày guide → dòng đang đúng số tự tính cũ đổi theo
  const ctx = useMemo(() => autoCtx(h, days.length, lines, margins.vehicleRules), [h, days.length, lines, margins.vehicleRules]);
  const ctxRef = useRef<AutoCtx>(ctx);
  useEffect(() => {
    const prev = ctxRef.current;
    ctxRef.current = ctx;
    if (prev.pax === ctx.pax && prev.rooms === ctx.rooms && prev.singles === ctx.singles && prev.days === ctx.days && prev.guideDays === ctx.guideDays) return;
    if (!editable || manual) return;
    setLines((ls) => swapVehicles(syncAuto(ls, prev, ctx), groupOf, prev.pax, ctx.pax, (l, p) => kmCost(priceOf(p, l.dayNo, l.times, ctx.pax), p.km, l.km), ctx.vehicles));
  }, [ctx, editable, manual, groupOf, priceOf]);

  // Khách sạn / tàu đổi đêm (thêm, bớt, dời): dòng đang đúng giá danh mục lấy lại giá theo các đêm mới; giá sửa tay giữ nguyên
  const pricedLines = useRef(lines);
  useEffect(() => {
    const prev = pricedLines.current;
    pricedLines.current = lines;
    if (!editable || manual || prev === lines) return;
    const next = repriceNights(prev, lines, catalogOf);
    if (next !== lines) setLines(next);
  }, [lines, editable, manual, catalogOf]);

  /** Chèn / xoá ngày giữa chương trình: dời dịch vụ, nối / cắt đêm khách sạn, dòng tự gán tính lại (auto-days.ts) */
  const autoMake = (base: Line, dayNo: number | null, times?: number): Line => ({ ...base, id: undefined, key: newKey(), dayNo, times: times ?? base.times });
  const addDayAfter = (after: number) => {
    const r = insertProgramDay(days, lines, after, (id) => productsById.get(id), autoMake);
    daysRef.current = r.days; // dòng tự gán đã tính lại ở trên — không để effect bên dưới tính lần nữa theo ngày cũ
    setDays(r.days); setLines(r.lines); setDirty(true);
    return r;
  };
  /** Xoá ngày; hỏi trước nếu mất dịch vụ không tự gán (dòng tự gán tự tính lại nên không đếm). false = huỷ */
  const dropDay = (dayNo: number) => {
    const r = removeProgramDay(days, lines, dayNo, (id) => productsById.get(id), autoMake);
    const lost = [r.lost > 0 && `xoá ${r.lost} dịch vụ của ngày đó`, r.trimmed > 0 && `bớt 1 đêm ${r.trimmed} khách sạn / du thuyền`].filter(Boolean).join(" và ");
    if (lost && !confirm(`Xoá ngày ${dayNo} sẽ ${lost}. Tiếp tục?`)) return false;
    daysRef.current = r.days;
    setDays(r.days); setLines(r.lines); setDirty(true);
    return true;
  };
  /** Kéo thả / Chuyển ngày: nội dung + dịch vụ đi theo ngày, ngày tháng giữ theo vị trí (auto-days.ts `moveProgramDay`). false = huỷ */
  const moveDay = (from: number, to: number) => {
    const r = moveProgramDay(days, lines, from, to, (id) => productsById.get(id), autoMake);
    if (r.days === days) return false;
    if (r.trimmed > 0 && !confirm(`Chuyển ngày ${from} thành ngày ${to} sẽ bớt đêm ${r.trimmed} khách sạn / du thuyền (đêm rơi vào ngày cuối). Tiếp tục?`)) return false;
    const at = movedDayNo(days.length, from, to);
    daysRef.current = r.days;
    setDays(r.days); setLines(r.lines); setSkips((xs) => xs.map((x) => ({ ...x, d: at(x.d) }))); setDirty(true);
    return true;
  };
  /** Đổi Số ngày: thêm / bớt ở cuối, khách sạn cắt đêm cho vừa (auto-days.ts `resizeProgram`) */
  const changeDayCount = (n: number) => {
    const r = resizeProgram(days, lines, n, MAX_QUOTE_DAYS, (id) => productsById.get(id));
    if (r.days.length === days.length) return true;
    const lost = [r.lost > 0 && `xoá ${r.lost} dịch vụ ở các ngày / đêm ngoài tour`, r.trimmed > 0 && `bớt đêm ${r.trimmed} khách sạn / du thuyền`].filter(Boolean).join(" và ");
    if (lost && !confirm(`Bớt ${r.removedDays} ngày cuối sẽ ${lost}. Tiếp tục?`)) return false;
    // Không đụng daysRef: `resizeProgram` để dòng tự gán cho effect syncAutoDays tính lại theo số ngày mới
    setDays(r.days);
    setLines(r.lines);
    setDirty(true);
    return true;
  };

  // Chương trình đổi Overnight / Destinations / số ngày → dòng đang "tự gán" ngày đổi theo (auto-days.ts)
  const daysRef = useRef(days);
  useEffect(() => {
    const prev = daysRef.current;
    daysRef.current = days;
    const sig = (ds: QuoteDay[]) => JSON.stringify(ds.map((d) => [d.cityId ?? null, d.destCityIds ?? []]));
    if (!editable || manual || prev === days || sig(prev) === sig(days)) return;
    setLines((ls) => syncAutoDays(ls, prev, days, (id) => productsById.get(id),
      (base, dayNo, times) => ({ ...base, id: undefined, key: newKey(), dayNo, times: times ?? base.times })));
  }, [days, editable, manual, productsById]);

  const addProduct = (p: Product, dayNo: number | null) => {
    const pr = priceOf(p, dayNo);
    const a = autoQty({ ...p, name: lineName(p) }, ctx);
    edit<Line[]>(
      (ls) => [
        ...ls,
        {
          key: newKey(), dayNo, sort: ls.length, productId: p.id, category: p.category, name: lineName(p), unit: p.unit,
          unitCost: pr ?? 0, quantity: a.quantity, times: a.times ?? 1, km: p.km ?? null, perPax: p.perPax ?? null,
        },
      ],
      setLines,
    );
    const date = dayNo ? dayDate(h.startDate, dayNo) : h.startDate;
    if (pr === undefined) toast.warning(`“${p.name}” chưa có giá cho ${date ? fmtDate(date) : "ngày này"} — nhập giá vốn tay`);
  };
  const addManual = (dayNo: number | null, category: ProductCategory = "SURCHARGE", name = ""): string => {
    const unit = manualUnit(category);
    const key = newKey();
    edit<Line[]>((ls) => [...ls, { key, rowId: key, dayNo, sort: ls.length, category, name, unit, unitCost: 0, quantity: autoQty({ category, unit }, ctx).quantity, times: 1 }], setLines);
    return key;
  };
  /** Đổi sản phẩm của dòng (lựa chọn khác của cùng dịch vụ): lấy lại giá danh mục */
  const swapProduct = (key: string, p: Product) =>
    edit<Line[]>(
      (ls) =>
        ls.map((l) => {
          if (l.key !== key) return l;
          // Cùng tuyến khác loại xe: giữ số km đang ghi
          const km = p.km ? l.km ?? p.km : null;
          // Dịch vụ mới tính "1 đơn vị / N khách" khác dịch vụ cũ → số lượng tính lại
          const old = l.productId ? productsById.get(l.productId) : undefined;
          const perPax = (l.perPax ?? null) === (old?.perPax ?? null) || (p.category === "CRUISE" && !l.perPax) ? p.perPax ?? null : l.perPax ?? null;
          // Đổi loại xe: số xe đang tự tính thì tính lại theo xe mới. Khác đơn vị (tàu tự nhập theo phòng → cabin giá / khách) → tính lại, không thì đoàn 2 khách chỉ tính 1 suất
          const keep = perPax === (l.perPax ?? null) && p.unit === l.unit && !(p.category === "TRANSPORT" && l.quantity === autoQty(l, ctx).quantity);
          const quantity = keep ? l.quantity : autoQty({ ...p, name: lineName(p), perPax }, ctx).quantity;
          const times = tripNights({ ...p, name: lineName(p) }) ? 1 : l.times; // tàu giá trọn chuyến: không nhân số đêm
          return { ...l, productId: p.id, name: lineName(p), unit: p.unit, category: p.category, km, perPax, quantity, times, unitCost: kmCost(priceOf(p, l.dayNo, times), p.km, km) ?? l.unitCost };
        }),
      setLines,
    );
  /** Đổi ngày của dòng: giá đang đúng giá danh mục thì lấy lại theo ngày mới, giá sửa tay giữ nguyên */
  const moveLine = (key: string, dayNo: number | null) =>
    edit<Line[]>(
      (ls) =>
        ls.map((l) => {
          if (l.key !== key) return l;
          const p = l.productId ? productsById.get(l.productId) : undefined;
          const was = p ? kmCost(priceOf(p, l.dayNo, l.times), p.km, l.km) : undefined;
          const now = p ? kmCost(priceOf(p, dayNo, l.times), p.km, l.km) : undefined;
          return { ...l, dayNo, unitCost: was !== undefined && was === l.unitCost && now !== undefined ? now : l.unitCost };
        }),
      setLines,
    );
  // Request / booking đã đổi ngày đi hoặc số khách so với bản này
  const tripOff = !!trip && !tourMode && tripDiffers({ startDate: h.startDate, adults: h.adults, children: h.children }, trip);
  const tripName = quote.bookingId ? "Booking" : "Request";
  const tripNowText = trip ? tripLabel({ startDate: trip.startDate ?? h.startDate, pax: trip.pax ?? pax }) : "";
  /** Lấy ngày đi + số khách theo request / booking; dòng đang đúng giá danh mục lấy lại giá theo chuyến mới, giá sửa tay giữ nguyên */
  const applyTrip = () => {
    if (!trip) return;
    const start = trip.startDate ?? h.startDate;
    const people = trip.adults !== undefined ? { adults: Math.max(1, trip.adults), children: trip.children ?? 0 }
      : trip.pax && trip.pax !== h.adults + h.children ? { adults: trip.pax, children: 0 } : { adults: h.adults, children: h.children };
    const n = people.adults + people.children;
    const costAt = (l: Line) => {
      const p = l.productId ? productsById.get(l.productId) : undefined;
      const date = l.dayNo ? dayDate(start, l.dayNo) : start;
      return p && date ? kmCost(catalogCostInfo(pricesBy.get(p.id) ?? [], p.unit, date, { usdRate: h.usdRate, pax: n, nights: l.times, oldPct: margins.oldPricePct })?.cost, p.km, l.km) : undefined;
    };
    setLines((ls) => ls.map((l) => { const now = l.productId && catalogOf(l) === l.unitCost ? costAt(l) : undefined; return now === undefined ? l : { ...l, unitCost: now }; }));
    if (manual) setPriceLines((ls) => ls.map((l) => (l.per === "PAX" && l.quantity === pax ? { ...l, quantity: n } : l)));
    setHeader({ startDate: start });
    setGuests(people);
  };
  const removeLine = (key: string) => edit<Line[]>((x) => x.filter((l) => l.key !== key), setLines);

  /** Lấy lại giá vốn từ danh mục theo ngày + số khách hiện tại */
  /** Tour mẫu: vừa bấm "Cập nhật giá" → lần lưu tới ghi ngày kiểm giá */
  const pricesChecked = useRef(false);
  const [checkedAt, setCheckedAt] = useState(tourMode?.tour.priceCheckedAt);
  const refreshPrices = () => {
    if (tourMode) { pricesChecked.current = true; setDirty(true); }
    let changed = 0;
    let missing = 0;
    const next = lines.map((l) => {
      if (!l.productId) return l;
      const c = catalogOf(l);
      if (c === undefined) {
        missing++;
        return l;
      }
      const cabin = cabinPerPaxFor(l, productsById.get(l.productId), ctx.pax);
      if (c !== l.unitCost || cabin) changed++;
      return { ...l, unitCost: c, ...(cabin ? { perPax: cabin, quantity: autoQty({ ...l, perPax: cabin }, ctx).quantity } : {}) };
    });
    setLines(next);
    if (changed) setDirty(true);
    toast.success(`Đã cập nhật ${changed} dòng theo giá danh mục${missing ? ` · ${missing} dòng không có giá cho ngày đó` : ""}`);
  };
  const stale = useMemo(() => (manual ? [] : staleLines(lines, catalogOf)), [manual, lines, catalogOf]);
  /** Cabin đang nhân theo khách trong khi danh mục là giá / cabin (bản soạn trước 12/2026) */
  const cabinOld = manual ? [] : lines.filter((l) => l.productId && cabinPerPaxFor(l, productsById.get(l.productId), ctx.pax));
  const nightsWarning = manual ? null : hotelNightsWarning(lines, days.length);
  const vehicleWarns = manual ? [] : vehicleWarnings(lines, ctx.pax, ctx.vehicles);
  /** Phụ thu phòng đơn gợi ý từ các dòng khách sạn */
  const ssSuggest = manual || pax <= 1 ? 0 : singleSupplementSell(singleSupplementCost(lines), h.marginLand, h.rounding);
  // Đang đúng số tự tính → đổi khách sạn / % lãi thì đổi theo; đã sửa tay thì giữ
  const ssPrev = useRef(ssSuggest);
  useEffect(() => {
    const prev = ssPrev.current;
    ssPrev.current = ssSuggest;
    if (prev === ssSuggest || !editable || manual || tourMode) return;
    setH((x) => ((x.singleSupplement ?? 0) === prev ? { ...x, singleSupplement: ssSuggest || undefined } : x));
  }, [ssSuggest, editable, manual, tourMode]);
  // Lưu bằng VND; nhập và hiện theo đơn vị tiền báo khách của bản (USD / VND)
  const ssCur = manual ? h.currency : catalogCurrency(h);
  const ssRate = manual ? manualRate(h) : ssCur === "VND" ? 1 : h.usdRate;
  const ssText = (vnd: number) => fmtMoney(ssRate > 0 ? vnd / ssRate : 0, ssCur);
  const singles = singleGuestsOf(h);
  /** Có khách ở phòng đơn mà số phòng của dòng cao hơn số tự tính → nửa phòng đó bị thu 2 lần */
  const doubled = manual || tourMode || !singles || !h.singleSupplement ? [] : [...new Set(lines.filter((l) => l.unit === "ROOM_NIGHT" && l.unitCost > 0 && l.quantity > autoQty(l, ctx).quantity).map((l) => l.name))];
  /** Bình quân / khách gồm phụ thu phòng đơn — so với giá đã chốt của booking (cũng là tổng ÷ số khách) */
  const avgUsd = singles ? toUsd(totals.totalPrice / pax, h.usdRate) : totals.pricePerPaxUsd;
  /** Tour mẫu: bảng "Giá từ" theo cỡ đoàn, tính từ dịch vụ đang soạn (chưa lưu cũng được) */
  const grid = useMemo(() => {
    if (!tourMode) return [];
    const tl = tourLinesFromQuote(savable(lines).map(({ key: _k, rowId: _r, ...l }) => l), ctx);
    return tourPriceGrid(tl, days.length, {
      priceOf: (pid, _u, dayNo, n, nights) => { const pr = productsById.get(pid); return pr ? priceOf(pr, dayNo, nights, n) : undefined; },
      groupOf,
      margins: (n) => ({ marginLand: minMarginFor(n, margins), marginFlight: h.marginFlight, marginOverseas: h.marginOverseas }),
      usdRate: h.usdRate,
      vehicleRules: ctx.vehicles,
    });
  }, [tourMode, lines, ctx, days.length, productsById, priceOf, groupOf, margins, h.marginFlight, h.marginOverseas, h.usdRate]);
  const cityById = useMemo(() => new Map((cities ?? []).map((c) => [c.id, c])), [cities]);
  const dayCities = days.map((d) => ({ dayNo: d.dayNo, cityCode: d.cityId ? cityById.get(d.cityId)?.code : undefined }));
  const noted = useMemo(() => (manual ? [] : lines.flatMap((l) => { const c = priceNote(l); return c ? [{ name: l.name, ...c }] : []; })), [manual, lines, priceNote]);
  const olds = noted.filter((x) => x.oldYear);
  const noTets = tourMode ? [] : [...new Set(noted.filter((x) => x.noTet).map((x) => x.name))];
  const extraWarnings = [
    ...(noTets.length ? [`Chuyến rơi vào Tết mà chưa có giá Tết: ${noTets.slice(0, 3).join(", ")}${noTets.length > 3 ? ` và ${noTets.length - 3} dịch vụ khác` : ""} — hỏi NCC, giá thật thường cao hơn`] : []),
    ...(olds.length ? [`${olds.length} dòng đang tính theo giá cũ (${[...new Set(olds.map((x) => `giá ${x.oldYear}`))].sort().join(", ")}), chưa có giá mới`] : []),
    ...(manual ? [] : zoneVehicleWarnings(lines, { startDate: h.startDate || undefined, dayCities })),
    ...(nightsWarning ? [nightsWarning] : []),
    ...(!manual && !tourMode && !singles && lines.some((l) => l.unit === "ROOM_NIGHT" && (l.quantity || 0) % 1 !== 0)
      ? ["Đoàn lẻ khách, giá phòng đang tính ở ghép đôi: có khách ở một mình thì điền ô Khách ở phòng đơn; ở phòng triple thì bỏ qua"] : []),
    ...(doubled.length ? [`${doubled.join(", ")}: đang tính đủ phòng, mà khách ở phòng đơn đã trả nửa phòng qua phụ thu — tính trùng. Xoá trống ô Số phòng để về số tự tính`] : []),
    ...(!tourMode && singles && !h.singleSupplement ? [`${singles} khách ở phòng đơn nhưng chưa có mức phụ thu — tổng đoàn chưa cộng`] : []),
    ...new Set(vehicleWarns.map((w) => `Xe “${w.line.name.split(" · ")[0]}”: ${w.text}`)),
    ...(manual ? [] : overnightWarnings(days, lines)),
    ...(cabinOld.length ? [`${[...new Set(cabinOld.map((l) => l.name))].join(", ")}: giá danh mục là giá cả cabin nhưng đang nhân theo số khách (vốn dư) — bấm “Cập nhật giá danh mục”`] : []),
    ...(stale.length ? [`${stale.length} dòng có giá vốn khác giá danh mục hiện tại — bấm “Cập nhật giá danh mục” hoặc giá gợi ý ở từng dòng`] : []),
    ...(!manual && !tourMode && titleDaysWarning(h.title, days.length) ? [titleDaysWarning(h.title, days.length)!] : []),
  ];
  /** Cách xem dịch vụ (báo giá từ danh mục): theo ngày hoặc bảng tick như sheet — nhớ trên trình duyệt */
  const [view, setViewState] = useState<"days" | "tick">("days");
  useEffect(() => {
    if (localStorage.getItem("quoteView") === "tick") setViewState("tick");
  }, []);
  const setView = (v: "days" | "tick") => {
    setViewState(v);
    localStorage.setItem("quoteView", v);
  };
  /** D24: 2 tab cấp 1 — Itinerary (lịch trình + nội dung gửi khách) / Pricing (tính giá) — nhớ trên trình duyệt */
  const [part, setPartState] = useState<"itinerary" | "pricing">("pricing");
  useEffect(() => {
    if (localStorage.getItem("quotePart") === "itinerary") setPartState("itinerary");
  }, []);
  const setPart = (v: "itinerary" | "pricing") => {
    setPartState(v);
    localStorage.setItem("quotePart", v);
  };
  const cityRegion = useCallback((id: string) => cityById.get(id)?.region, [cityById]);
  /** Thành phố đã chọn ở các ngày (lên đầu ô Điểm đến, làm nút lọc ở Bảng tick) */
  const usedCityIds = [...new Set(days.flatMap((d) => [d.cityId, ...(d.destCityIds ?? [])]).filter((x): x is string => !!x))];
  /** Ô thêm dịch vụ của 1 ngày: lọc theo Overnight + Destinations */
  const dayPickCities = (d?: QuoteDay): { city?: City; alsoCities: City[] } => {
    const all = d ? [d.cityId, ...(d.destCityIds ?? [])].map((id) => (id ? cityById.get(id) : undefined)).filter((c): c is City => !!c) : [];
    return { city: all[0], alsoCities: all.slice(1) };
  };
  /** Ngày chưa chọn điểm đến: gợi ý theo chữ nơi nghỉ cũ, hoặc tên khách sạn phủ đêm đó khớp 1 thành phố */
  const hotelHint = (dayNo: number): City | undefined => {
    const d = days.find((x) => x.dayNo === dayNo);
    const old = cityOfText(d?.overnight, cities ?? []);
    if (old) return old;
    for (const st of staysForNight(dayNo, lines)) {
      const hit = (cities ?? []).find((c) => c.active && cityTerms(c).some((t) => ` ${cityNorm(st.label)} `.includes(` ${t} `)));
      if (hit) return hit;
    }
    return undefined;
  };
  /** Miền hay dùng nhất trong các dòng của 1 ngày (để lọc sẵn khi chọn từ danh mục) */
  const regionOf = (dayNo: number | null): Region | undefined => {
    const count = new Map<Region, number>();
    for (const l of lines) {
      if ((l.dayNo ?? null) !== dayNo || !l.productId) continue;
      const r = productsById.get(l.productId)?.region;
      if (r) count.set(r, (count.get(r) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };

  const payload = useCallback(
    () => ({
      updatedAt: updatedAt.current,
      ...h,
      title: h.title ?? "",
      startDate: h.startDate ?? "",
      singleSupplement: h.singleSupplement ?? null,
      singleGuests: singleGuestsOf(h),
      depositPercent: h.depositPercent ?? null,
      itineraryUrl: h.itineraryUrl ?? "",
      note: h.note ?? "",
      days: days.map((d) => ({
        dayNo: d.dayNo, title: d.title ?? "", meals: d.meals ?? "", overnight: d.overnight ?? "", cityId: d.cityId ?? null, destCityIds: d.destCityIds ?? [], descriptionEn: d.descriptionEn ?? "", imageUrl: d.imageUrl ?? "",
      })),
      introEn: h.introEn ?? "",
      coverImageUrl: h.coverImageUrl ?? "",
      showPrice: h.showPrice ?? true,
      validUntil: h.validUntil ?? "",
      blocks: blocks.filter((b) => b.title.trim() && b.bodyEn.trim()).map(({ key: _k, id: _i, quoteId: _q, ...b }, i) => ({ ...b, sort: i })),
      lines: savable(lines).map(({ key: _k, rowId: _r, id: _i, quoteId: _q, ...l }, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, note: l.note ?? "" })),
      priceLines: priceLines.map(({ key: _k, ...l }) => ({ ...l, label: l.label ?? "" })),
      paxTiers: tiers.filter((t) => t.pax >= 1).map(({ key: _k, ...t }) => ({ pax: t.pax, price: t.auto ? tierCalc.get(t.pax)?.landPerPaxUsd ?? 0 : t.price, auto: !manual && !!t.auto })),
      coverageSkips: skips,
    }),
    [h, days, lines, blocks, priceLines, tiers, tierCalc, manual, skips],
  );

  // --- Chế độ tour mẫu ---
  const [tm, setTm] = useState(() => ({
    code: tourMode?.tour.code ?? "", regions: tourMode?.tour.regions ?? ([] as Region[]), active: tourMode?.tour.active ?? true, half: (tourMode?.tour.durationDays ?? 1) < 1,
    seasonNote: tourMode?.tour.seasonNote ?? "", tags: tourMode?.tour.tags ?? "",
  }));
  const setTour = (patch: Partial<typeof tm>) => {
    setTm((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const tourPayload = () => {
    const p = payload();
    return {
      updatedAt: updatedAt.current, code: tm.code, name: h.title?.trim() || "", durationDays: days.length === 1 && tm.half ? 0.5 : days.length,
      regions: tm.regions, introEn: p.introEn, coverImageUrl: p.coverImageUrl, note: h.note ?? "", active: tm.active,
      seasonNote: tm.seasonNote, tags: tm.tags, pricesChecked: pricesChecked.current,
      days: p.days, blocks: p.blocks,
      lines: tourLinesFromQuote(savable(lines).map(({ key: _k, ...l }) => l), ctx).map((l, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, note: l.note ?? "" })),
    };
  };
  /** Chèn ngày từ tour mẫu: gộp 1 ngày vào ngày này, hoặc chèn các ngày đã chọn thành ngày mới sau ngày này */
  const insertFromTour = (dayNo: number, t: DayTourData, pick: number[], mode: "merge" | "after") => {
    const o = {
      pax, rooms: Math.max(1, h.rooms),
      priceOf: (pid: string, _u: Unit, dn: number | null, nights: number) => { const pr = productsById.get(pid); return pr ? priceOf(pr, dn, nights) : undefined; },
      groupOf,
      vehicleRules: ctx.vehicles,
    };
    if (mode === "merge") {
      const day = days.find((x) => x.dayNo === dayNo);
      if (!day || !pick[0]) return;
      const r = insertDayTour(day, t.tour, t.days, t.lines, days.length, o, pick[0]);
      edit<QuoteDay[]>((ds) => ds.map((x) => (x.dayNo === dayNo ? r.day : x)), setDays);
      edit<Line[]>((ls) => [...ls, ...r.lines.map((l, i) => ({ ...l, key: newKey(), sort: ls.length + i }))], setLines);
      toast.success(`Đã gộp ngày ${pick[0]} của “${t.tour.name}” vào ngày ${dayNo}${r.lines.length ? ` · ${r.lines.length} dịch vụ` : ""}`);
      return;
    }
    if (days.length + pick.length > MAX_QUOTE_DAYS) return void toast.error(`Tối đa ${MAX_QUOTE_DAYS} ngày`);
    const r = insertTourDaysAfter(days, lines, dayNo, t.days, t.lines, pick, o);
    const old = r.lines.filter((l): l is Line => "key" in l);
    const added = r.lines.filter((l) => !("key" in l)).map((l, i) => ({ ...(l as QuoteLine), key: newKey(), sort: lines.length + i }));
    daysRef.current = r.days as QuoteDay[];
    setDays(r.days as QuoteDay[]);
    setLines([...realignAfterInsert(days, lines, r.days as QuoteDay[], old, (id) => productsById.get(id), autoMake), ...added]);
    setDirty(true);
    toast.success(`Đã chèn ${r.added} ngày của “${t.tour.name}” sau ngày ${dayNo}`);
  };

  /** Thay toàn bộ chương trình bằng 1 tour mẫu: ngày, dịch vụ, đoạn nội dung (Bao gồm / Không bao gồm…) */
  const replaceWithTour = (t: DayTourData) => {
    const r = quoteFromTour(t.tour, t.days, t.lines, t.blocks ?? [], {
      pax, rooms: Math.max(1, h.rooms),
      priceOf: (pid: string, _u: Unit, dn: number | null, nights: number) => { const pr = productsById.get(pid); return pr ? priceOf(pr, dn, nights) : undefined; },
      groupOf,
      vehicleRules: ctx.vehicles,
    });
    daysRef.current = r.days;
    setDays(r.days);
    setLines(r.lines.map((l, i) => ({ ...l, key: newKey(), sort: i })));
    if (r.blocks.length) setBlocks(r.blocks.map((b) => ({ ...b, key: newKey() })));
    // Chương trình đang là link ngoài → chuyển sang soạn trong app để khách thấy lịch trình vừa lấy
    setH((x) => ({ ...x, title: x.title?.trim() ? x.title : t.tour.name, itinerarySource: "BUILDER" }));
    setOpenDays(new Set());
    setDirty(true);
    toast.success(`Đã thay bằng “${t.tour.name}” · ${r.days.length} ngày · ${r.lines.length} dịch vụ`);
    // Bản của request → Ref package của request ghi tour này
    if (quote.requestId && !quote.bookingId) void setRequestTourFromQuote(quote.id, t.tour.id).then((x) => { if (x?.error) toast.error(`Chưa ghi Ref package: ${x.error}`); });
  };
  const [replaceOpen, setReplaceOpen] = useState(false);

  // Bản chụp nội dung (bỏ updatedAt) để biết có sửa thêm trong lúc đang lưu không
  const snapshot = useMemo(() => {
    const { updatedAt: _u, ...p } = payload();
    // Tour mẫu: mã, miền, trạng thái, nhãn nằm ngoài payload — sửa lúc đang lưu cũng phải tính là còn thay đổi
    return JSON.stringify(tourMode ? { p, tm } : p);
  }, [payload, tourMode, tm]);
  const snapRef = useRef(snapshot);
  snapRef.current = snapshot;
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  /** Tự lưu tạm dừng sau lỗi (vd. người khác vừa lưu) — tránh ghi đè */
  const autoOff = useRef(false);

  const save = useCallback(
    async (silent = false, quiet = false) => {
      if (savingRef.current) return false;
      savingRef.current = true;
      setSaving(true);
      const snap = snapRef.current;
      const r = tourMode ? await saveTour(tourMode.tour.id, tourPayload(), { quiet }) : await saveQuote(quote.id, payloadRef.current(), { quiet });
      savingRef.current = false;
      setSaving(false);
      if (r.error) {
        toast.error(quiet ? `${r.error} · Đã tạm dừng tự lưu` : r.error);
        if (quiet) autoOff.current = true;
        return false;
      }
      if (r.updatedAt) updatedAt.current = r.updatedAt;
      if (tourMode && pricesChecked.current) { pricesChecked.current = false; setCheckedAt(new Date().toISOString()); }
      // Booking: tính lại thay đổi so với bản đã gửi điều hành theo bản vừa lưu
      if (bookingCtx && !tourMode) void quoteOpsChanges(quote.id).then((c) => c && setOpsChanges(c));
      // Sửa thêm trong lúc lưu → vẫn còn thay đổi chưa lưu
      if (snapRef.current === snap) setDirty(false);
      setSavedAt(new Date().toTimeString().slice(0, 5));
      autoOff.current = false;
      if (!silent) toast.success(tourMode ? "Đã lưu tour" : "Đã lưu báo giá");
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quote.id, payload, tourMode, tm, ctx],
  );

  // Tự lưu (báo giá nháp & tour mẫu) sau 2,5 giây ngừng sửa (không làm mới trang)
  useEffect(() => {
    if (!dirty || !editable || saving || autoOff.current) return;
    const t = setTimeout(() => void save(true, true), 2500);
    return () => clearTimeout(t);
  }, [dirty, snapshot, editable, saving, save]);

  // Rời màn soạn (bấm link trong app, ẩn tab, đóng màn) → lưu ngay, không chờ hết 2,5 giây
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!editable) return;
    /** Lưu nốt thay đổi; chờ lượt lưu đang chạy xong trước */
    const flush = async () => {
      for (let i = 0; savingRef.current && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
      return !dirtyRef.current || (await saveRef.current(true, true));
    };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
      e.preventDefault();
      e.stopPropagation();
      void flush().then((ok) => {
        if (ok || window.confirm("Chưa lưu được thay đổi. Vẫn rời trang?")) router.push(url.pathname + url.search + url.hash);
      });
    };
    const onHide = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current) void flush();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onHide);
      // Đóng màn bằng cách khác (nút Back của trình duyệt…) → vẫn gửi lưu
      if (dirtyRef.current) void flush();
    };
  }, [editable, router]);

  // Ctrl+S để lưu; cảnh báo khi rời trang chưa lưu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editable) {
        e.preventDefault();
        start(async () => {
          await save();
        });
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty, editable, save]);

  const run = (fn: () => Promise<unknown>) => start(async () => void (await fn()));

  // --- Gửi khách: kiểm tra trước, khoá bản + tạo link, rồi soạn tin (quote-send.tsx) ---
  const titleWarn = tourMode ? null : titleDaysWarning(h.title, days.length);
  const sendErrs = sendErrors({
    manual,
    lineCount: lines.length,
    pricedLines: priceLines.filter((l) => l.price > 0).length,
    startDate: h.startDate,
    pricePerPax: manual ? mTotals.pricePerPax : totals.pricePerPax,
    missingItineraryLink: !tourMode && h.itinerarySource === "LINK" && !/^https?:\/\//i.test(h.itineraryUrl ?? ""),
  });
  // Bảng tick: chỗ chương trình cần mà chưa có dịch vụ (không chặn gửi — sales có thể đánh dấu "không cần")
  const cov = useMemo(() => coverage(days, lines, skips), [days, lines, skips]);
  const covGaps = useMemo(() => (manual || tourMode ? [] : coverageGaps(cov)), [manual, tourMode, cov]);
  const tripWarn = tripOff ? [`${tripName} ghi ${tripNowText}, bản này tính cho ${tripLabel({ startDate: h.startDate, pax })}`] : [];
  const sendWarns = manual ? [...tripWarn, ...(titleWarn ? [titleWarn] : [])] : [...tripWarn, ...totals.warnings, ...extraWarnings, ...(covGaps.length ? [`Còn ${covGaps.length} chỗ chương trình cần mà chưa có dịch vụ: ${gapSummary(covGaps)}`] : [])];
  const [sendOpen, setSendOpen] = useState(false);
  /** Tạo RV mới khi chuyến đã đổi → popup chọn theo chuyến hiện tại / giữ như bản này */
  const [sourceOpen, setSourceOpen] = useState(false);
  // Vừa khoá bản này ở bước 1 → trang dựng lại ở trạng thái Đã gửi và mở luôn bước soạn tin
  const [msgOpen, setMsgOpen] = useState(() => {
    const go = openComposeFor === quote.id && quote.status !== "DRAFT";
    if (go) openComposeFor = null;
    return go;
  });
  const quoteVars = {
    price_per_pax: manual ? fmtMoney(mTotals.perPax, mTotals.currency)
      : catalogCurrency(h) === "VND" ? (totals.pricePerPax ? fmtMoney(totals.pricePerPax, "VND") : "")
      : totals.pricePerPaxUsd ? `USD ${totals.pricePerPaxUsd.toLocaleString("en-US")}` : "",
    valid_until: h.validUntil || validUntilDefault ? enDateVar(h.validUntil || validUntilDefault!) : "",
    revision: String(quote.revision),
  };
  const confirmSend = async () => {
    if (dirty && !(await save(true, true))) return false;
    openComposeFor = quote.id;
    const r = await sendQuote(quote.id);
    if (r.error) {
      openComposeFor = null;
      toast.error(r.error);
      return false;
    }
    toast.success(`Đã khoá RV${quote.revision} — soạn tin gửi khách`);
    router.refresh();
    return true;
  };
  /** Bản xem gọn cho bản đã gửi / chỉ xem; bấm "Xem đầy đủ" để mở cả bảng giá vốn */
  /** Bảng tick phóng toàn màn hình */
  const [tickFull, setTickFull] = useState(false);
  const [opsChanges, setOpsChanges] = useState<OpsChanges | undefined>(bookingCtx?.changes);
  const [studioDay, setStudioDay] = useState<StudioSel>(1);
  const [studioFull, setStudioFull] = useState(false);
  // Booking: dòng ↔ dịch vụ điều hành (theo dòng gốc, hoặc cùng sản phẩm + ngày)
  const opsTag = useMemo(() => {
    if (!opsServices?.length) return undefined;
    return (l: Line): OpsTag | undefined => {
      const date = l.dayNo ? dayDate(h.startDate, l.dayNo) : undefined;
      const sv = opsServices.find((x) => l.id && x.quoteLineId === l.id) ?? opsServices.find((x) => l.productId && x.productId === l.productId && (!date || x.date === date))
        ?? opsServices.find((x) => x.description?.trim().toLowerCase() === l.name.trim().toLowerCase() && (!date || !x.date || x.date === date));
      if (!sv) return { label: "Chưa có ở phiếu điều tour", tone: "todo" };
      if (sv.pendingAction) return { label: sv.pendingAction === "CANCEL" ? "Cần huỷ" : "Cần đổi", tone: "change" };
      const tone: OpsTag["tone"] = sv.status === "BOOKED" ? "ok" : sv.status === "PENDING" ? "todo" : sv.status === "DECLINED" || sv.status === "CANCELLED" ? "change" : "wait";
      return { label: SERVICE_STATUS_LABEL[sv.status], tone };
    };
  }, [opsServices, h.startDate]);
  // Tính giá (mockup): giá theo cỡ nhóm dạng cột — ✕ ở đầu cột, xoá có Hoàn tác
  const removeTier = (key: string) => {
    const t = tiers.find((x) => x.key === key);
    if (!t) return;
    edit<Tier[]>((ts) => ts.filter((x) => x.key !== key), setTiers);
    toast(`Đã xoá cỡ nhóm ${t.pax} khách`, { action: { label: "Hoàn tác", onClick: () => edit<Tier[]>((ts) => (ts.some((x) => x.pax === t.pax) ? ts : [...ts, t]), setTiers) } });
  };
  const tiersCompare = (
    <TiersCompare
      tiers={tiers}
      mainPax={pax}
      mainRooms={h.rooms}
      mainUsd={main.landPerPax}
      hasOverseas={main.overseasPerPax > 0}
      mainCostPerPax={(totals.totalCost - totals.singleCost) / Math.max(1, pax)}
      mainMargin={h.marginLand}
      calc={tierCalc}
      usdRate={h.usdRate}
      editable={editable}
      onChange={(key, patch) => edit<Tier[]>((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)), setTiers)}
      onAdd={(n) => edit<Tier[]>((ts) => [...ts, { key: newKey(), pax: n, price: 0, auto: true }], setTiers)}
      onRemove={removeTier}
    />
  );
  // Booking: bản này thành bản chính (nếu chưa) + gửi bản cập nhật Booking form cho điều hành
  const [pushOpen, setPushOpen] = useState(false);
  const pushOps = bookingCtx && bookingCtx.opsSent && (editable || bookingCtx.isMain) && !manual ? () => run(async () => {
    if (dirty && !(await save(true, true))) return;
    setPushOpen(true);
  }) : undefined;
  const confirmPush = (price: boolean) => run(async () => {
    const r = await pushQuoteToOps(quote.id, { price });
    if (r.error) { toast.error(r.error); return; }
    setPushOpen(false);
    toast.success(`Đã gửi điều hành Booking form v${r.version}${price ? " · đã cập nhật giá bán" : ""}`);
    setTickFull(false); setStudioFull(false); router.refresh();
  });
  // Booking · Chương trình: so với bản khách đã xác nhận / đã gửi
  const base = bookingCtx?.base;
  const progChanges = useMemo(() => (base ? programChanges(base, { days, lines }) : undefined), [base, days, lines]);
  const normT = (x?: string) => (x ?? "").trim();
  const commonChanged = !!base && (normT(h.introEn) !== normT(base.introEn) || JSON.stringify(blocks.map((b) => [b.kind, normT(b.title), normT(b.bodyEn)]).sort()) !== JSON.stringify(base.blocks.map((b) => [b.kind, normT(b.title), normT(b.bodyEn)]).sort()));
  const [keepName, setKeepName] = useState<Set<number>>(new Set());
  const changeBanner = (d: QuoteDay) => {
    const c = progChanges?.find((x) => x.dayNo === d.dayNo);
    if (!c || !base) return null;
    const what = c.hotel ? `khách sạn ${c.hotel.from} → ${c.hotel.to}` : [c.fields.join(", "), c.added.length ? `thêm ${c.added.join(", ")}` : "", c.removed.length ? `bỏ ${c.removed.join(", ")}` : ""].filter(Boolean).join(" · ");
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
        <b>{c.kind === "new" ? "Ngày này có thêm" : "Ngày này đã đổi"} so với RV{base.revision} ({base.label}):</b> {what || "nội dung"}
        {c.hotel?.inText && !keepName.has(d.dayNo) && editable && (
          <> — nội dung còn nhắc {c.hotel.from}: <button type="button" className="font-medium underline underline-offset-2" onClick={() => setDay(d.dayNo, { descriptionEn: replaceName(d.descriptionEn ?? "", c.hotel!.from, c.hotel!.to) })}>Thay bằng tên mới</button> · <button type="button" className="font-medium underline underline-offset-2" onClick={() => setKeepName((x) => new Set(x).add(d.dayNo))}>Giữ nguyên</button></>
        )}
      </div>
    );
  };
  // Tour mẫu: "Dùng cho request…" + thẻ "Đang dùng tour này"
  const tourUseButton = tourMode && tourMode.requestOptions && tourMode.requestOptions.length > 0
    ? <UseTourButton tourId={tourMode.tour.id} options={tourMode.requestOptions} beforeUse={async () => !dirty || (await save(true))} />
    : undefined;
  const tourUsageCard = tourMode?.usage && (
    <div className="rounded-xl border bg-card p-4 text-sm">
      <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Đang sử dụng</p>
      <p className="mt-1">{tourMode.usage.requests} request · {tourMode.usage.bookings} booking đã chép tour lúc tạo báo giá.</p>
      <p className="mt-1 font-medium">Sửa tour mẫu không tự đổi các bản đó.</p>
      {tourMode.usage.drafts > 0 && <p className="mt-1 text-xs text-muted-foreground">{tourMode.usage.drafts} request còn bản nháp</p>}
    </div>
  );
  const tiersCard = (
    <PaxTiersCard
      tiers={tiers}
      mainPax={pax}
      main={main}
      mainMargin={manual ? null : totals.marginPct}
      manual={manual}
      usdRate={h.usdRate}
      calc={tierCalc}
      editable={editable}
      onChange={(key, patch) => edit<Tier[]>((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)), setTiers)}
      onAdd={(n) => edit<Tier[]>((ts) => [...ts, { key: newKey(), pax: n, price: 0, auto: !manual }], setTiers)}
      onRemove={(key) => edit<Tier[]>((ts) => ts.filter((t) => t.key !== key), setTiers)}
    />
  );
  // Tab Pricing (theo mockup): chip cài đặt trên bảng tick → khối Khách & cài đặt giá (cùng ô với "Chuyến đi & cài đặt giá")
  const depositPct = h.depositPercent ?? margins.depositPercent ?? 30;
  const settingsLabel = [
    h.startDate ? `${h.startDate.slice(8, 10)}/${h.startDate.slice(5, 7)}` : "chưa có ngày đến",
    `${days.length} ngày`,
    `${h.adults} NL${h.children ? ` + ${h.children} TE` : ""}`,
    `${h.rooms} phòng`,
    `lãi ${h.marginLand}%`,
    `tỉ giá ${h.usdRate.toLocaleString("vi-VN")}`,
    `cọc ${depositPct}%`,
  ].join(" · ");
  const pctInput = (v: number, set: (n: number) => void, warn?: boolean, label?: string) => (
    <span className="flex items-center gap-1"><NumInput aria-label={label} value={v} step={0.5} disabled={!editable} onChange={(x) => set(Math.min(90, x))} className={cn("h-9 w-16", warn && "border-amber-500")} />%</span>
  );
  const settingsPanel = (
    <div className="space-y-3">
      {/* Hàng 1: chuyến đi + ghi chú nội bộ */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <SetFld label="Ngày đi" hint={h.startDate ? `${days.length} ngày · về ${dayLabel(dayDate(h.startDate, days.length))}` : `${days.length} ngày`}>
          <Input type="date" aria-label="Ngày đi" value={h.startDate ?? ""} disabled={!editable} onChange={(e) => setHeader({ startDate: e.target.value || undefined })} className="h-9 w-36" />
        </SetFld>
        <SetFld label="Số ngày" className="w-14">
          <DaysInput value={days.length} disabled={!editable} onCommit={changeDayCount} />
        </SetFld>
        <SetFld label="Người lớn"><NumInput aria-label="Người lớn" value={h.adults} min={1} disabled={!editable} onChange={(v) => setGuests({ adults: Math.max(1, v) })} className="h-9 w-16" /></SetFld>
        <SetFld label="Trẻ em"><NumInput aria-label="Trẻ em" value={h.children} disabled={!editable} onChange={(v) => setGuests({ children: v })} className="h-9 w-16" /></SetFld>
        {!manual && <SetFld label="Phòng"><NumInput aria-label="Số phòng" value={h.rooms} disabled={!editable} onChange={(v) => setHeader({ rooms: v })} className="h-9 w-16" /></SetFld>}
        {!tourMode && (
          <SetFld label="Ghi chú nội bộ" className="min-w-56 flex-1">
            <Input aria-label="Ghi chú nội bộ" value={h.note ?? ""} disabled={!editable} onChange={(e) => setHeader({ note: e.target.value })} className="h-9" />
          </SetFld>
        )}
      </div>
      {/* Hàng 2: cài đặt giá */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 border-t pt-3">
        {manual ? (
          <SetFld label="Đơn vị giá">
            <select aria-label="Đơn vị giá" value={h.currency} disabled={!editable} onChange={(e) => setHeader({ currency: e.target.value as QuoteCurrency })} className="h-9 rounded-md border bg-card px-2 text-sm disabled:opacity-60">
              {QUOTE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </SetFld>
        ) : (
          <>
            {!tourMode && (
              <SetFld label="Báo khách bằng">
                <select aria-label="Tiền tệ báo khách" value={catalogCurrency(h)} disabled={!editable} onChange={(e) => setHeader({ currency: e.target.value as QuoteCurrency })} className="h-9 rounded-md border bg-card px-2 text-sm disabled:opacity-60">
                  <option value="USD">USD</option>
                  <option value="VND">VND</option>
                </select>
              </SetFld>
            )}
            <SetFld label="Lãi land (trên giá bán)" hint={`= ${markupOf(h.marginLand)} trên vốn · tối thiểu ${minMargin}%`}>{pctInput(h.marginLand, (v) => setHeader({ marginLand: v }), h.marginLand < minMargin, "% lãi land")}</SetFld>
            <SetFld label="Lãi vé MB">{pctInput(h.marginFlight, (v) => setHeader({ marginFlight: v }), false, "% lãi vé máy bay")}</SetFld>
            <SetFld label="Lãi tour NN">{pctInput(h.marginOverseas, (v) => setHeader({ marginOverseas: v }), false, "% lãi tour nước ngoài")}</SetFld>
          </>
        )}
        <SetFld label="Tỉ giá USD"><MoneyInput aria-label="Tỉ giá USD" value={h.usdRate} disabled={!editable} onChange={(v) => setHeader({ usdRate: Math.max(1, v) })} className="h-9 w-28" /></SetFld>
        <SetFld label="Cọc">
          <span className="flex items-center gap-1">
            <Input aria-label="% cọc" type="number" {...selectAllProps} inputMode="decimal" min={0} max={100} value={h.depositPercent ?? ""} placeholder={`${margins.depositPercent ?? 30}`} disabled={!editable}
              onChange={(e) => setHeader({ depositPercent: e.target.value === "" ? undefined : Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} className="h-9 w-16 tabular-nums" />%
          </span>
        </SetFld>
        {/* Tour mẫu: phụ thu tự tính ở "Giá từ", không nhập */}
        {!tourMode && (
          <>
            <SetFld label={`Phụ thu phòng đơn (${ssCur})`} className="w-52" hint={manual || (!ssSuggest && !h.singleSupplement) ? undefined : ssSuggest === (h.singleSupplement ?? 0) ? "tự tính theo khách sạn" : <>{h.singleSupplement ? "sửa tay" : "chưa có"}{ssSuggest > 0 && <> · tự tính {ssText(ssSuggest)} {editable && <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => setHeader({ singleSupplement: ssSuggest })}>Dùng</button>}</>}</>}>
              <MoneyInput aria-label="Phụ thu phòng đơn" value={ssRate > 0 ? Math.round((h.singleSupplement ?? 0) / ssRate) : 0} disabled={!editable || ssRate <= 0} onChange={(v) => setHeader({ singleSupplement: v ? Math.round(v * ssRate) : undefined })} className="h-9 w-32" />
            </SetFld>
            <SetFld label="Khách ở phòng đơn" className="w-44" hint={singles > 0 && h.singleSupplement ? `+ ${fmtMoney(singleUnit(h) * singles, ssCur)} → tổng ${manual ? fmtMoney(mTotals.total, mTotals.currency) : ssCur === "VND" ? fmtMoney(totals.totalPrice, "VND") : fmtMoney(totals.totalUsd, "USD")}` : undefined}>
              <NumInput aria-label="Khách ở phòng đơn" value={h.singleGuests ?? 0} disabled={!editable} onChange={(v) => setHeader({ singleGuests: Math.min(pax, Math.max(0, Math.round(v))) })} className="h-9 w-16" />
            </SetFld>
          </>
        )}
      </div>
    </div>
  );
  // Bản đã khoá (đã gửi / chỉ xem): hiện như thường, chỉ đọc — thêm thanh trạng thái gửi khách ở đầu
  const lockedView = !editable && !tourMode;
  /** Tour mẫu / bản xem đầy đủ hiện mọi phần như cũ */
  /** "all" còn cho chế độ cũ (mọi phần 1 trang) — nay tour mẫu cũng dùng tab */
  const P = part as "itinerary" | "pricing" | "all";
  const showIt = P !== "pricing";
  const showPr = P !== "itinerary";
  /** Bản nháp của booking: chọn kiểu của tab đang mở (hàng riêng trên nội dung tab) */
  const modeRow = !tourMode && (P === "itinerary" ? sourceOptions.length > 1 : P === "pricing" ? modeOptions.length > 1 : false) && (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{P === "itinerary" ? "Chương trình" : "Cách tính"}</span>
      {P === "itinerary"
        ? <Seg hideLabel label="Chương trình" value={h.itinerarySource ?? "BUILDER"} disabled={!editable} options={sourceOptions.map((m) => [m, m === "LINK" ? "Link ngoài" : "Soạn trong app"] as const)} onChange={(m) => setHeader({ itinerarySource: m as ItinerarySource })} />
        : <Seg hideLabel label="Cách tính" value={h.pricingMode} disabled={!editable} options={modeOptions.map((m) => [m, m === "MANUAL" ? "Giá tay" : "Danh mục"] as const)} onChange={(m) => setMode(m as PricingMode)} />}
    </div>
  );
  /** Báo giá từ danh mục của request / booking: tab Pricing chỉ còn Bảng tick (mockup) — không thẻ Theo ngày, không cột giá bên phải */
  const studio = !manual;
  const studioPricing = studio && P === "pricing";
  /** Giá tay · Tính giá: bố cục phẳng như Bảng tick — không cột giá bên phải, thanh tổng dính đáy */
  const manualFlat = manual && !tourMode && P === "pricing";
  const noAside = studioPricing || manualFlat;
  /** Itinerary là link ngoài (Drive…): không soạn nội dung ngày / chương trình trong app */
  const linkIt = !tourMode && h.itinerarySource === "LINK";
  /** Cài đặt giá thu gọn: 1 dòng tóm tắt; tự mở khi có số cần xem lại */
  const depositShown = h.depositPercent ?? margins.depositPercent ?? 30;
  const priceSummary = manual
    ? [h.currency, `tỉ giá USD ${h.usdRate.toLocaleString("vi-VN")}`, `cọc ${depositShown}%`, h.singleSupplement ? `phòng đơn ${money(h.singleSupplement)}đ` : null].filter(Boolean).join(" · ")
    : [
        `LN land ${h.marginLand}%${h.marginLand < minMargin ? ` (tối thiểu ${minMargin}%)` : ""}`,
        totals.cost.FLIGHT > 0 ? `vé MB ${h.marginFlight}%` : null,
        totals.cost.OVERSEAS > 0 ? `tour nước ngoài ${h.marginOverseas}%` : null,
        `tỉ giá ${h.usdRate.toLocaleString("vi-VN")}`,
        `cọc ${depositShown}%`,
        h.singleSupplement ? `phòng đơn ${money(h.singleSupplement)}đ` : null,
      ].filter(Boolean).join(" · ");
  const priceAttention = !manual && h.marginLand < minMargin;
  const lockedNote = quote.status === "SENT" ? "Đã gửi khách — bản này được khoá để giữ đúng giá đã báo." : quote.status === "DECLINED" ? "Bản này đã đánh dấu không dùng." : quote.status === "ACCEPTED" ? "Khách đã chốt bản này." : "";
  const dayLines = (dayNo: number | null) => lines.filter((l) => (l.dayNo ?? null) === dayNo);

  /** Đoạn có sẵn cho nội dung ngày: gợi ý từ dịch vụ trong ngày + nội dung các tour ½ / 1 ngày */
  const snippetsFor = (dayNo: number): Snippet[] => {
    const sug = suggestDescription(dayNo, lines, (id) => products.find((p) => p.id === id)?.descriptionEn);
    return [
      ...(sug ? [{ label: "Gợi ý từ dịch vụ trong ngày", text: sug, group: "Từ danh mục" }] : []),
      ...tourList.flatMap((t) => t.days.filter((x) => x.descriptionEn?.trim()).map((x) => ({ label: [t.tour.name, x.title].filter(Boolean).join(" · "), text: x.descriptionEn!, group: "Tour ½ / 1 ngày" }))),
    ];
  };
  const dayContent = (d: QuoteDay, rows?: number) => (
    <DayContent label={`Mô tả ngày ${d.dayNo}`} value={d.descriptionEn ?? ""} onChange={(v) => setDay(d.dayNo, { descriptionEn: v })}
      images={d.imageUrl ?? ""} onImages={(v) => setDay(d.dayNo, { imageUrl: v })} disabled={!editable} snippets={snippetsFor(d.dayNo)} rows={rows} />
  );
  const overnightField = (d: QuoteDay) => (
    <CityCombo dayNo={d.dayNo} value={d.cityId} legacy={d.cityId ? undefined : d.overnight} disabled={!editable} cities={cities ?? []} used={usedCityIds}
      hint={!d.cityId ? hotelHint(d.dayNo) : undefined}
      onChange={(c) => setDay(d.dayNo, { cityId: c?.id, overnight: c ? c.nameEn : undefined })} />
  );
  /** Chế độ "Cả chương trình": ô soạn gọn của 1 ngày (tiêu đề · nơi nghỉ · bữa · nội dung) */
  const dayCompact = (d: QuoteDay) => (
    <div className="grid gap-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_13rem_auto]">
        <Input aria-label={`Tiêu đề ngày ${d.dayNo}`} value={d.title ?? ""} disabled={!editable} onChange={(e) => setDay(d.dayNo, { title: e.target.value })} placeholder="Tiêu đề" className={cn("font-medium", !d.title && "border-amber-500")} />
        {overnightField(d)}
        <Meals value={d.meals} disabled={!editable} onChange={(m) => setDay(d.dayNo, { meals: m })} />
      </div>
      {dayContent(d, 4)}
    </div>
  );
  /** Ô của 1 ngày (tiêu đề, bữa, điểm đến, nội dung gửi khách) — dùng ở thẻ ngày và ở chương trình dưới Bảng tick */
  const dayFields = (d: QuoteDay) => (
    <>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto_14rem]">
                    <Input aria-label={`Tiêu đề ngày ${d.dayNo}`} value={d.title ?? ""} disabled={!editable} onChange={(e) => setDay(d.dayNo, { title: e.target.value })} placeholder="Tiêu đề ngày (tiếng Anh), vd: Hanoi Arrival" />
                    <Meals value={d.meals} disabled={!editable} onChange={(m) => setDay(d.dayNo, { meals: m })} />
                    {overnightField(d)}
                  </div>
                  <details className="group rounded-md border bg-muted/20 px-3 py-2" open={!!d.descriptionEn}>
                    <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Nội dung (tiếng Anh){d.descriptionEn ? "" : " — chưa có mô tả"}</summary>
                    <div className="mt-2 grid gap-2">
                      {dayContent(d, 5)}
                    </div>
                  </details>
    </>
  );
  // Bao gồm tự sinh từ Tính giá (đoạn có tiêu đề cố định — sinh lại thì thay, đoạn tự thêm giữ nguyên)
  const autoInc = useMemo(() => includedFromLines(lines, days), [lines, days]);
  const autoNow = blocks.filter(isAutoIncluded);
  const autoStale = autoNow.length > 0 && JSON.stringify(autoNow.map((b) => [b.title, b.bodyEn])) !== JSON.stringify(autoInc.map((b) => [b.title, b.bodyEn]));
  const applyAutoIncluded = () => edit<Block[]>((bs) => {
    const rest = bs.filter((b) => !isAutoIncluded(b));
    const at = Math.max(0, rest.findIndex((b) => b.kind === "INCLUDED"));
    const gen = autoInc.map((x) => ({ key: newKey(), kind: "INCLUDED" as const, title: x.title, bodyEn: x.bodyEn, sort: 0 }));
    const out = rest.some((b) => b.kind === "INCLUDED") ? [...rest.slice(0, at), ...gen, ...rest.slice(at)] : [...rest, ...gen];
    return out.map((b, i) => ({ ...b, sort: i }));
  }, setBlocks);
  const programCard = (
    <ProgramCard
      autoIncluded={!manual && autoInc.length ? { count: autoNow.length, stale: autoStale, apply: applyAutoIncluded } : undefined}
      customerName={customerName}
      isTour={!!tourMode}
      h={h}
      setHeader={setHeader}
      blocks={blocks}
      setBlocks={(fn) => edit<Block[]>(fn, setBlocks)}
      library={library}
      editable={editable}
    />
  );
  /** Itinerary 3 cột: trình soạn 1 ngày (mockup) — bữa ăn đồng bộ với Tính giá */
  const dayEditor = (d: QuoteDay) => {
    return (
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_15rem]">
          <SetFld label="Tiêu đề">
            <Input aria-label={`Tiêu đề ngày ${d.dayNo}`} value={d.title ?? ""} disabled={!editable} onChange={(e) => setDay(d.dayNo, { title: e.target.value })} placeholder="vd: Hanoi Arrival" className={cn(!d.title && "border-amber-500")} />
          </SetFld>
          <SetFld label="Overnight">
            {overnightField(d)}
          </SetFld>
          <SetFld label="Bữa">
            <Meals value={d.meals} disabled={!editable} onChange={(m) => setDay(d.dayNo, { meals: m })} />
          </SetFld>
        </div>
        <SetFld label="Nội dung">{dayContent(d)}</SetFld>
      </div>
    );
  };
  /** Tab Chương trình: thẻ Phần chung dưới trình soạn ngày (mockup) — tóm tắt + giá gửi khách */
  const blockPreview = (k: BlockKind) => {
    const bs = blocks.filter((b) => b.kind === k);
    return bs.length ? bs.map((b) => b.title).filter(Boolean).join(" · ") || `${bs.length} đoạn` : "chưa có";
  };
  const studioSide = (
    <section aria-label="Phần chung" className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
        <h3 className="flex items-center gap-1 font-semibold">Phần chung<InfoTip>{tourMode ? "Chép sang báo giá khi request chọn tour này." : "Khách đọc ở đầu / cuối chương trình."}</InfoTip></h3>
      </div>
      <ul className="divide-y text-sm">
        {[
          { label: tourMode ? "Lời giới thiệu tour · ảnh bìa" : "Tên tour · lời mở đầu · ảnh bìa", detail: [h.title || "chưa có tên tour", h.introEn ? null : "chưa có mở đầu", h.coverImageUrl ? null : "chưa có ảnh bìa"].filter(Boolean).join(" · "), ok: !!h.title && !!h.introEn },
          { label: BLOCK_KIND_LABEL.INCLUDED, detail: blockPreview("INCLUDED"), ok: blocks.some((b) => b.kind === "INCLUDED"), auto: true },
          { label: BLOCK_KIND_LABEL.EXCLUDED, detail: blockPreview("EXCLUDED"), ok: blocks.some((b) => b.kind === "EXCLUDED") },
          { label: `${BLOCK_KIND_LABEL.BEFORE_YOU_GO} · ${BLOCK_KIND_LABEL.POLICY}`, detail: [blockPreview("BEFORE_YOU_GO"), blockPreview("POLICY")].join(" · "), ok: blocks.some((b) => b.kind === "POLICY") },
          ...(tourMode ? [{ label: "Gợi ý thời điểm · nhãn tìm kiếm", detail: [tm.seasonNote, tm.tags].filter(Boolean).join(" · ") || "chưa có", ok: !!(tm.seasonNote || tm.tags) }] : []),
        ].map((x) => (
          <li key={x.label} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap">
            <span className="min-w-0 font-medium sm:shrink-0">{x.label}</span>
            {"auto" in x && !manual && autoNow.length > 0 && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", autoStale ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900")}>tự sinh từ Tính giá · {autoNow.length} dòng</span>}
            {"auto" in x && !manual && editable && autoInc.length > 0 && (autoNow.length === 0 || autoStale) && <Button variant="ghost" size="sm" className="h-7 shrink-0 text-primary" onClick={applyAutoIncluded}>{autoNow.length ? "Cập nhật" : "Tự sinh"}</Button>}
            <span className={cn("min-w-0 flex-1 truncate text-right text-xs", x.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")} title={x.detail}>{x.ok && x.label.startsWith("Tên tour") ? "✓" : x.detail}</span>
            <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={() => setStudioDay("common")}>{"auto" in x ? (editable ? "Xem / sửa" : "Xem") : editable ? "Sửa" : "Xem"}</Button>
          </li>
        ))}
        <li className={cn("flex flex-wrap items-center gap-3 rounded-b-xl px-4 py-2.5", !manual && covGaps.length ? "bg-amber-50/70 dark:bg-amber-500/5" : "")}>
          <span className="shrink-0 font-medium">Giá gửi khách</span>
          <span className="min-w-0 flex-1 text-right text-xs">
            {bookingCtx && bookingCtx.soldUsd > 0 && !manual ? (
              <span className={cn(avgUsd > bookingCtx.soldUsd ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
                đã chốt USD {bookingCtx.soldUsd.toLocaleString("en-US")} · dịch vụ hiện tại USD {avgUsd.toLocaleString("en-US")}
                {avgUsd !== bookingCtx.soldUsd && ` (${avgUsd > bookingCtx.soldUsd ? "+" : ""}${(avgUsd - bookingCtx.soldUsd).toLocaleString("en-US")})`}
              </span>
            ) : !manual && covGaps.length > 0
              ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">giá còn tạm — {covGaps.length} chỗ thiếu ở Tính giá</span>
              : tourMode ? <b className="text-sm tabular-nums">{grid.length ? `từ USD ${Math.min(...grid.map((g) => g.pricePerPaxUsd)).toLocaleString("en-US")} / khách` : "chưa có giá"}</b>
              : <b className="text-sm tabular-nums">{manual ? (mTotals.perPax > 0 ? `${fmtMoney(mTotals.perPax, mTotals.currency)} / khách` : "chưa nhập giá") : avgUsd > 0 ? `USD ${avgUsd.toLocaleString("en-US")} / khách` : "chưa có giá"}</b>}
            {h.showPrice === false && <span className="ml-2 text-muted-foreground">không hiện trên chương trình</span>}
          </span>
          {bookingCtx && bookingCtx.soldUsd > 0 && avgUsd > bookingCtx.soldUsd && editable
            ? <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={() => setSendOpen(true)}>Báo phụ thu</Button>
            : <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={() => setPart("pricing")}>Tính giá</Button>}
        </li>
      </ul>
    </section>
  );
  /** Tour mẫu: thông tin tour + gợi ý thời điểm / nhãn tìm kiếm + phần chung */
  const tourCommon = tourMode && (
    <div className="space-y-4">
      <div id="tour-info"><TourHeaderCard
              lineRegions={regionsOfLines(lines, (pid) => productsById.get(pid)?.region)}
              h={h}
              setHeader={setHeader}
              tm={tm}
              setTour={setTour}
              days={days.length}
              onDays={changeDayCount}
              editable={editable}
            /></div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 sm:p-5">
        <SetFld label="Gợi ý thời điểm"><Input aria-label="Gợi ý thời điểm" value={tm.seasonNote} disabled={!editable} onChange={(e) => setTour({ seasonNote: e.target.value })} placeholder="vd. Tháng 10–4 · tránh Tết" /></SetFld>
        <SetFld label="Nhãn tìm kiếm"><Input aria-label="Nhãn tìm kiếm" value={tm.tags} disabled={!editable} onChange={(e) => setTour({ tags: e.target.value })} placeholder="vd. Bắc → Nam, văn hoá, biển" /></SetFld>
      </div>
      {programCard}
    </div>
  );
  /** Chọn "Phần chung": tên tour + phần mở đầu / các đoạn */
  const commonEditor = tourMode ? tourCommon : (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <SetFld label="Tên tour">
          <Input aria-label="Tên tour" value={h.title ?? ""} disabled={!editable} onChange={(e) => setHeader({ title: e.target.value })} placeholder="7D Northern Vietnam Highlights" className={cn(titleWarn && "border-amber-500")} />
        </SetFld>
        {titleWarn && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="size-3.5" />{titleWarn}
            {editable && <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => setHeader({ title: fixTitleDays(h.title ?? "", days.length) })}>Sửa thành “{fixTitleDays(h.title ?? "", days.length)}”</Button>}
          </p>
        )}
      </div>
      {programCard}
    </div>
  );
  const [openDays, setOpenDays] = useState<Set<number>>(() => new Set());
  /** Tour mẫu: form thông tin tour thu gọn (mở khi tour chưa có tên); ngày gập 1 dòng, mở sẵn ngày 1 */
  const [tourOpenDays, setTourOpenDays] = useState<Set<number>>(() => new Set([1]));
  const openTourDay = (n: number) => {
    setTourOpenDays((x) => new Set(x).add(n));
    requestAnimationFrame(() => document.querySelector(`[data-day="${n}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  /** Tab Chương trình / Tính giá (dạng thẻ) + công cụ của tab (cách tính / nguồn, toàn màn hình) */
  const tabsList = (
          <div role="tablist" aria-label="Chương trình & Tính giá" className="-mb-px flex gap-1">
            {([["itinerary", "Chương trình", linkIt ? "link ngoài" : `${days.filter((d) => dayFlag(d) === "ok").length}/${days.length} `], ["pricing", "Tính giá", manual ? (mTotals.perPax > 0 ? `${fmtMoney(mTotals.perPax, mTotals.currency)}/khách` : "giá tay") : tourMode ? (grid.length ? `từ USD ${Math.min(...grid.map((g) => g.pricePerPaxUsd)).toLocaleString("en-US")}` : "từ danh mục") : [totals.pricePerPaxUsd > 0 ? `USD ${totals.pricePerPaxUsd.toLocaleString("en-US")}` : "từ danh mục", covGaps.length ? `thiếu ${covGaps.length}` : null].filter(Boolean).join(" · ")]] as const).map(([k, label, sub]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={part === k}
                onClick={() => setPart(k)}
                className={cn("inline-flex items-baseline gap-1.5 rounded-t-lg border border-b-0 px-4 py-2.5 text-sm transition-colors", part === k ? "border-border bg-card font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
              >
                {label} <span className={cn("text-xs font-normal", part === k ? "text-muted-foreground" : "opacity-80")}>{sub}</span>
              </button>
            ))}
          </div>
  );
  /** Công cụ của tab: toàn màn hình (cách tính / nguồn chuyển vào menu ⋯ — ít khi đổi, giữ thanh 1 dòng) */
  const tabTools = ((part === "pricing" && studio) || (part === "itinerary" && !linkIt)) && (
    <Button size="sm" onClick={() => (part === "pricing" ? setTickFull(true) : setStudioFull(true))} title="Phím F"><Maximize2 /> Phóng to <kbd className="ml-1 rounded border border-white/40 px-1 text-[10px]">F</kbd></Button>
  );
  /** Cách tính / nguồn chương trình (menu ⋯; tour mẫu vẫn hiện ô chọn ở hàng tab) */

  return (
    <div className="space-y-4">
      {/* Thanh công cụ */}
      {tourMode ? (
        <div className="z-10 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background/95 px-4 py-3 backdrop-blur md:sticky md:top-[6.5rem] md:-mx-6 md:px-6">
          <div className="min-w-0 flex-1 max-sm:basis-full">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className={cn("min-w-0 truncate text-xl font-semibold tracking-tight", !h.title && "text-muted-foreground italic")}>{h.title || "Chưa có tên tour"}</h1>
              <Pill tone={tm.active ? "green" : "gray"}>{tm.active ? "Đang dùng" : "Ngưng dùng"}</Pill>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              {[tm.code ? <span key="c" className="font-mono text-xs">{tm.code}</span> : null,
                days.length === 1 ? (tm.half ? "½ ngày" : "1 ngày") : `${days.length}N${days.length - 1}Đ`,
                tm.regions.length ? regionsLabel(tm.regions, false) : null,
                `xem thử ${pax} khách · đến ${h.startDate ? fmtDate(h.startDate) : "—"}`,
              ].filter(Boolean).map((x, i) => <span key={i} className="contents">{i > 0 && <span aria-hidden>·</span>}{x}</span>)}
              <span aria-hidden>·</span>
              <button type="button" onClick={() => { setPart("itinerary"); setStudioDay("common"); }} className="font-medium text-primary hover:underline">
                {editable ? "sửa thông tin" : "xem thông tin"}
              </button>
              {tourMode.usage && <><span aria-hidden>·</span><span>dùng trong {tourMode.usage.requests} request · {tourMode.usage.bookings} booking</span></>}
              {(() => {
                const age = checkedAt ? Math.floor((Date.now() - new Date(checkedAt).getTime()) / 86_400_000) : undefined;
                const stale = age === undefined || age > 30;
                return <><span aria-hidden>·</span><span className={cn("rounded-full px-2 text-xs font-medium", stale ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground")}>
                  {age === undefined ? "Chưa kiểm giá" : `Giá kiểm lại ${age === 0 ? "hôm nay" : `${age} ngày trước`}`}
                  {editable && stale && <> · <button type="button" onClick={refreshPrices} className="font-semibold underline underline-offset-2">Cập nhật giá</button></>}
                </span></>;
              })()}
              {!editable && <span className="inline-flex items-center gap-1 text-xs"><Lock className="size-3" /> Chỉ xem</span>}
              {editable && <span className={cn("text-xs", dirty ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{saving ? "Đang lưu…" : dirty ? "● Có thay đổi" : savedAt ? `Đã lưu ${savedAt}` : "Đã lưu"}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <>
                <Button variant="outline" size="sm" onClick={refreshPrices} disabled={pending} title="Lấy lại giá vốn theo ngày và số khách xem thử">
                  <RefreshCw /> <span className="max-sm:sr-only">Cập nhật giá</span>
                </Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => run(async () => { if (dirty && !(await save(true))) return; const r = await duplicateTour(tourMode.tour.id); if (r?.error) toast.error(r.error); })}>
                  <Copy /> <span className="max-sm:sr-only">Chép tour</span>
                </Button>
              </>
            )}
          </div>
        </div>
      ) : (
      <div className="sticky top-[6.5rem] z-20 -mx-4 flex flex-wrap items-end gap-x-3 gap-y-1 border-b bg-background/95 px-4 pt-2 backdrop-blur md:-mx-6 md:px-6">
        <div className="flex items-center gap-2 pb-2">
          {revisionPicker ? <>{revisionPicker}</> : <><span className="font-mono text-sm font-semibold">RV{quote.revision}</span>
          <ToneBadge t={quote.status === "DRAFT" ? "amber" : quote.status === "SENT" ? "blue" : quote.status === "ACCEPTED" ? "green" : "gray"}>{(quote.bookingId ? BOOKING_QUOTE_STATUS_LABEL : QUOTE_STATUS_LABEL)[quote.status]}</ToneBadge></>}
          {!editable && <span title={lockedNote || "Chỉ xem"} aria-label={lockedNote || "Chỉ xem"} className="text-muted-foreground"><Lock className="size-3.5" /></span>}
        </div>
        {tabsList}
        <div className="ml-auto flex flex-wrap items-center gap-2 pb-2">
          {editable && <span className={cn("text-xs", dirty ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")} title="Tự lưu sau vài giây ngừng sửa · Ctrl+S để lưu ngay">{saving ? "Đang lưu…" : dirty ? "● Có thay đổi" : savedAt ? `Đã lưu ${savedAt}` : "Đã lưu"}</span>}
          {acceptSlot && <span className="contents">{acceptSlot}</span>}
          {canRevise && quote.status !== "DRAFT" && <ShareButton quoteId={quote.id} token={shareToken} onChange={setShareToken} viewCount={quote.viewCount ?? 0} lastViewedAt={quote.lastViewedAt} draft={false} />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label="Thao tác khác" disabled={pending}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto whitespace-nowrap">
              <DropdownMenuItem asChild><a href={`/program-preview/${quote.id}`} target="_blank" rel="noreferrer"><Eye /> Preview</a></DropdownMenuItem>
              {canRevise && quote.status !== "DRAFT" && <DropdownMenuItem onSelect={() => setMsgOpen(true)}><MessageCircle /> Tin nhắn kèm link</DropdownMenuItem>}
                {hasDayTours && (
                  <DropdownMenuItem onSelect={() => setReplaceOpen(true)}><MapPinned /> Thay tour mẫu</DropdownMenuItem>
                )}
                {editable && !manual && (
                  <DropdownMenuItem onSelect={refreshPrices}><RefreshCw /> Cập nhật giá</DropdownMenuItem>
                )}
                {canSaveAsTour && !manual && (
                  <DropdownMenuItem
                    onSelect={() =>
                      run(async () => {
                        const name = prompt("Tên tour mẫu:", h.title ?? "");
                        if (name === null) return;
                        if (dirty && editable && !(await save(true))) return;
                        const r = await saveQuoteAsTour(quote.id, name);
                        if (r?.error) toast.error(r.error);
                      })
                    }
                  >
                    <MapIcon /> Lưu làm tour mẫu
                  </DropdownMenuItem>
                )}
                {canRevise && quote.status === "SENT" && (
                  <DropdownMenuItem onSelect={() => run(async () => { const r = await declineQuote(quote.id); if (r.error) toast.error(r.error); else router.refresh(); })}>
                    <Ban /> Bỏ bản này
                  </DropdownMenuItem>
                )}
                {editable && (
                  <DropdownMenuItem variant="destructive" onSelect={() => run(async () => { if (!confirm(`Xoá bản nháp RV${quote.revision}?`)) return; const r = await deleteQuote(quote.id); if (r?.error) toast.error(r.error); })}>
                    <Trash2 /> Xoá bản nháp
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          {editable && (
            <Button size="sm" variant={sendErrs.length ? "outline" : "default"} disabled={pending} title={sendErrs.length ? `Chưa gửi được: ${sendErrs.join(" · ")}` : undefined} onClick={() => setSendOpen(true)}>
              <Send /> Gửi báo giá
            </Button>
          )}
          {tabTools}
        </div>
      </div>
      )}

      {!tourMode && notice}
      {editable && tripOff && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 basis-60">{tripName} ghi <b>{tripNowText}</b>, bản này tính cho {tripLabel({ startDate: h.startDate, pax })}</span>
          <Button size="sm" variant="outline" className="bg-card" onClick={applyTrip}>Áp dụng</Button>
        </div>
      )}
      {!tourMode && hasDayTours && (
        <ReplaceTourDialog open={replaceOpen} onOpenChange={setReplaceOpen} tours={tourList} current={{ days: days.length, lines: lines.length, link: h.itinerarySource === "LINK", request: !!quote.requestId && !quote.bookingId }} onReplace={replaceWithTour} />
      )}
      {bookingCtx && pushOps && (
        <PushOpsDialog
          open={pushOpen}
          onOpenChange={setPushOpen}
          revision={quote.revision}
          isMain={bookingCtx.isMain}
          soldVnd={bookingCtx.soldVnd ?? 0}
          quoteVnd={totals.totalPrice}
          pending={pending}
          onConfirm={confirmPush}
        />
      )}
      {!tourMode && editable && (
        <SendQuoteDialog open={sendOpen} onOpenChange={setSendOpen} revision={quote.revision} errors={sendErrs} warnings={sendWarns} onConfirm={confirmSend} />
      )}
      {!tourMode && canRevise && quote.status !== "DRAFT" && (
        <QuoteMessageDialog open={msgOpen} onOpenChange={setMsgOpen} quoteId={quote.id} revision={quote.revision} token={shareToken} onToken={setShareToken} messaging={messaging} vars={quoteVars} />
      )}

      {quote.customerConfirmedAt && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100">
          <b>{quote.customerConfirmName}</b> đã xác nhận chương trình này lúc {viewFmt.format(new Date(quote.customerConfirmedAt))}
          {quote.customerConfirmNote && <> — “{quote.customerConfirmNote}”</>}
        </div>
      )}

      {tourMode && (
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-b">
          {tabsList}
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {part === "pricing" && modeOptions.length > 1 && <Seg hideLabel label="Cách tính" value={h.pricingMode} disabled={!editable} options={modeOptions.map((m) => [m, PRICING_MODE_LABEL[m]])} onChange={(m) => setMode(m as PricingMode)} />}
            {tabTools}
          </div>
        </div>
      )}
      <div className={cn("grid gap-4", showPr && !noAside && "xl:grid-cols-[minmax(0,1fr)_20rem]", !tourMode && "gap-x-10", tourMode && P === "all" && "gap-x-6 xl:grid-cols-[11rem_minmax(0,1fr)_18rem] 2xl:grid-cols-[12rem_minmax(0,1fr)_20rem]")}>
        {/* Tour mẫu: mục lục ngày (màn rộng) */}
        {tourMode && P === "all" && (
          <nav aria-label="Mục lục ngày" className="hidden text-sm xl:sticky xl:top-48 xl:block xl:self-start">
            <ul className="space-y-0.5">
              {days.map((d) => {
                const city = d.cityId ? cityById.get(d.cityId)?.nameEn : undefined;
                const on = view === "days" && tourOpenDays.has(d.dayNo);
                return (
                  <li key={d.dayNo}>
                    <button type="button" onClick={() => (view === "days" ? openTourDay(d.dayNo) : document.querySelector(`[data-day="${d.dayNo}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }))}
                      className={cn("flex w-full items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted", on && "bg-card font-medium shadow-sm ring-1 ring-border")}>
                      <span className="shrink-0">Ngày {d.dayNo}</span>
                      <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{city ?? d.title ?? ""}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {editable && (
              <button type="button" className="mt-1 px-2.5 py-1.5 text-primary hover:underline" onClick={() => { const r = addDayAfter(days.length); openTourDay(r.days.length); }}>
                + Thêm ngày
              </button>
            )}
            <div className="mt-2 space-y-0.5 border-t pt-2">
              {view === "days" && (
                <a href="#quote-common" className="flex items-baseline gap-2 rounded-lg px-2.5 py-1.5 hover:bg-muted">
                  <span className="flex-1">Dịch vụ chung</span><span className="text-xs text-muted-foreground tabular-nums">{dayLines(null).length}</span>
                </a>
              )}
              <a href="#quote-program" className="block rounded-lg px-2.5 py-1.5 hover:bg-muted">Chương trình gửi khách</a>
            </div>
          </nav>
        )}
        {/* Mockup D25: nội dung phẳng — các khối cột chính không đóng khung, chỉ kẻ ngang */}
        <div className="min-w-0 space-y-4 [&_[data-slot=card]]:overflow-visible">
          {lockedView && (
            <LockedBar
              quote={quote}
              canRevise={canRevise}
              pending={pending}
              onNewRv={tripOff ? () => setSourceOpen(true) : () => run(async () => { const r = await createQuote(quote.bookingId ? { bookingId: quote.bookingId } : { requestId: quote.requestId! }, quote.id); if (r?.error) toast.error(r.error); })}
            />
          )}
          {sourceOpen && <QuoteSourceDialog owner={quote.bookingId ? { bookingId: quote.bookingId } : { requestId: quote.requestId! }} open onOpenChange={setSourceOpen} fromId={quote.id} />}
          {/* Chuyến đi & cài đặt giá: luôn mở, dùng chung cho cả 2 tab (sửa số ngày khi soạn chương trình không phải sang Tính giá) */}
          {P !== "all" && (
            <section aria-label="Chuyến đi & cài đặt giá" className="rounded-xl border bg-card px-4 py-3">{settingsPanel}</section>
          )}
          {modeRow}
          <>
          {/* Thông tin chung */}
          {tourMode ? null : (
          <details id="quote-info" className={cn("group scroll-mt-36", P !== "all" && "hidden")} open={P === "itinerary" || priceAttention || undefined}>
            <summary className={cn("flex cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden", P === "itinerary" && "hidden")}>
              <span className="shrink-0 font-medium">Chuyến đi & cài đặt giá</span>
              <span className={cn("min-w-0 truncate text-muted-foreground", priceAttention && "text-amber-700 dark:text-amber-300")}>
                {[h.startDate ? fmtDate(h.startDate) : "chưa có ngày đến", `${days.length} ngày`, `${h.adults} NL${h.children ? ` + ${h.children} TE` : ""}`, !manual ? `${h.rooms} phòng` : null, priceSummary].filter(Boolean).join(" · ")}
              </span>
              <InfoTip>{manual
                  ? "Đổi ngày đến thì ngày của từng ngày trong lịch trình tự cập nhật. Giá tay: tự nhập bảng giá bên dưới (vd. tính trên Sheet) — chương trình gửi khách hiện đúng bảng giá này."
                  : "Đổi ngày đến thì ngày của từng ngày trong lịch trình tự cập nhật. % lợi nhuận tính trên giá bán: giá bán = vốn / (1 − %), giống cách tính % lợi nhuận của booking. Số “≈ cộng lời” bên dưới là % tương ứng tính trên giá vốn (cách của bảng tính giá cũ)."}</InfoTip>
              <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", P !== "itinerary" && "mt-3 border-b pb-4")}>
              {P === "itinerary" && linkIt && (
                <div className="col-span-2 grid gap-2 sm:col-span-4">
                  {(
                    <div className="flex gap-2">
                      <Input aria-label="Link itinerary" value={h.itineraryUrl ?? ""} disabled={!editable} onChange={(e) => setHeader({ itineraryUrl: e.target.value })} placeholder="https://docs.google.com/…" className={cn("min-w-0 flex-1", !h.itineraryUrl && "border-amber-500")} />
                      {h.itineraryUrl && /^https?:\/\//i.test(h.itineraryUrl) && (
                        <Button asChild variant="outline" size="sm" className="h-9"><a href={h.itineraryUrl} target="_blank" rel="noreferrer"><ExternalLink /> Mở</a></Button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {showIt && <Fld label="Tên tour" className="col-span-2 sm:col-span-4">
                <Input value={h.title ?? ""} disabled={!editable} onChange={(e) => setHeader({ title: e.target.value })} placeholder="7D Northern Vietnam Highlights" className={cn(titleWarn && "border-amber-500")} />
              </Fld>}
              {showIt && titleWarn && (
                <p className="col-span-2 -mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-800 sm:col-span-4 dark:text-amber-200">
                  <AlertTriangle className="size-3.5" />{titleWarn}
                  {editable && <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => setHeader({ title: fixTitleDays(h.title ?? "", days.length) })}>Sửa thành “{fixTitleDays(h.title ?? "", days.length)}”</Button>}
                </p>
              )}
              <p className="border-t pt-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase col-span-2 sm:col-span-4">Chuyến đi</p>
              <Fld label="Ngày đến"><Input type="date" value={h.startDate ?? ""} disabled={!editable} onChange={(e) => setHeader({ startDate: e.target.value || undefined })} /></Fld>
              <Fld label="Số ngày" info="Nhập rồi Enter / bấm ra ngoài; bớt ngày sẽ hỏi trước khi xoá dịch vụ của các ngày cuối" hint={h.startDate ? `Về ${dayLabel(dayDate(h.startDate, days.length))}` : undefined}>
                <DaysInput
                  value={days.length}
                  disabled={!editable}
                  onCommit={changeDayCount}
                />
              </Fld>
              {showPr && <>
              <Fld label="Người lớn"><NumInput value={h.adults} min={1} disabled={!editable} onChange={(v) => setHeader({ adults: Math.max(1, v) })} /></Fld>
              <Fld label="Trẻ em"><NumInput value={h.children} disabled={!editable} onChange={(v) => setHeader({ children: v })} /></Fld>
              {/* Số phòng chỉ dùng cho tính giá từ danh mục (số lượng dòng phòng/đêm) — giá tay không cần */}
              {!manual && (
                <Fld label="Số phòng" info="Dòng khách sạn theo phòng/đêm đổi theo · số xe, guide, vé… tự theo số khách">
                  <NumInput
                    value={h.rooms}
                    disabled={!editable}
                    onChange={(v) => setHeader({ rooms: v })}
                  />
                </Fld>
              )}
              </>}
              {showPr && <div className="col-span-2 border-t pt-3 sm:col-span-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Cài đặt giá</p>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {manual ? (
                  <Fld label="Đơn vị giá">
                    <select value={h.currency} disabled={!editable} onChange={(e) => setHeader({ currency: e.target.value as QuoteCurrency })} className="h-9 rounded-md border bg-transparent px-2 text-sm disabled:opacity-60">
                      {QUOTE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Fld>
                ) : (
                  <>
                    {!tourMode && (
                      <Fld label="Báo khách bằng">
                        <select aria-label="Tiền tệ báo khách" value={catalogCurrency(h)} disabled={!editable} onChange={(e) => setHeader({ currency: e.target.value as QuoteCurrency })} className="h-9 rounded-md border bg-transparent px-2 text-sm disabled:opacity-60">
                          <option value="USD">USD</option>
                          <option value="VND">VND</option>
                        </select>
                      </Fld>
                    )}
                    <Fld label="% LN land" hint={`≈ cộng lời ${markupOf(h.marginLand)} trên vốn · tối thiểu ${minMargin}% cho ${pax} khách`}>
                      <NumInput value={h.marginLand} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginLand: Math.min(90, v) })} className={cn(h.marginLand < minMargin && "border-amber-500")} />
                    </Fld>
                    <Fld label="% LN vé MB" hint={`≈ cộng lời ${markupOf(h.marginFlight)} trên vốn`}><NumInput value={h.marginFlight} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginFlight: Math.min(90, v) })} /></Fld>
                    <Fld label="% LN tour NN" hint={`≈ cộng lời ${markupOf(h.marginOverseas)} trên vốn`}><NumInput value={h.marginOverseas} step={0.5} disabled={!editable} onChange={(v) => setHeader({ marginOverseas: Math.min(90, v) })} /></Fld>
                  </>
                )}
                <Fld label="Tỉ giá USD"><MoneyInput value={h.usdRate} disabled={!editable} onChange={(v) => setHeader({ usdRate: Math.max(1, v) })} /></Fld>
                <Fld label="% cọc" info="Hiện trên chương trình gửi khách và điền sẵn vào invoice khi chốt booking; vé máy bay cọc 100%. Để trống = theo Thông số kinh doanh.">
                  <Input
                    aria-label="% cọc"
                    type="number" {...selectAllProps}
                    inputMode="decimal"
                    min={0}
                    max={100}
                    value={h.depositPercent ?? ""}
                    placeholder={`${margins.depositPercent ?? 30} (mặc định)`}
                    disabled={!editable}
                    onChange={(e) => setHeader({ depositPercent: e.target.value === "" ? undefined : Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
                    className="tabular-nums"
                  />
                </Fld>
                <Fld
                  label={`Phụ thu phòng đơn / khách (${ssCur})`}
                  info={manual ? "Hiện trên chương trình gửi khách theo đơn vị giá của bản này." : "Gợi ý = giá phòng ÷ 2 × số đêm của các dòng khách sạn / du thuyền theo phòng; du thuyền tính theo khách cộng thêm 1 suất; cộng % LN land."}
                  className="col-span-2"
                  hint={!manual && ssSuggest > 0 && ssSuggest !== h.singleSupplement ? `Theo khách sạn / du thuyền: ${money(ssSuggest)}đ` : undefined}
                >
                  <div className="flex gap-2">
                    <MoneyInput
                      value={ssRate > 0 ? Math.round((h.singleSupplement ?? 0) / ssRate) : 0}
                      disabled={!editable || ssRate <= 0}
                      onChange={(v) => setHeader({ singleSupplement: v ? Math.round(v * ssRate) : undefined })}
                      className="min-w-0 flex-1"
                    />
                    {editable && !manual && ssSuggest > 0 && ssSuggest !== h.singleSupplement && (
                      <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => setHeader({ singleSupplement: ssSuggest })}>Dùng</Button>
                    )}
                  </div>
                </Fld>
                </div>
              </div>}
              {showPr && <Fld label="Ghi chú nội bộ" className="col-span-2 sm:col-span-4"><Input value={h.note ?? ""} disabled={!editable} onChange={(e) => setHeader({ note: e.target.value })} /></Fld>}
            </div>
          </details>
          )}

          {manual && showPr && (
            <div id="quote-pricelines" className="scroll-mt-36"><PriceLinesCard
              lines={priceLines}
              currency={h.currency}
              pax={pax}
              editable={editable}
              onChange={setPriceLine}
              onAdd={() => edit<PLine[]>((ls) => [...ls, { ...newPriceLine(h, ls.length ? "FLIGHT" : "LAND_VN"), key: newKey() }], setPriceLines)}
              onRemove={(k) => edit<PLine[]>((ls) => ls.filter((l) => l.key !== k), setPriceLines)}
              hiddenCatalogLines={lines.length}
            /></div>
          )}
          {manual && showPr && (<div id="quote-tiers" className="scroll-mt-36">{tiersCard}</div>)}
          {manualFlat && (
            <ManualFooter
              t={mTotals}
              usdRate={h.usdRate}
              sold={bookingCtx?.soldVnd}
            />
          )}

          {quickFor && (
            <QuickOptionDialog
              fromId={quickFor.fromId}
              groupName={quickFor.groupName}
              date={(quickFor.dayNo ? dayDate(h.startDate, quickFor.dayNo) : h.startDate) ?? undefined}
              cost={quickFor.cost}
              onClose={() => setQuickFor(null)}
              onCreated={(p, price, cost) => {
                const key = quickFor.lineKey;
                setExtraProducts((x) => [...x, p]);
                if (price) setExtraPrices((x) => [...x, price]);
                swapProduct(key, p);
                if (cost !== null) setLine(key, { unitCost: cost });
                setQuickFor(null);
                router.refresh();
              }}
            />
          )}
          {!manual && showPr && !studio && <ViewSwitch view={view} onChange={setView} />}
          {!manual && showPr && (view === "tick" || studio) && (
            <div id="quote-tick" className="scroll-mt-36"><TickGrid
              days={days}
              startDate={h.startDate}
              tripCities={usedCityIds.map((id) => cityById.get(id)).filter((c): c is City => !!c)}
              cityName={(id) => cityById.get(id)?.nameVi ?? cityById.get(id)?.nameEn}
              lines={lines}
              groups={groups}
              productsById={productsById}
              ctx={ctx}
              editable={editable}
              priceOf={priceOf}
              priceNote={priceNote}
              catalogCost={catalogEdit && (catalogEdit.all || catalogEdit.supplier) ? {
                canEdit: (p) => catalogEdit.all || (!!p.supplierId && catalogEdit.supplier),
                dateOf: (dayNo) => (dayNo ? dayDate(h.startDate, dayNo) : h.startDate) || undefined,
                pax,
              } : undefined}
              makeKey={newKey}
              setLines={(fn) => edit<Line[]>(fn, setLines)}
              onAdd={addProduct}
              onAddManual={(c, name) => addManual(null, c, name)}
              onSwap={swapProduct}
              full={tickFull}
              onFull={setTickFull}
              settings={studio && tickFull ? settingsPanel : undefined}
              settingsLabel={tourMode ? `Xem thử với ${h.startDate ? fmtDate(h.startDate) : "—"} · ${pax} khách · ${h.rooms} phòng` : settingsLabel}
              fullButton={!studio}
              dayPicker={(dn) => {
                const day = days.find((x) => x.dayNo === dn);
                return (
                  <ProductPicker oldPct={margins.oldPricePct} products={products} pricesBy={pricesBy} date={dayDate(h.startDate, dn)} pax={pax} defaultRegion={regionOf(dn)} {...dayPickCities(day)} cityRegion={cityRegion} onPick={(p) => addProduct(p, dn)}
                    trigger={<Button variant="link" size="sm" className="h-7 px-0"><Plus /> Dịch vụ</Button>} />
                );
              }}
              tiers={tourMode ? <PriceGridCard rows={grid} startDate={h.startDate} /> : studio ? tiersCompare : tiersCard}
              title={tourMode ? `Tour mẫu · ${h.title || "chưa có tên"}` : [customerName, `RV${quote.revision}`].filter(Boolean).join(" · ")}
              skips={tourMode ? undefined : skips}
              onSkips={tourMode ? undefined : (x) => edit<CoverageSkip[]>(() => x, setSkips)}
              tourMode={!!tourMode}
              opsTag={opsTag}
              booking={bookingCtx && opsChanges ? {
                title: [customerName, bookingCtx.bookingNo, bookingCtx.isMain ? `Bản chính RV${quote.revision}` : `RV${quote.revision}${bookingCtx.mainRevision ? ` · bản chính RV${bookingCtx.mainRevision}` : ""}`].filter(Boolean).join(" · "),
                sentLabel: bookingCtx.opsSent && opsChanges.sentAt ? `Đã gửi điều hành bản ${fmtDate(opsChanges.sentAt.slice(0, 10)).slice(0, 5)}` : undefined,
                counts: bookingCtx.opsSent ? opsChanges.counts : undefined,
                removed: opsChanges.removed,
                kindOf: (i) => opsChanges.lineKinds[i],
                soldUsd: bookingCtx.soldUsd,
                curUsd: avgUsd,
                costDelta: bookingCtx.mainCost !== undefined ? totals.totalCost - bookingCtx.mainCost : undefined,
                pushing: pending,
                onPush: pushOps,
              } : undefined}
              onMeal={(dn, m) => {
                const d = days.find((x) => x.dayNo === dn);
                const set = new Set((d?.meals ?? "").split("/").filter(Boolean));
                if (set.has(m)) set.delete(m);
                else set.add(m);
                setDay(dn, { meals: (["B", "L", "D"] as const).filter((x) => set.has(x)).join("/") });
              }}
              summary={{
                cost: totals.totalCost, single: totals.singleCost > 0 ? { guests: singles, cost: totals.singleCost } : undefined, pax, perPax: totals.pricePerPax, perPaxUsd: totals.pricePerPaxUsd, marginPct: totals.marginPct, minMargin, landUsd: main.landPerPax, overseasUsd: main.overseasPerPax, flightUsd: main.flightPerPax, marginLand: h.marginLand,
                tiers: tourMode ? [] : tiers.filter((t) => t.pax >= 1 && t.pax !== pax).map((t) => ({ pax: t.pax, usd: t.auto ? tierCalc.get(t.pax)?.landPerPaxUsd ?? 0 : t.price, manual: !t.auto })).sort((a, b) => a.pax - b.pax),
                warnings: [...totals.warnings, ...extraWarnings],
                fromPrices: tourMode ? grid.map((g) => ({ pax: g.pax, usd: g.pricePerPaxUsd })) : undefined,
                fromMargin: tourMode ? h.marginLand : undefined,
              }}
              onSend={!tourMode && editable ? () => { setTickFull(false); setSendOpen(true); } : undefined}
              sendLabel="Gửi báo giá"
              footerExtra={tourUseButton}
            /></div>
          )}
          {/* Bảng tick: chương trình theo ngày soạn ngay dưới bảng (không phải chuyển về Theo ngày) */}
          {P === "all" && !manual && view === "tick" && (
            <Card id="quote-days" className="scroll-mt-36 gap-0 py-0">
              <CardHeader className="py-3">
                <CardTitle>Chương trình theo ngày<InfoTip>Tiêu đề, bữa ăn, điểm đến và nội dung gửi khách của từng ngày. Dịch vụ của ngày tick ở bảng trên (cột Ngày).</InfoTip></CardTitle>
              </CardHeader>
              <div className="divide-y border-t">
                {days.map((d) => {
                  const date = dayDate(h.startDate, d.dayNo);
                  const city = d.cityId ? cityById.get(d.cityId)?.nameEn : undefined;
                  const n = dayLines(d.dayNo).length;
                  return (
                    <details key={d.dayNo} className="group" data-day={d.dayNo}>
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-6 py-2.5 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
                        <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" />
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">Ngày {d.dayNo}</span>
                        <span className="text-xs text-muted-foreground">{dayLabel(date)}</span>
                        <span className={cn("min-w-0 flex-1 truncate", !d.title && "text-muted-foreground italic")}>{d.title || "Chưa có tiêu đề"}</span>
                        <span className="text-xs text-muted-foreground">{[d.meals, city, n ? `${n} dịch vụ` : null, d.descriptionEn ? null : "chưa có mô tả"].filter(Boolean).join(" · ")}</span>
                      </summary>
                      <div className="grid gap-2 px-6 pt-1 pb-4">
                        {dayFields(d)}
                        {hasDayTours && (
                          <div><TourDaysDialog dayNo={d.dayNo} tours={tourList} onInsert={(t, pick, mode) => insertFromTour(d.dayNo, t, pick, mode)} /></div>
                        )}
                      </div>
                    </details>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Itinerary là link ngoài: 1 khối link + tên tour (ngày / số ngày ở khối cài đặt trên) */}
          {P === "itinerary" && linkIt && (
            <section aria-label="Link chương trình" className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
              <SetFld label="Link chương trình">
                <div className="flex gap-2">
                  <Input aria-label="Link itinerary" value={h.itineraryUrl ?? ""} disabled={!editable} onChange={(e) => setHeader({ itineraryUrl: e.target.value })} placeholder="https://docs.google.com/…" className={cn("min-w-0 flex-1", !h.itineraryUrl && "border-amber-500")} />
                  {h.itineraryUrl && /^https?:\/\//i.test(h.itineraryUrl) && (
                    <Button asChild variant="outline" size="sm" className="h-9"><a href={h.itineraryUrl} target="_blank" rel="noreferrer"><ExternalLink /> Mở</a></Button>
                  )}
                </div>
              </SetFld>
              <SetFld label="Tên tour">
                <Input aria-label="Tên tour" value={h.title ?? ""} disabled={!editable} onChange={(e) => setHeader({ title: e.target.value })} placeholder="7D Northern Vietnam Highlights" className={cn(titleWarn && "border-amber-500")} />
              </SetFld>
              {titleWarn && (
                <p className="flex flex-wrap items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="size-3.5" />{titleWarn}
                  {editable && <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => setHeader({ title: fixTitleDays(h.title ?? "", days.length) })}>Sửa thành “{fixTitleDays(h.title ?? "", days.length)}”</Button>}
                </p>
              )}
            </section>
          )}

          {/* Itinerary: 3 cột — danh sách ngày · soạn 1 ngày · dịch vụ của ngày */}
          {P === "itinerary" && !linkIt && (
            <ProgramStudio
              days={days}
              startDate={h.startDate}
              lines={lines}
              cov={cov}
              selected={studioDay}
              onSelect={setStudioDay}
              renderDay={dayEditor}
              renderDayCompact={dayCompact}
              noServices={manual}
              common={commonEditor}
              changes={progChanges}
              commonChanged={commonChanged}
              changeBanner={base ? changeBanner : undefined}
              baseLabel={base ? `RV${base.revision} · ${base.label}` : undefined}
              compareHref={base?.href}
              onPushOps={pushOps}
              serviceTag={bookingCtx ? (l) => opsTag?.(l as Line) : undefined}
              opsHref={bookingCtx?.opsSent ? bookingCtx.opsHref : undefined}
              title={tourMode ? `Tour mẫu · ${h.title || "chưa có tên"}` : [customerName, `RV${quote.revision}`].filter(Boolean).join(" · ")}
              pricingTab={manual ? undefined : tourMode ? (grid.length ? `từ USD ${Math.min(...grid.map((g) => g.pricePerPaxUsd)).toLocaleString("en-US")}` : undefined) : [totals.pricePerPaxUsd > 0 ? `USD ${totals.pricePerPaxUsd.toLocaleString("en-US")}` : null, covGaps.length ? `${covGaps.length} thiếu` : null].filter(Boolean).join(" · ")}
              onPricing={() => { setStudioFull(false); setPart("pricing"); if (studio) setTickFull(true); }}
              onEditPricing={() => { setStudioFull(false); setPart("pricing"); }}
              onSend={!tourMode && editable ? () => { setStudioFull(false); setSendOpen(true); } : undefined}
              sendLabel="Gửi báo giá"
              headerExtra={tourUseButton}
              extraSide={tourUsageCard}
              commonSummary={studioSide}
              onAddDay={editable ? (after) => { addDayAfter(after); setStudioDay(after + 1); } : undefined}
              onMoveDay={editable ? (from, to) => { if (moveDay(from, to)) setStudioDay(to); } : undefined}
              cityName={(id) => cityById.get(id)?.nameVi ?? cityById.get(id)?.nameEn}
              full={studioFull}
              onFull={setStudioFull}
              dayActions={editable ? (d) => {
                return (
                  <>
                    {hasDayTours && <TourDaysDialog compact dayNo={d.dayNo} tours={tourList} onInsert={(t, pick, mode) => insertFromTour(d.dayNo, t, pick, mode)} />}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Thao tác ngày ${d.dayNo}`}><MoreHorizontal /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => { addDayAfter(d.dayNo); setStudioDay(d.dayNo + 1); }}><Plus /> Chèn ngày sau</DropdownMenuItem>
                        <DropdownMenuItem disabled={d.dayNo <= 1} onSelect={() => { if (moveDay(d.dayNo, d.dayNo - 1)) setStudioDay(d.dayNo - 1); }}><ArrowUp /> Chuyển lên trước</DropdownMenuItem>
                        <DropdownMenuItem disabled={d.dayNo >= days.length} onSelect={() => { if (moveDay(d.dayNo, d.dayNo + 1)) setStudioDay(d.dayNo + 1); }}><ArrowDown /> Chuyển ra sau</DropdownMenuItem>
                        <DropdownMenuItem disabled={days.length <= 1} className="text-destructive" onSelect={() => { if (dropDay(d.dayNo)) setStudioDay(Math.max(1, d.dayNo - 1)); }}><Trash2 /> Xoá ngày {d.dayNo}</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                );
              } : undefined}
            />
          )}
          {/* Lịch trình từng ngày */}
          {((P === "all" ? manual || view === "days" : P === "pricing" && !manual && !studio && view === "days")) && days.map((d) => {
            const date = dayDate(h.startDate, d.dayNo);
            const ls = dayLines(d.dayNo);
            // Ngày còn trống: trên điện thoại chỉ hiện 1 dòng + nút soạn (đỡ dài trang)
            const compact = editable && !openDays.has(d.dayNo) && !d.title && !d.descriptionEn && !d.cityId && !d.meals && ls.length === 0;
            if (tourMode && !tourOpenDays.has(d.dayNo)) {
              const city = d.cityId ? cityById.get(d.cityId)?.nameEn : undefined;
              return (
                <button key={d.dayNo} type="button" data-day={d.dayNo} aria-expanded={false} onClick={() => setTourOpenDays((x) => new Set(x).add(d.dayNo))}
                  className="flex w-full scroll-mt-36 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-3 text-left text-sm transition-colors hover:bg-muted/40">
                  <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Ngày {d.dayNo}</span>
                  <span className={cn("min-w-0 flex-1 truncate font-medium", !d.title && "font-normal text-muted-foreground italic")}>{d.title || "Chưa có tiêu đề"}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="size-3.5" />{city ?? "chưa chọn"}</span>
                  {d.meals && <span className="text-xs text-muted-foreground">{d.meals}</span>}
                  <span className="text-xs text-muted-foreground">{ls.length} dịch vụ</span>
                  <span className="ml-auto text-sm tabular-nums text-muted-foreground">vốn {money(totals.byDay.get(d.dayNo) ?? 0)}</span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                </button>
              );
            }
            return (
              <Card key={d.dayNo} id={d.dayNo === 1 ? "quote-days" : undefined} className="scroll-mt-36 gap-3" data-day={d.dayNo}>
                <CardHeader className="gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-muted px-2 py-0.5 text-sm font-semibold">Ngày {d.dayNo}</span>
                    <span className="text-sm text-muted-foreground">{dayLabel(date)}</span>
                    {!showIt && <span className={cn("min-w-0 truncate text-sm", !d.title && "text-muted-foreground italic")}>{d.title || "Chưa có tiêu đề"}</span>}
                    <span className="ml-auto text-sm tabular-nums text-muted-foreground">{manual || !showPr ? "" : `Vốn ${money(totals.byDay.get(d.dayNo) ?? 0)}`}</span>
                    {tourMode && (
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Thu gọn ngày ${d.dayNo}`} aria-expanded onClick={() => setTourOpenDays((x) => { const n = new Set(x); n.delete(d.dayNo); return n; })}>
                        <ChevronDown className="rotate-180" />
                      </Button>
                    )}
                    {editable && showIt && (
                      <>
                        {/* Tab Itinerary / giá tay: không có bảng dịch vụ (nơi có nút Chèn từ tour) → đặt ở đầu ngày */}
                        {!(showPr && !manual) && hasDayTours && <TourDaysDialog compact dayNo={d.dayNo} tours={tourList} onInsert={(t, pick, mode) => insertFromTour(d.dayNo, t, pick, mode)} />}
                        <Button variant="ghost" size="sm" onClick={() => addDayAfter(d.dayNo)} title="Chèn 1 ngày sau ngày này">
                          <Plus /> <span className="max-sm:sr-only">Chèn ngày</span>
                        </Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Xoá ngày ${d.dayNo}`} disabled={days.length <= 1} onClick={() => dropDay(d.dayNo)}>
                          <X />
                        </Button>
                      </>
                    )}
                  </div>
                  {compact && showIt && (
                    <Button variant="outline" size="sm" className="self-start sm:hidden" onClick={() => setOpenDays((x) => new Set(x).add(d.dayNo))}>
                      <Plus /> Soạn ngày {d.dayNo}
                    </Button>
                  )}
                  {showIt && <div className={cn("grid gap-2", compact && "max-sm:hidden")}>{dayFields(d)}</div>}
                </CardHeader>
                {!manual && showPr && (
                  <CardContent className={cn("px-0", compact && showIt && "max-sm:hidden")}>
                    <LinesTable lines={ls} editable={editable} ctx={ctx} catalogOf={catalogOf} onChange={setLine} onRemove={removeLine} />
                    {editable && (
                      <div className="flex flex-wrap gap-2 px-6 pt-2">
                        <ProductPicker oldPct={margins.oldPricePct} products={products} pricesBy={pricesBy} date={date} pax={pax} defaultRegion={regionOf(d.dayNo)} {...dayPickCities(d)} cityRegion={cityRegion} onPick={(p) => addProduct(p, d.dayNo)} />
                        {hasDayTours && <TourDaysDialog dayNo={d.dayNo} tours={tourList} onInsert={(t, pick, mode) => insertFromTour(d.dayNo, t, pick, mode)} />}
                        <Button variant="ghost" size="sm" onClick={() => addManual(d.dayNo)}><Plus /> Dòng</Button>
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}

          {!manual && showPr && !studio && view === "days" && <Card id="quote-common" className="scroll-mt-36 gap-3">
            <CardHeader>
              <CardTitle>Dịch vụ chung cả tour<InfoTip>Không gắn với ngày cụ thể: vé máy bay, bảo hiểm, eVisa, nước uống, tips…</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <LinesTable lines={dayLines(null)} editable={editable} ctx={ctx} catalogOf={catalogOf} onChange={setLine} onRemove={removeLine} />
              {editable && (
                <div className="flex flex-wrap gap-2 px-6 pt-2">
                  <ProductPicker oldPct={margins.oldPricePct} products={products} pricesBy={pricesBy} date={h.startDate} pax={pax} defaultRegion={regionOf(null)} onPick={(p) => addProduct(p, null)} />
                  <Button variant="ghost" size="sm" onClick={() => addManual(null)}><Plus /> Dòng</Button>
                </div>
              )}
            </CardContent>
          </Card>}
          {editable && P === "all" && (manual || view === "days") && (
            <Button variant="outline" onClick={() => { const r = addDayAfter(days.length); setStudioDay(r.days.length); if (tourMode) setTourOpenDays((x) => new Set(x).add(r.days.length)); }}>
              <Plus /> Ngày
            </Button>
          )}


          {showIt && !linkIt && P !== "itinerary" && <div id="quote-program" className="scroll-mt-36">{programCard}</div>}
          </>
        </div>

        {/* Tổng kết */}
        {showPr && !noAside && <aside id="quote-price" className={cn("scroll-mt-28 space-y-4 xl:sticky xl:top-42 xl:self-start", tourMode && "xl:top-50")}>
          {manual ? (
            <ManualSummary t={mTotals} usdRate={h.usdRate} days={days.length} singleSupplement={h.singleSupplement} />
          ) : (
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>{tourMode ? "Giá tham khảo" : "Giá báo khách"}<InfoTip>Làm tròn như sheet: giá/khách = tổng ÷ số khách; USD làm tròn thường; tổng USD = tổng VND ÷ tỉ giá. % lợi nhuận tính trên giá bán: giá bán = vốn / (1 − %).</InfoTip></CardTitle>
              <CardDescription>{tourMode ? `Xem thử với ${pax} khách, ngày đến ${h.startDate ? fmtDate(h.startDate) : "—"} · ${days.length} ngày` : `${pax} khách · ${days.length} ngày`}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="rounded-lg bg-primary/5 p-3">
                <div className="text-xs text-muted-foreground">Giá / khách</div>
                <div className="text-2xl font-semibold tabular-nums">{money(totals.pricePerPax)}đ</div>
                <div className="text-lg font-medium tabular-nums text-primary">USD {totals.pricePerPaxUsd.toLocaleString("en-US")}</div>
                <div className="text-xs tabular-nums text-muted-foreground">Cả đoàn: USD {totals.totalUsd.toLocaleString("en-US")}</div>
                {h.singleSupplement ? <div className="mt-1 text-xs text-muted-foreground">Phụ thu phòng đơn: {money(h.singleSupplement)}đ · USD {toUsd(h.singleSupplement, h.usdRate, h.rounding)}</div> : null}
              </div>
              <table className="w-full">
                <thead className="text-xs text-muted-foreground"><tr><th className="text-left font-normal" /><th className="text-right font-normal">Vốn</th><th className="text-right font-normal">Bán</th></tr></thead>
                <tbody className="tabular-nums">
                  {(["LAND", "FLIGHT", "OVERSEAS"] as PriceGroup[]).filter((g) => g === "LAND" || totals.cost[g] > 0).map((g) => (
                    <tr key={g}>
                      <td className="py-0.5">{PRICE_GROUP_LABEL[g]}</td>
                      <td className="text-right">{money(totals.cost[g])}</td>
                      <td className="text-right">{money(totals.price[g])}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium">
                    <td className="pt-1">Tổng</td>
                    <td className="pt-1 text-right">{money(totals.totalCost)}</td>
                    <td className="pt-1 text-right">{money(totals.totalPrice)}</td>
                  </tr>
                </tbody>
              </table>
              <div className="flex justify-between border-t pt-2">
                <span>Lợi nhuận <span className="text-xs text-muted-foreground">(% trên giá bán)</span></span>
                <span className={cn("font-medium tabular-nums", (totals.marginPct ?? 0) < minMargin && "text-amber-700 dark:text-amber-300")}>
                  {money(totals.profit)} · {totals.marginPct === null ? "–" : `${totals.marginPct.toFixed(1)}%`}
                </span>
              </div>
              {[...totals.warnings, ...extraWarnings].map((w) => (
                <p key={w} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100"><AlertTriangle className="size-3.5 shrink-0" />{w}</p>
              ))}
            </CardContent>
          </Card>
          )}
          {tourMode && <PriceGridCard rows={grid} startDate={h.startDate} />}
          {tourMode && <Link href={tripHref} className="block text-sm text-muted-foreground hover:underline">← Danh sách tour mẫu</Link>}
        </aside>}
      </div>
      {/* Màn hẹp: khung giá nằm cuối trang → thanh giá dính đáy */}
      {!tourMode && showPr && !noAside && (
        <a href="#quote-price" className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-2 text-sm shadow-[0_-2px_8px_rgba(0,0,0,0.06)] backdrop-blur md:-mx-6 md:px-6 xl:hidden print:hidden">
          <span className="text-xs text-muted-foreground">Giá / khách</span>
          <span className="font-semibold tabular-nums">{manual ? fmtMoney(mTotals.perPax, mTotals.currency) : `${money(totals.pricePerPax)}đ`}</span>
          <span className="tabular-nums text-primary">{manual ? (mTotals.currency === "USD" ? "" : `≈ USD ${mTotals.pricePerPaxUsd.toLocaleString("en-US")}`) : `USD ${totals.pricePerPaxUsd.toLocaleString("en-US")}`}</span>
          <span className="ml-auto text-xs text-muted-foreground">Chi tiết ↓</span>
        </a>
      )}
    </div>
  );
}

// ---------------- Bản đã gửi / chỉ xem: thanh trạng thái ----------------

function LockedBar({ quote, canRevise, pending, onNewRv }: { quote: Quote; canRevise: boolean; pending: boolean; onNewRv: () => void }) {
  const views = quote.viewCount ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-muted/40 px-4 py-2 text-sm">
      {quote.sentAt && <span className="text-muted-foreground">Gửi khách {viewFmt.format(new Date(quote.sentAt))}</span>}
      {quote.status !== "DRAFT" && (views > 0 ? (
        <span className="text-emerald-700 dark:text-emerald-300">Khách mở {views} lần{quote.lastViewedAt && <> · lần cuối {viewFmt.format(new Date(quote.lastViewedAt))}</>}</span>
      ) : (
        <span className="text-muted-foreground">{quote.shareToken ? "Khách chưa mở link" : "Chưa tạo link cho khách"}</span>
      ))}
      <span className="ml-auto flex flex-wrap gap-2">
        
        {canRevise && quote.status !== "DRAFT" && <Button size="sm" disabled={pending} onClick={onNewRv}><CopyPlus /> Tạo RV mới</Button>}
      </span>
    </div>
  );
}

// ---------------- Giá tay ----------------

function PriceLinesCard({
  lines, currency, pax, editable, onChange, onAdd, onRemove, hiddenCatalogLines,
}: {
  lines: PLine[];
  currency: QuoteCurrency;
  pax: number;
  editable: boolean;
  onChange: (key: string, p: Partial<ManualPriceLine>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
  hiddenCatalogLines: number;
}) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Bảng giá ({currency})<InfoTip>Mỗi dòng hiện trên chương trình gửi khách: mô tả (tiếng Anh) + giá. Hạng mục quyết định số tiền vào ô nào của booking khi chốt (Khác → Land tour VN).
          {hiddenCatalogLines > 0 && ` ${hiddenCatalogLines} dòng dịch vụ từ danh mục đang ẩn, không tính giá.`}</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="w-36 py-1.5 pl-6 text-left font-normal">Hạng mục</th>
                <th className="pl-2 text-left font-normal">Mô tả gửi khách (tiếng Anh)</th>
                <th className="w-28 pl-2 text-right font-normal">Giá</th>
                <th className="w-24 pl-2 text-left font-normal">Tính theo</th>
                <th className="w-16 pl-2 text-right font-normal">SL</th>
                <th className="w-28 pr-2 text-right font-normal">Thành tiền</th>
                {editable && <th className="w-10 pr-4" />}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} className="border-b last:border-0">
                  <td className="py-1.5 pl-6">
                    <select aria-label={`Hạng mục dòng ${i + 1}`} value={l.category} disabled={!editable} onChange={(e) => onChange(l.key, { category: e.target.value as ManualPriceLine["category"] })} className="h-8 w-full rounded-md border bg-transparent px-1 text-xs disabled:opacity-60">
                      {PRICE_LINE_CATEGORIES.map((c) => <option key={c} value={c}>{PRICE_LINE_CATEGORY_LABEL[c]}</option>)}
                    </select>
                  </td>
                  <td className="py-1.5 pl-2">
                    <Input aria-label={`Mô tả dòng ${i + 1}`} value={l.label ?? ""} disabled={!editable} onChange={(e) => onChange(l.key, { label: e.target.value })} placeholder={l.category === "FLIGHT" ? "International airfares: MNL – HAN roundtrip…" : "Special offer for group of 4 pax"} className="h-8" />
                  </td>
                  <td className="py-1.5 pl-2">
                    {currency === "VND" ? (
                      <MoneyInput ariaLabel={`Giá dòng ${i + 1}`} value={l.price} disabled={!editable} onChange={(v) => onChange(l.key, { price: v })} className={cn("h-8", !l.price && "border-amber-500")} />
                    ) : (
                      <NumInput ariaLabel={`Giá dòng ${i + 1}`} value={l.price} step={1} disabled={!editable} onChange={(v) => onChange(l.key, { price: v })} className={cn("h-8 text-right", !l.price && "border-amber-500")} />
                    )}
                  </td>
                  <td className="py-1.5 pl-2">
                    <select
                      aria-label={`Tính theo dòng ${i + 1}`}
                      value={l.per}
                      disabled={!editable}
                      onChange={(e) => {
                        const per = e.target.value as ManualPriceLine["per"];
                        onChange(l.key, { per, quantity: per === "PAX" ? pax : 1 });
                      }}
                      className="h-8 w-full rounded-md border bg-transparent px-1 text-xs disabled:opacity-60"
                    >
                      {PRICE_PER.map((x) => <option key={x} value={x}>{PRICE_PER_LABEL[x]}</option>)}
                    </select>
                  </td>
                  <td className="py-1.5 pl-2"><NumInput ariaLabel={`Số lượng dòng ${i + 1}`} value={l.quantity} step={1} disabled={!editable} onChange={(v) => onChange(l.key, { quantity: v })} className="h-8 text-right" /></td>
                  <td className="py-1.5 pr-2 text-right font-medium tabular-nums">{fmtMoney(lineTotal(l), currency)}</td>
                  {editable && (
                    <td className="pr-4 text-right">
                      <Button variant="ghost" size="icon" className="size-7" aria-label={`Xoá dòng ${i + 1}`} onClick={() => onRemove(l.key)}><X className="size-3.5" /></Button>
                    </td>
                  )}
                </tr>
              ))}
              {lines.length === 0 && (
                <tr><td colSpan={7} className="px-6 py-2 text-muted-foreground">Chưa có dòng giá.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="px-6 pt-2">
            <Button variant="ghost" size="sm" onClick={onAdd}><Plus /> Thêm dòng giá</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Giá tay · Tính giá: thanh tổng dính đáy (cùng kiểu thanh đáy Bảng tick) */
function ManualFooter({ t, usdRate, sold }: { t: ReturnType<typeof manualTotals>; usdRate: number; sold?: number }) {
  const cur = t.currency;
  const cell = (label: string, value: React.ReactNode, extra?: React.ReactNode, cls?: string) => (
    <span className={cls}><span className="block text-[10px] uppercase opacity-70">{label}</span><b className="tabular-nums">{value}</b>{extra}</span>
  );
  const diff = sold !== undefined && sold > 0 ? t.totalPrice - sold : 0;
  return (
    <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-primary px-4 py-2 text-primary-foreground">
      {sold !== undefined && sold > 0 && cell("Giá đã chốt", `${money(sold)}đ`, undefined, "max-sm:hidden")}
      {sold !== undefined && sold > 0 && cell("Giá hiện tại", `${money(t.totalPrice)}đ`, diff !== 0 && <span className={cn("ml-1 text-xs font-semibold", diff > 0 ? "text-amber-300" : "text-emerald-300")}>{diff > 0 ? "+" : "−"}{money(Math.abs(diff))}</span>)}
      {cell(`Tổng đoàn · ${t.pax} khách`, fmtMoney(t.total, cur))}
      {cell("/ khách", fmtMoney(t.perPax, cur), undefined, "max-sm:hidden")}
      {cur !== "VND" && usdRate > 0 && cell(`Quy đổi · tỉ giá ${usdRate.toLocaleString("vi-VN")}`, `${money(t.totalPrice)}đ`, undefined, "max-sm:hidden")}
      <span className="flex-1" />
      {t.total <= 0 ? <span className="rounded-full bg-amber-300 px-3 py-1 text-sm font-semibold text-amber-950">Chưa nhập giá</span>
        : <span className="rounded-full bg-white/15 px-3 py-1 text-sm">Giá tay</span>}
    </div>
  );
}

function ManualSummary({ t, usdRate, days, singleSupplement }: { t: ReturnType<typeof manualTotals>; usdRate: number; days: number; singleSupplement?: number }) {
  const cur = t.currency;
  const rate = cur === "USD" ? usdRate : 0;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Giá báo khách<InfoTip>Giá tay không có giá vốn — lợi nhuận theo dõi ở booking sau khi chốt.</InfoTip></CardTitle>
        <CardDescription>{t.pax} khách · {days} ngày · giá tay</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="rounded-lg bg-primary/5 p-3">
          <div className="text-xs text-muted-foreground">Bình quân / khách</div>
          <div className="text-2xl font-semibold tabular-nums">{fmtMoney(t.perPax, cur)}</div>
          {cur !== "VND" && rate ? <div className="text-sm tabular-nums text-muted-foreground">≈ {money(t.pricePerPax)}đ</div> : null}
          {singleSupplement ? <div className="mt-1 text-xs text-muted-foreground">Phụ thu phòng đơn: {money(singleSupplement)}đ · USD {toUsd(singleSupplement, usdRate)}</div> : null}
        </div>
        <table className="w-full">
          <tbody className="tabular-nums">
            {PRICE_LINE_CATEGORIES.filter((c) => t.byCategory[c] > 0).map((c) => (
              <tr key={c}>
                <td className="py-0.5">{PRICE_LINE_CATEGORY_LABEL[c]}</td>
                <td className="text-right">{fmtMoney(t.byCategory[c], cur)}</td>
              </tr>
            ))}
            <tr className="border-t font-medium">
              <td className="pt-1">Tổng đoàn</td>
              <td className="pt-1 text-right">{fmtMoney(t.total, cur)}</td>
            </tr>
            {cur !== "VND" && rate ? (
              <tr className="text-muted-foreground">
                <td>Quy đổi (tỉ giá {rate.toLocaleString("vi-VN")})</td>
                <td className="text-right">{money(t.totalPrice)}đ</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

// ---------------- Giá theo cỡ nhóm ----------------

function PaxTiersCard({
  tiers, mainPax, main, mainMargin, manual, usdRate, calc, editable, onChange, onAdd, onRemove,
}: {
  tiers: Tier[];
  mainPax: number;
  main: ReturnType<typeof mainSplit>;
  mainMargin: number | null;
  manual: boolean;
  usdRate: number;
  calc: Map<number, CatalogTierResult>;
  editable: boolean;
  onChange: (key: string, p: Partial<PaxTier>) => void;
  onAdd: (pax: number) => void;
  onRemove: (key: string) => void;
}) {
  const cur = main.currency;
  const used = new Set([mainPax, ...tiers.map((t) => t.pax)]);
  const suggest = COMMON_GROUP_SIZES.filter((n) => !used.has(n)).slice(0, 5);
  const dup = new Set(cleanTiers(tiers, mainPax).map((t) => t.pax));
  const pct = (m: number | null | undefined) => (m === null || m === undefined ? "–" : `${m.toFixed(1)}%`);
  const rows = [...tiers].sort((a, b) => (a.pax || 0) - (b.pax || 0));
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Giá theo cỡ nhóm<InfoTip>{manual
            ? `Tuỳ chọn: giá land tour / khách (${cur}) cho các cỡ nhóm khác. Vé máy bay không đổi theo cỡ nhóm.`
            : "Tuỳ chọn: app tự tính lại giá land tour / khách (USD) theo danh mục cho từng cỡ nhóm — giá theo khoảng khách, số lượng, số phòng, % lợi nhuận tối thiểu. Sửa tay được."}{" "}
          Chương trình gửi khách hiện mỗi cỡ nhóm 1 dòng; khi chốt booking với số khách khớp 1 cỡ nhóm, app gợi ý giá của cỡ đó.</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="w-44 py-1.5 pl-6 text-left font-normal">Cỡ nhóm</th>
                <th className="text-right font-normal">Land tour / khách ({cur})</th>
                {!manual && <th className="w-24 text-right font-normal">% LN</th>}
                <th className="w-40 pr-6" />
              </tr>
            </thead>
            <tbody>
              <tr className="border-b bg-primary/5">
                <td className="py-2 pl-6 font-medium whitespace-nowrap">{mainPax} khách <span className="text-xs font-normal text-muted-foreground">· đang báo</span></td>
                <td className="text-right font-medium tabular-nums">{fmtMoney(main.landPerPax, cur)}</td>
                {!manual && <td className="text-right tabular-nums">{pct(mainMargin)}</td>}
                <td className="pr-6 text-right text-xs text-muted-foreground">{main.flightPerPax > 0 ? `+ vé MB ${fmtMoney(main.flightPerPax, cur)}` : ""}</td>
              </tr>
              {rows.map((t) => {
                const r = calc.get(t.pax);
                const price = !manual && t.auto ? r?.landPerPaxUsd ?? 0 : t.price;
                const margin = manual ? undefined : t.auto ? r?.marginPct : r ? overrideMargin(r, t.price, usdRate) : null;
                const bad = !dup.has(t.pax);
                return (
                  <tr key={t.key} className="border-b last:border-0">
                    <td className="py-1.5 pl-6">
                      <div className="flex items-center gap-1.5">
                        <NumInput ariaLabel="Số khách của cỡ nhóm" value={t.pax} min={1} disabled={!editable} onChange={(v) => onChange(t.key, { pax: Math.round(v) })} className={cn("h-8 w-16 text-right", bad && "border-amber-500")} />
                        <span className="text-xs text-muted-foreground">khách</span>
                      </div>
                      {bad && <div className="text-[11px] text-amber-700 dark:text-amber-300">Trùng cỡ nhóm khác</div>}
                    </td>
                    <td className="py-1.5 pl-2 text-right">
                      {!manual && t.auto ? (
                        <span className="tabular-nums">{fmtMoney(price, cur)} <span className="text-xs text-muted-foreground">tự tính</span></span>
                      ) : cur === "VND" ? (
                        <MoneyInput ariaLabel={`Giá land tour / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-36", !t.price && "border-amber-500")} />
                      ) : (
                        <NumInput ariaLabel={`Giá land tour / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-28 text-right", !t.price && "border-amber-500")} />
                      )}
                    </td>
                    {!manual && (
                      <td className={cn("text-right tabular-nums", margin !== null && margin !== undefined && r && margin < r.marginLand - 0.5 && "text-amber-700 dark:text-amber-300")}>{pct(margin)}</td>
                    )}
                    <td className="pr-6 text-right">
                      <div className="flex justify-end gap-1">
                        {editable && !manual && (t.auto ? (
                          <Button variant="ghost" size="sm" onClick={() => onChange(t.key, { auto: false, price: r?.landPerPaxUsd ?? 0 })}>Sửa tay</Button>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => onChange(t.key, { auto: true })} title="Bỏ giá sửa tay, để app tự tính theo danh mục">Tự tính</Button>
                        ))}
                        {editable && <Button variant="ghost" size="icon" className="size-8" aria-label={`Xoá cỡ nhóm ${t.pax} khách`} onClick={() => onRemove(t.key)}><X className="size-3.5" /></Button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {editable && tiers.length < MAX_TIERS && (
          <div className="flex flex-wrap items-center gap-1.5 px-6 pt-2">
            <span className="text-xs text-muted-foreground">Thêm cỡ nhóm:</span>
            {suggest.map((n) => (
              <Button key={n} variant="outline" size="sm" className="h-7 px-2" onClick={() => onAdd(n)}>+ {n} khách</Button>
            ))}
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => onAdd(Math.max(...used) + 2)}><Plus /> Khác</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Giá theo cỡ nhóm dạng cột (Tính giá — mockup): đoàn này + từng cỡ nhóm, ✕ ở đầu cột */
function TiersCompare({
  tiers, mainPax, mainRooms, mainUsd, mainCostPerPax, mainMargin, hasOverseas, calc, usdRate, editable, onChange, onAdd, onRemove,
}: {
  tiers: Tier[];
  hasOverseas: boolean;
  mainPax: number;
  mainRooms: number;
  mainUsd: number;
  mainCostPerPax: number;
  mainMargin: number;
  calc: Map<number, CatalogTierResult>;
  usdRate: number;
  editable: boolean;
  onChange: (key: string, p: Partial<PaxTier>) => void;
  onAdd: (pax: number) => void;
  onRemove: (key: string) => void;
}) {
  const cols = [...tiers].filter((t) => t.pax >= 1).sort((a, b) => a.pax - b.pax);
  const used = new Set([mainPax, ...tiers.map((t) => t.pax)]);
  const suggest = COMMON_GROUP_SIZES.filter((n) => !used.has(n));
  const usd = (v: number) => `USD ${Math.round(v).toLocaleString("en-US")}`;
  const row = (label: string, main: React.ReactNode, cell: (t: Tier, r?: CatalogTierResult) => React.ReactNode, strong?: boolean) => (
    <tr className="border-b last:border-0">
      <td className={cn("py-2 pr-3 pl-1 whitespace-nowrap", strong && "font-semibold")}>{label}</td>
      <td className={cn("bg-primary/5 px-3 text-right tabular-nums", strong && "font-semibold")}>{main}</td>
      {cols.map((t) => <td key={t.key} className={cn("px-3 text-right tabular-nums", strong && "font-semibold")}>{cell(t, calc.get(t.pax))}</td>)}
    </tr>
  );
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Giá theo cỡ nhóm</h3>
        <InfoTip>Gửi kèm chương trình: cùng dịch vụ, số lượng / phòng / xe và giá vốn tính lại theo từng cỡ nhóm; % lãi land theo mức tối thiểu của cỡ nhóm. Sửa tay giá từng cỡ được.</InfoTip>
        <span className="flex-1" />
        {editable && cols.length < MAX_TIERS && (
          <select aria-label="Thêm cỡ nhóm" value="" onChange={(e) => { const n = Number(e.target.value); if (n) onAdd(n); }} className="h-8 rounded-md border bg-card px-2 text-sm">
            <option value="">+ Cỡ nhóm</option>
            {suggest.map((n) => <option key={n} value={n}>{n} khách</option>)}
          </select>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm">
          <thead>
            <tr className="text-xs">
              <th className="w-40" />
              <th className="rounded-t-md bg-primary px-3 py-1.5 text-right font-semibold text-primary-foreground">{mainPax} khách · đoàn này</th>
              {cols.map((t) => (
                <th key={t.key} className="px-3 py-1.5 text-right font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">{t.pax} khách
                    {editable && <button type="button" aria-label={`Xoá cỡ nhóm ${t.pax} khách`} onClick={() => onRemove(t.key)} className="grid size-5 place-items-center rounded border hover:border-destructive hover:bg-destructive hover:text-white"><X className="size-3" /></button>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {row("Phòng", `${mainRooms} phòng`, (t) => `${Math.ceil(t.pax / 2)} phòng`)}
            {row("Vốn / khách", money(mainCostPerPax), (t, r) => (r ? money(r.totalCost / t.pax) : "–"))}
            {row("Lãi land", `${mainMargin}%`, (t, r) => {
              const m = !r ? null : t.auto ? r.marginLand : overrideMargin(r, t.price, usdRate);
              return m === null || m === undefined ? "–" : `${m.toFixed(m % 1 ? 1 : 0)}%`;
            })}
            {row(hasOverseas ? "Land + tour NN / khách" : "Land / khách", usd(mainUsd), (t, r) => (t.auto ? (r ? usd(r.landPerPaxUsd) : "–") : (
              <NumInput ariaLabel={`Giá land / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-24 text-right", !t.price && "border-amber-500")} />
            )), true)}
            {row("Cách tính", <span className="rounded bg-muted px-1.5 text-xs">tự</span>, (t, r) => (
              <button type="button" disabled={!editable} onClick={() => onChange(t.key, t.auto ? { auto: false, price: r?.landPerPaxUsd ?? 0 } : { auto: true })}
                className={cn("rounded px-1.5 text-xs", t.auto ? "bg-muted" : "bg-amber-100 text-amber-900")} title={t.auto ? "Bấm để sửa tay giá" : "Bấm để app tự tính lại"}>{t.auto ? "tự" : "sửa tay"}</button>
            ))}
          </tbody>
        </table>
      </div>
      {cols.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Chưa có cỡ nhóm khác — chọn “+ Cỡ nhóm”.</p>}
    </div>
  );
}

/** Tour mẫu · "Dùng cho request…": chọn request đang mở → bản báo giá mới dựng từ tour (mở bản đó) */
function UseTourButton({ tourId, options, beforeUse }: { tourId: string; options: { id: string; label: string }[]; beforeUse: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const list = options.filter((o) => terms.every((t) => fold(o.label).includes(t))).slice(0, 30);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button size="sm" variant="outline" className="bg-transparent">Dùng cho request</Button></PopoverTrigger>
      <PopoverContent align="end" className="w-96 space-y-2 p-2 text-foreground">
        <Input autoFocus aria-label="Tìm request" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo code, tên khách…" className="h-8" />
        <div className="max-h-72 overflow-auto">
          {list.length === 0 && <p className="p-2 text-sm text-muted-foreground">Không có request phù hợp</p>}
          {list.map((o) => (
            <button key={o.id} type="button" disabled={pending} onClick={() => start(async () => {
              if (!(await beforeUse())) return;
              if (!confirm(`Tạo bản báo giá mới cho ${o.label} từ tour này?`)) return;
              const r = await useTourForRequest(tourId, o.id);
              if (r?.error) toast.error(r.error);
            })} className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50">{o.label}</button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------- Thành phần nhỏ ----------------

function markupOf(marginPct: number): string {
  const k = markupFromMargin(marginPct);
  return k === null ? "–" : `${k.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
}

/** Ô số ngày: chỉ áp dụng khi Enter / rời ô (gõ "12" không đi qua "1" làm mất ngày); huỷ thì trả về số cũ */
/** Ô của khối Khách & cài đặt giá (tab Pricing) */
function SetFld({ label, hint, children, className }: { label: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid content-start gap-1", className)}>
      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function DaysInput({ value, disabled, onCommit }: { value: number; disabled?: boolean; onCommit: (n: number) => boolean }) {
  const label = "Số ngày";
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (!text.trim() || !Number.isFinite(n) || n < 1) return setText(String(value));
    if (!onCommit(Math.min(MAX_QUOTE_DAYS, Math.round(n)))) setText(String(value));
  };
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      value={text}
      disabled={disabled}
      {...selectAllProps}
      onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

function Fld({ label, hint, info, className, children }: { label: string; hint?: string; info?: React.ReactNode; className?: string; children: React.ReactNode }) {
  // Có ⓘ: nút ⓘ phải nằm ngoài <label> (bấm ⓘ không kích hoạt ô nhập); nhãn đọc màn hình đặt trong label (sr-only)
  if (info)
    return (
      <div className={cn("grid gap-1", className)}>
        <span className="flex items-center text-xs font-medium text-muted-foreground"><span aria-hidden>{label}</span><InfoTip>{info}</InfoTip></span>
        <label className="grid gap-1">
          <span className="sr-only">{label}</span>
          {children}
          {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
        </label>
      </div>
    );
  return (
    // <label> bọc ô nhập → nhãn gắn với ô (trình đọc màn hình, bấm nhãn để nhập)
    <label className={cn("grid gap-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Ô số: giữ nguyên chữ đang gõ, áp dụng khi Enter / rời ô (xoá trống rồi gõ 10 không bị ép về 1); trống → số nhỏ nhất nếu là 0, còn lại giữ số cũ. ↑ ↓ tăng giảm. */
function NumInput({ value, onChange, step = 1, min = 0, className, disabled, ariaLabel, "aria-label": al }: { value: number; onChange: (v: number) => void; step?: number; min?: number; className?: string; disabled?: boolean; ariaLabel?: string; "aria-label"?: string }) {
  const [text, setText] = useState<string | null>(null);
  const cur = Number.isFinite(value) ? value : 0;
  const commit = () => {
    if (text === null) return;
    const v = text.trim() ? parseNumText(text) : min === 0 ? 0 : null;
    if (v !== null && Math.max(min, v) !== cur) onChange(Math.max(min, v));
    setText(null);
  };
  return (
    <Input
      aria-label={ariaLabel ?? al}
      inputMode="decimal"
      value={text ?? numText(cur)}
      disabled={disabled}
      {...selectAllProps}
      onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === "Escape" && text !== null) { e.stopPropagation(); setText(null); }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const v = (text === null ? cur : parseNumText(text) ?? cur) + (e.key === "ArrowUp" ? step : -step);
          setText(null);
          onChange(Math.max(min, Math.round(v * 100) / 100));
        }
      }}
      className={cn("tabular-nums", className)}
    />
  );
}

/** Ô tiền: hiện có dấu chấm nghìn, nhận số gõ có/không dấu */
function MoneyInput({ value, onChange, disabled, className, ariaLabel, "aria-label": al }: { value: number; onChange: (v: number) => void; disabled?: boolean; className?: string; ariaLabel?: string; "aria-label"?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      inputMode="numeric"
      aria-label={ariaLabel ?? al}
      disabled={disabled}
      value={text ?? (value ? value.toLocaleString("vi-VN") : "")}
      {...selectAllProps}
      onChange={(e) => {
        setText(e.target.value);
        onChange(Number(e.target.value.replace(/[^\d]/g, "")) || 0);
      }}
      onBlur={() => setText(null)}
      className={cn("text-right tabular-nums", className)}
    />
  );
}

const MEALS = [["B", "Sáng"], ["L", "Trưa"], ["D", "Tối"]] as const;
function Meals({ value, onChange, disabled }: { value?: string; onChange: (v: string) => void; disabled?: boolean }) {
  const set = new Set((value ?? "").split("/").filter(Boolean));
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Bữa ăn">
      {MEALS.map(([k, l]) => (
        <button
          key={k}
          type="button"
          disabled={disabled}
          title={l}
          aria-pressed={set.has(k)}
          onClick={() => {
            const n = new Set(set);
            if (n.has(k)) n.delete(k);
            else n.add(k);
            onChange(MEALS.map(([x]) => x).filter((x) => n.has(x)).join("/"));
          }}
          className={cn("size-9 rounded-md border text-sm font-medium transition-colors disabled:opacity-60", set.has(k) ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
        >
          {k}
        </button>
      ))}
    </div>
  );
}

/** Xe theo km: sửa số km của dòng → giá vốn đổi theo tỉ lệ (đi thêm km, chạy đêm +30 km…) */
function KmInput({ l, editable, onChange }: { l: Line; editable: boolean; onChange: (p: Partial<QuoteLine>) => void }) {
  if (l.category !== "TRANSPORT" || !l.km) return null;
  if (!editable) return <span className="ml-1 text-xs text-muted-foreground tabular-nums">· {l.km} km</span>;
  return (
    <span className="ml-1 inline-flex items-center gap-1 align-middle text-xs text-muted-foreground">
      <NumInput ariaLabel={`Số km ${l.name}`} value={l.km} step={10} min={1} onChange={(v) => v > 0 && onChange(withKm(l, v))} className="h-7 w-20 text-right text-xs" />
      km
      <InfoTip>Giá vốn xe tính theo km: sửa số km (đi thêm, chạy đêm +30 km…) thì giá vốn đổi theo tỉ lệ với km định mức.</InfoTip>
    </span>
  );
}

function LinesTable({
  lines, editable, ctx, catalogOf, onChange, onRemove,
}: {
  lines: Line[];
  editable: boolean;
  ctx: AutoCtx;
  catalogOf: (l: Pick<QuoteLine, "productId" | "dayNo" | "times" | "km">) => number | undefined;
  onChange: (key: string, p: Partial<QuoteLine>) => void;
  onRemove: (key: string) => void;
}) {
  if (lines.length === 0) return <p className="px-6 text-sm text-muted-foreground">Chưa có dịch vụ.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="py-1.5 pl-6 text-left font-normal">Dịch vụ</th>
            <th className="w-36 text-right font-normal">Giá vốn</th>
            <th className="w-24 text-right font-normal">SL</th>
            <th className="w-20 text-right font-normal" title="Số lần / số đêm / số ngày">× lần</th>
            <th className="w-32 pr-2 text-right font-normal">Thành tiền</th>
            {editable && <th className="w-10 pr-4" />}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key} className="border-b align-top last:border-0">
              <td className="py-1.5 pl-6">
                {editable && !l.productId ? (
                  <div className="flex gap-1.5">
                    <select aria-label="Nhóm" value={l.category} onChange={(e) => onChange(l.key, categoryPatch(l, e.target.value as ProductCategory))} className="h-8 w-24 shrink-0 rounded-md border bg-transparent px-1 text-xs">
                      {PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{PRODUCT_CATEGORY_LABEL[c]}</option>)}
                    </select>
                    <Input aria-label="Tên dịch vụ" value={l.name} onChange={(e) => onChange(l.key, { name: e.target.value })} placeholder="Tên dịch vụ" className="h-8" />
                  </div>
                ) : (
                  <div>
                    <span className="font-medium">{l.name}</span>
                    <span className="ml-1 text-xs text-muted-foreground">· {PRODUCT_CATEGORY_LABEL[l.category]} · /{UNIT_LABEL[l.unit as Unit]}</span>
                    <KmInput l={l} editable={editable} onChange={(p) => onChange(l.key, p)} />
                  </div>
                )}
              </td>
              <td className="py-1.5 text-right">
                {editable ? <MoneyInput ariaLabel={`Giá vốn ${l.name}`} value={l.unitCost} onChange={(v) => onChange(l.key, { unitCost: v })} className={cn("h-8", !l.unitCost && "border-amber-500")} /> : <span className="tabular-nums">{money(l.unitCost)}</span>}
                <StaleHint line={l} catalog={catalogOf(l)} editable={editable} onUse={(c) => onChange(l.key, { unitCost: c })} />
              </td>
              <td className="py-1.5 pl-2 text-right"><QtyCell l={l} ctx={ctx} editable={editable} onChange={(p) => onChange(l.key, p)} /></td>
              <td className="py-1.5 pl-2 text-right leading-8">{editable ? <NumInput ariaLabel={`Số lần ${l.name}`} value={l.times} step={1} onChange={(v) => onChange(l.key, { times: v })} className="h-8 text-right" /> : l.times}</td>
              <td className="py-1.5 pr-2 text-right font-medium leading-8 tabular-nums">{money(lineAmount(l))}</td>
              {editable && (
                <td className="py-1.5 pr-4 text-right">
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Xoá ${l.name || "dòng"}`} onClick={() => onRemove(l.key)}><X className="size-3.5" /></Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProductPicker({
  products, pricesBy, date, pax, defaultRegion, city, alsoCities = [], cityRegion, onPick, trigger, oldPct,
}: {
  /** % cộng thêm mỗi năm khi phải dùng giá cũ */
  oldPct?: number;
  products: Product[];
  pricesBy: Map<string, ProductPrice[]>;
  date?: string;
  pax: number;
  /** Lọc sẵn theo miền (miền hay dùng nhất của các dòng trong ngày) */
  defaultRegion?: Region;
  /** Điểm đến của ngày → mặc định chỉ hiện dịch vụ của thành phố này (+ dịch vụ chung) */
  city?: City;
  /** Destinations khác của ngày — lọc "thành phố" gồm cả các thành phố này */
  alsoCities?: City[];
  cityRegion?: (id: string) => Region | undefined;
  onPick: (p: Product) => void;
  /** Nút mở (mặc định "Thêm từ danh mục") */
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [region, setRegion] = useState<Region | "">("");
  const [scope, setScope] = useState<"city" | "region" | "all">("city");
  const present = useMemo(() => REGIONS.filter((r) => products.some((p) => p.active && p.region === r)), [products]);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setRegion(defaultRegion ?? "");
          setScope("city");
        }
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        {trigger ?? <Button variant="outline" size="sm"><PackagePlus /> Thêm từ danh mục</Button>}
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] p-0" align="start">
        {/* Lọc chính xác theo từng từ (bỏ dấu) thay cho tìm gần đúng mặc định */}
        <Command filter={(value, search, keywords) => {
          const hay = fold(`${value} ${(keywords ?? []).join(" ")}`);
          return fold(search).split(/\s+/).filter(Boolean).every((t) => hay.includes(t)) ? 1 : 0;
        }}>
          <CommandInput placeholder="Tìm xe, khách sạn, vé… (gõ không dấu được)" />
          {city ? (
            <div className="flex flex-wrap gap-1 border-b px-2 py-1.5" role="group" aria-label="Lọc theo điểm đến">
              {([["city", [city, ...alsoCities].map((c) => c.nameEn).join(" + ")], ...(city.region ? [["region", REGION_LABEL[city.region]]] : []), ["all", "Tất cả"]] as [typeof scope, string][]).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={scope === k}
                  onClick={() => setScope(k)}
                  className={cn("h-7 rounded-full border px-2.5 text-xs transition-colors", scope === k ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            present.length > 1 && <RegionChips regions={present} value={region} onChange={setRegion} className="border-b px-2 py-1.5" />
          )}
          <CommandList className="max-h-80">
            <CommandEmpty>Không tìm thấy. Thêm ở Dịch vụ & giá.</CommandEmpty>
            {PRODUCT_CATEGORIES.map((c) => {
              const ps = products.filter(
                (p) =>
                  p.category === c &&
                  p.active &&
                  (city
                    ? scope === "city" ? [city, ...alsoCities].some((c) => productInCity(p, c)) : scope === "region" ? productInRegion(p, city.region, cityRegion ?? (() => undefined)) : true
                    : !region || !p.region || p.region === region),
              );
              if (ps.length === 0) return null;
              return (
                <CommandGroup key={c} heading={PRODUCT_CATEGORY_LABEL[c]}>
                  {ps.map((p) => {
                    const pr = date ? effectivePrice(pricesBy.get(p.id) ?? [], p.unit, date, pax, { oldPct }) : undefined;
                    return (
                      <CommandItem
                        key={p.id}
                        value={`${p.id} ${fold(`${p.name} ${p.vehicle ?? ""} ${p.region ? REGION_LABEL[p.region] : ""} ${p.supplierStar ? `${p.supplierStar} sao ${p.supplierStar}*` : ""}`)}`}
                        keywords={[p.name, p.vehicle ?? ""]}
                        onSelect={() => {
                          onPick(p);
                          setOpen(false);
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{p.name}{p.vehicle && <span className="text-muted-foreground"> · {p.vehicle}</span>}{p.supplierStar ? <span className="text-muted-foreground"> · {p.supplierStar} sao</span> : null}</div>
                          <div className="text-xs text-muted-foreground">{p.region ? REGION_LABEL[p.region] : ""} · /{UNIT_LABEL[p.unit]}</div>
                        </div>
                        <span className="shrink-0 text-xs tabular-nums">{pr ? <>{money(pr.cost)}{pr.season !== "NORMAL" && <span className="ml-1 text-amber-700 dark:text-amber-300">{SEASON_LABEL[pr.season]}</span>}{pr.oldYear && <span className="ml-1 text-amber-700 dark:text-amber-300">giá {pr.oldYear}</span>}</> : <span className="text-muted-foreground">chưa có giá</span>}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}


// ---------------- Chương trình gửi khách ----------------

function ProgramCard({
  h, setHeader, blocks, setBlocks, library, editable, isTour, customerName, autoIncluded,
}: {
  /** Bao gồm tự sinh từ Tính giá: số đoạn đang có, đã cũ so với dịch vụ, sinh lại */
  autoIncluded?: { count: number; stale: boolean; apply: () => void };
  isTour?: boolean;
  customerName?: string;
  h: Header;
  setHeader: (p: Partial<Header>) => void;
  blocks: Block[];
  setBlocks: (fn: (b: Block[]) => Block[]) => void;
  library: ContentBlock[];
  editable: boolean;
}) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Chương trình gửi khách<InfoTip>{isTour
            ? "Phần mở đầu, ảnh bìa và các đoạn Included / Not included / Before you go / Policies của tour — báo giá soạn từ tour sẽ chép sẵn, sales sửa riêng cho từng khách."
            : "Phần mở đầu, ảnh bìa và các đoạn Included / Not included / Before you go / Policies. Lấy từ thư viện rồi sửa riêng cho khách này được."}</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Fld label="Lời mở đầu" className="sm:col-span-2">
            <Textarea value={h.introEn ?? ""} disabled={!editable} onChange={(e) => setHeader({ introEn: e.target.value })} rows={3} placeholder={`Dear ${customerName?.trim() || "…"}, thank you for choosing EmoAsia Travel. Here is your tailor-made itinerary…`} />
          </Fld>
          <Fld label="Ảnh bìa">
            <Input value={h.coverImageUrl ?? ""} disabled={!editable} onChange={(e) => setHeader({ coverImageUrl: e.target.value })} placeholder="https://…" />
          </Fld>
          {!isTour && (
            <>
              <Fld label="Hiệu lực đến" info="Để trống = ngày gửi + số ngày ở Thông số kinh doanh">
                <Input type="date" value={h.validUntil ?? ""} disabled={!editable} onChange={(e) => setHeader({ validUntil: e.target.value || undefined })} />
              </Fld>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={h.showPrice ?? true} disabled={!editable} onChange={(e) => setHeader({ showPrice: e.target.checked })} />
                Hiện giá trên chương trình
              </label>
            </>
          )}
        </div>
        {/* Các đoạn Bao gồm / Không bao gồm / Chuẩn bị / Chính sách: thu gọn, chỉ hiện số đoạn + số đoạn sửa riêng */}
        <div className="divide-y rounded-md border">
        {BLOCK_KINDS.map((k) => {
          const list = blocks.filter((b) => b.kind === k);
          const unused = library.filter((x) => x.kind === k && x.active && !list.some((b) => b.title === x.title));
          const custom = list.filter((b) => {
            const lib = library.find((x) => x.kind === k && x.title === b.title);
            return !lib || lib.bodyEn.trim() !== b.bodyEn.trim();
          }).length;
          const defaults = isTour && list.length === 0 ? library.filter((x) => x.kind === k && x.isDefault && x.active).length : 0;
          return (
            <details key={k} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" />
                <span className="font-semibold">{BLOCK_KIND_LABEL[k]}</span>
                {k === "INCLUDED" && autoIncluded && autoIncluded.count > 0 && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", autoIncluded.stale ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900")}>tự sinh từ Tính giá · {autoIncluded.count} dòng{autoIncluded.stale ? " · cần cập nhật" : ""}</span>}
                <span className="text-xs text-muted-foreground">
                  {list.length ? `${list.length} đoạn` : defaults ? `dùng mặc định của thư viện (${defaults})` : "chưa có"}
                  {custom > 0 && <> · <span className="text-primary">{custom} sửa riêng</span></>}
                </span>
              </summary>
              <div className="space-y-2 px-3 pb-3">
                {editable && (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {k === "INCLUDED" && autoIncluded && (autoIncluded.count === 0 || autoIncluded.stale) && (
                      <Button variant="outline" size="sm" className="h-8" onClick={autoIncluded.apply}><Sparkles /> {autoIncluded.count ? "Cập nhật" : "Tự sinh"}</Button>
                    )}
                    {unused.length > 0 && (
                      <select
                        aria-label={`Thêm đoạn ${BLOCK_KIND_LABEL[k]} từ thư viện`}
                        className="h-8 rounded-md border bg-transparent px-2 text-xs"
                        value=""
                        onChange={(e) => {
                          const x = unused.find((u) => u.id === e.target.value);
                          if (x) setBlocks((bs) => [...bs, { key: newKey(), kind: k, title: x.title, bodyEn: x.bodyEn, sort: bs.length }]);
                        }}
                      >
                        <option value="">+ Từ thư viện…</option>
                        {unused.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
                      </select>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setBlocks((bs) => [...bs, { key: newKey(), kind: k as BlockKind, title: "", bodyEn: "", sort: bs.length }])}><Plus /> Đoạn mới</Button>
                  </div>
                )}
                {list.map((b) => (
                  <div key={b.key} className="grid gap-1.5 rounded-md border p-2 sm:grid-cols-[12rem_1fr_auto]">
                    <Input aria-label="Tiêu đề đoạn" value={b.title} disabled={!editable} onChange={(e) => setBlocks((bs) => bs.map((x) => (x.key === b.key ? { ...x, title: e.target.value } : x)))} className="h-8 font-medium" />
                    <Textarea aria-label={`Nội dung ${b.title}`} value={b.bodyEn} disabled={!editable} onChange={(e) => setBlocks((bs) => bs.map((x) => (x.key === b.key ? { ...x, bodyEn: e.target.value } : x)))} rows={2} className="min-h-8 text-sm" />
                    {editable && <Button variant="ghost" size="icon" className="size-8" aria-label={`Bỏ đoạn ${b.title}`} onClick={() => setBlocks((bs) => bs.filter((x) => x.key !== b.key))}><X /></Button>}
                  </div>
                ))}
              </div>
            </details>
          );
        })}
        </div>
      </CardContent>
    </Card>
  );
}

const viewFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Bật / sao chép / tắt link chương trình cho khách */
function ShareButton({ quoteId, token, onChange, viewCount, lastViewedAt, draft }: { quoteId: string; token?: string; onChange: (t?: string) => void; viewCount: number; lastViewedAt?: string; draft?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const url = token ? `${typeof window === "undefined" ? "" : window.location.origin}/p/${token}` : "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" aria-label="Link"><Link2 /> <span className="max-sm:sr-only">Link</span>{viewCount > 0 && <span className="ml-1 rounded bg-emerald-100 px-1 text-[11px] text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">👀 {viewCount}</span>}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 space-y-3 text-sm">
        {token ? (
          <>
            <p className="text-muted-foreground">Gửi link này qua WhatsApp / email. Khách xem đẹp trên điện thoại và tải PDF được. Khách mở lần đầu, bạn sẽ nhận thông báo.</p>
            <div className="flex gap-2">
              <Input readOnly aria-label="Link chương trình cho khách" value={url} className="h-8 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button
                size="sm"
                onClick={async () => {
                  await navigator.clipboard?.writeText(url).catch(() => undefined);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <Check /> : <Copy />} {copied ? "Đã chép" : "Chép"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{viewCount > 0 ? <>Khách đã mở {viewCount} lần{lastViewedAt && <> · lần cuối {viewFmt.format(new Date(lastViewedAt))}</>}</> : "Khách chưa mở link."}</p>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => start(async () => {
                if (!confirm("Tắt link? Khách mở link cũ sẽ không xem được nữa.")) return;
                const r = await unshareQuote(quoteId);
                if (r.error) toast.error(r.error);
                else onChange(undefined);
              })}
            >
              <Link2Off /> Tắt link
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">Tạo link riêng (khó đoán, không hiện trên Google) để khách xem chương trình của bản này.</p>
            {draft && <p className="text-xs text-amber-700 dark:text-amber-300">Bản này còn là nháp: khách sẽ thấy mọi chỉnh sửa tiếp theo. Nên bấm “Gửi khách” (khoá giá) trước khi gửi link.</p>}
            <Button
              size="sm"
              disabled={pending}
              onClick={() => start(async () => {
                if (draft && !confirm("Tạo link cho bản nháp? Khách sẽ thấy mọi chỉnh sửa tiếp theo của bản này.")) return;
                const r = await shareQuote(quoteId);
                if ("error" in r && r.error) toast.error(r.error);
                else onChange(r.token);
              })}
            >
              <Link2 /> Tạo link
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ---------------- Bảng tick (cách xem như bảng tính giá sheet) ----------------

function ViewSwitch({ view, onChange }: { view: "days" | "tick"; onChange: (v: "days" | "tick") => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label="Cách xem dịch vụ">
        {([["days", "Theo ngày"], ["tick", "Bảng tick"]] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => onChange(v)}
            className={cn("h-7 rounded-md px-2.5 text-sm transition-colors", view === v ? "bg-card font-medium text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}
          >
            {label}
          </button>
        ))}
      </div>
      <InfoTip>Theo ngày: dịch vụ gắn theo từng ngày của lịch trình. Bảng tick: tick dịch vụ như bảng tính giá — cùng danh sách dịch vụ; nội dung từng ngày soạn ở mục Chương trình theo ngày ngay dưới bảng.</InfoTip>
    </div>
  );
}

function RegionChips({ regions, value, onChange, className }: { regions: readonly Region[]; value: Region | ""; onChange: (r: Region | "") => void; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-1", className)} role="group" aria-label="Lọc theo miền">
      {(["", ...regions] as (Region | "")[]).map((r) => (
        <button
          key={r || "all"}
          type="button"
          aria-pressed={value === r}
          onClick={() => onChange(r)}
          className={cn("h-7 rounded-full border px-2.5 text-xs transition-colors", value === r ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
        >
          {r ? REGION_LABEL[r] : "Tất cả miền"}
        </button>
      ))}
    </div>
  );
}

/** Giá danh mục hiện tại khác giá vốn của dòng → gợi ý bấm để dùng */
function StaleHint({ line, catalog, editable, onUse }: { line: Pick<QuoteLine, "unitCost" | "name">; catalog?: number; editable: boolean; onUse: (c: number) => void }) {
  if (catalog === undefined || catalog === line.unitCost) return null;
  const label = `Danh mục: ${money(catalog)}`;
  return editable ? (
    <button type="button" onClick={() => onUse(catalog)} title="Giá danh mục hiện tại (theo ngày + số khách) — bấm để dùng" aria-label={`Dùng giá danh mục ${money(catalog)} cho ${line.name}`} className="mt-0.5 block w-full text-right text-[11px] text-amber-700 hover:underline dark:text-amber-300">
      {label}
    </button>
  ) : (
    <span className="mt-0.5 block text-right text-[11px] text-amber-700 dark:text-amber-300">{label}</span>
  );
}

// ---------------- Tour mẫu ----------------

type TourMeta = { code: string; regions: Region[]; active: boolean; half: boolean; seasonNote: string; tags: string };

function TourHeaderCard({
  h, setHeader, tm, setTour, lineRegions, days, onDays, editable,
}: {
  h: Header;
  setHeader: (p: Partial<Header>) => void;
  tm: TourMeta;
  setTour: (p: Partial<TourMeta>) => void;
  /** Các miền mà dịch vụ đang soạn đi qua (nút "Theo dịch vụ") */
  lineRegions: Region[];
  days: number;
  onDays: (n: number) => boolean;
  editable: boolean;
}) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Thông tin tour<InfoTip>Tour / chương trình mẫu: request chọn ở ô Ref package, báo giá đầu tiên chép sẵn lịch trình, nội dung và dịch vụ. Số lượng dịch vụ tự tính lại theo số khách của request; tour ½ ngày / 1 ngày chèn được vào 1 ngày của báo giá.</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-4">
        <Fld label="Tên tour" className="sm:col-span-3">
          <Input value={h.title ?? ""} disabled={!editable} onChange={(e) => setHeader({ title: e.target.value })} placeholder="Best of the North Vietnam in 5 days" />
        </Fld>
        <Fld label="Mã (tuỳ chọn)">
          <Input value={tm.code} disabled={!editable} onChange={(e) => setTour({ code: e.target.value })} placeholder="NORTH-5D" />
        </Fld>
        <Fld label="Số ngày" hint={days === 1 ? (tm.half ? "½ ngày" : "1 ngày") : `${days}N${days - 1}Đ`}>
          <DaysInput value={days} disabled={!editable} onCommit={onDays} />
        </Fld>
        {days === 1 && (
          <label className="flex items-center gap-2 self-center text-sm">
            <input type="checkbox" className="size-4" checked={tm.half} disabled={!editable} onChange={(e) => setTour({ half: e.target.checked })} />
            Nửa ngày
          </label>
        )}
        <div className="grid gap-1 sm:col-span-4">
          <span className="text-xs font-medium text-muted-foreground">Miền (chọn nhiều)</span>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Miền của tour">
            {REGIONS.map((r) => {
              const on = tm.regions.includes(r);
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={on}
                  disabled={!editable}
                  onClick={() => setTour({ regions: normRegions(on ? tm.regions.filter((x) => x !== r) : [...tm.regions, r]) })}
                  className={cn("h-8 rounded-full border px-3 text-sm transition-colors disabled:opacity-60", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                >
                  {REGION_LABEL[r]}
                </button>
              );
            })}
            {editable && lineRegions.length > 0 && lineRegions.join() !== tm.regions.join() && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setTour({ regions: lineRegions })} title="Chọn các miền mà dịch vụ của tour đi qua">
                <Sparkles /> Theo dịch vụ: {regionsLabel(lineRegions)}
              </Button>
            )}
          </div>
        </div>
        <label className="flex items-center gap-2 self-center text-sm">
          <input type="checkbox" className="size-4" checked={tm.active} disabled={!editable} onChange={(e) => setTour({ active: e.target.checked })} />
          Đang dùng (hiện ở ô Ref package)
        </label>
        <div className="grid gap-3 rounded-md border bg-muted/20 p-3 sm:col-span-4 sm:grid-cols-4">
          <p className="flex items-center text-xs font-medium text-muted-foreground sm:col-span-4">Xem thử giá<InfoTip>Không lưu vào tour: số lượng và giá vốn tính theo ngày đến + số khách dưới đây.</InfoTip></p>
          <Fld label="Ngày đến (xem thử)"><Input type="date" value={h.startDate ?? ""} disabled={!editable} onChange={(e) => setHeader({ startDate: e.target.value || undefined })} /></Fld>
          <Fld label="Số khách (xem thử)"><NumInput value={h.adults} min={1} disabled={!editable} onChange={(v) => setHeader({ adults: Math.max(1, v), rooms: Math.max(1, Math.ceil(Math.max(1, v) / 2)) })} /></Fld>
          <Fld label="Số phòng (xem thử)"><NumInput value={h.rooms} disabled={!editable} onChange={(v) => setHeader({ rooms: v })} /></Fld>
        </div>
        <Fld label="Ghi chú nội bộ" className="sm:col-span-4"><Input value={h.note ?? ""} disabled={!editable} onChange={(e) => setHeader({ note: e.target.value })} placeholder="Mùa đẹp, lưu ý khi bán…" /></Fld>
      </CardContent>
    </Card>
  );
}

/** Thay toàn bộ chương trình bằng 1 tour mẫu: chọn tour → xác nhận (báo số ngày / dịch vụ sẽ bị thay) */
function ReplaceTourDialog({ open, onOpenChange, tours, current, onReplace }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tours: DayTourData[];
  current: { days: number; lines: number; link?: boolean; request?: boolean };
  onReplace: (t: DayTourData) => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<DayTourData | null>(null);
  const close = (o: boolean) => { onOpenChange(o); if (!o) { setQ(""); setSel(null); } };
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const list = tours.filter((t) => terms.every((x) => fold(`${t.tour.name} ${t.tour.code ?? ""} ${t.tour.tags ?? ""} ${regionsLabel(t.tour.regions, false)}`).includes(x)));
  const n = sel ? tourDayCount(sel.tour.durationDays) : 0;
  const nBlocks = sel?.blocks?.length ?? 0;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            {sel ? sel.tour.name : "Thay bằng tour mẫu"}
            <InfoTip>Thay toàn bộ ngày và dịch vụ của bản này bằng tour mẫu; đoạn nội dung (Bao gồm / Không bao gồm…) thay bằng của tour nếu tour có. Số lượng dịch vụ tính lại theo số khách, giá theo ngày đi của bản này. Bảng giá tay, số khách, ngày đi giữ nguyên.</InfoTip>
          </DialogTitle>
          <DialogDescription className="sr-only">Chọn tour mẫu để thay chương trình</DialogDescription>
        </DialogHeader>
        {!sel ? (
          <div className="space-y-2">
            <Input autoFocus aria-label="Tìm tour mẫu" placeholder="Tìm tour (tên, mã, miền — gõ không dấu được)" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="max-h-80 divide-y overflow-y-auto rounded-md border text-sm">
              {list.map((t) => (
                <li key={t.tour.id}>
                  <button type="button" onClick={() => setSel(t)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted">
                    <span className="min-w-0 flex-1 truncate">{t.tour.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{durationLabel(t.tour.durationDays)}{t.tour.regions?.length ? ` · ${regionsLabel(t.tour.regions)}` : ""}</span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="px-3 py-2 text-muted-foreground">{tours.length === 0 ? "Đang tải tour mẫu…" : "Không có tour khớp"}</li>}
            </ul>
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            <p>Lấy {n} ngày · {sel.lines.length} dịch vụ{nBlocks ? ` · ${nBlocks} đoạn nội dung` : ""} từ tour.{current.request ? " Ref package của request ghi tour này." : ""}</p>
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Xoá {current.days} ngày · {current.lines} dịch vụ đang có{nBlocks ? " và các đoạn nội dung hiện tại" : ""} của bản này.
              {current.link && " Itinerary đang dùng link ngoài sẽ chuyển sang soạn trong app."}
            </p>
          </div>
        )}
        {sel && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSel(null)}>← Tour khác</Button>
            <Button onClick={() => { onReplace(sel); close(false); }}>Thay bằng tour này</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Chèn ngày từ tour mẫu: chọn tour → tick ngày → chèn thành ngày mới sau ngày này / gộp 1 ngày vào ngày này */
function TourDaysDialog({ dayNo, tours, onInsert, compact }: { dayNo: number; tours: DayTourData[]; onInsert: (t: DayTourData, pick: number[], mode: "merge" | "after") => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<DayTourData | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [mode, setMode] = useState<"merge" | "after">("after");
  const reset = () => { setQ(""); setSel(null); setPick([]); setMode("after"); };
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const list = tours.filter((t) => terms.every((x) => fold(`${t.tour.name} ${t.tour.code ?? ""} ${t.tour.tags ?? ""} ${regionsLabel(t.tour.regions, false)}`).includes(x)));
  const tourDays = sel ? Array.from({ length: tourDayCount(sel.tour.durationDays) }, (_, i) => sel.days.find((d) => d.dayNo === i + 1) ?? { dayNo: i + 1 }) : [];
  const choose = (t: DayTourData) => {
    setSel(t);
    const n = tourDayCount(t.tour.durationDays);
    setPick(n === 1 ? [1] : []);
    setMode(n === 1 ? "merge" : "after");
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" title={compact ? "Chèn từ tour mẫu" : undefined}><MapPinned /> <span className={compact ? "max-sm:sr-only" : undefined}>Chèn từ tour</span></Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            {sel ? sel.tour.name : `Chèn từ tour mẫu vào ngày ${dayNo}`}
            <InfoTip>Chép tiêu đề, bữa, điểm đến, tuyến, mô tả và dịch vụ của các ngày đã chọn. Số lượng dịch vụ tính lại theo số khách, giá theo ngày đi của báo giá này. Không chép Bao gồm / Không bao gồm.</InfoTip>
          </DialogTitle>
          <DialogDescription className="sr-only">Chọn tour mẫu và các ngày để chèn</DialogDescription>
        </DialogHeader>
        {!sel ? (
          <div className="space-y-2">
            <Input autoFocus aria-label="Tìm tour mẫu" placeholder="Tìm tour (tên, mã, miền — gõ không dấu được)" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="max-h-80 divide-y overflow-y-auto rounded-md border text-sm">
              {list.map((t) => (
                <li key={t.tour.id}>
                  <button type="button" onClick={() => choose(t)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted">
                    <span className="min-w-0 flex-1 truncate">{t.tour.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{durationLabel(t.tour.durationDays)}{t.tour.regions?.length ? ` · ${regionsLabel(t.tour.regions)}` : ""}</span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="px-3 py-2 text-muted-foreground">{tours.length === 0 ? "Đang tải tour mẫu…" : "Không có tour khớp"}</li>}
            </ul>
          </div>
        ) : (
          <div className="space-y-3">
            {mode === "after" && tourDays.length > 1 && (
              <label className="flex cursor-pointer items-center gap-2 px-3 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={pick.length === tourDays.length}
                  ref={(el) => { if (el) el.indeterminate = pick.length > 0 && pick.length < tourDays.length; }}
                  onChange={() => setPick(pick.length === tourDays.length ? [] : tourDays.map((d) => d.dayNo))}
                />
                Chọn tất cả {tourDays.length} ngày
              </label>
            )}
            <ul className="divide-y rounded-md border text-sm">
              {tourDays.map((d) => {
                const n = sel.lines.filter((l) => l.dayNo === d.dayNo).length;
                const on = pick.includes(d.dayNo);
                return (
                  <li key={d.dayNo}>
                    <label className="flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-muted/50">
                      <input
                        type={mode === "merge" ? "radio" : "checkbox"}
                        name="tour-day"
                        className="mt-0.5 size-4"
                        checked={on}
                        onChange={() => setPick(mode === "merge" ? [d.dayNo] : on ? pick.filter((x) => x !== d.dayNo) : [...pick, d.dayNo])}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">Ngày {d.dayNo}</span> · {d.title || "—"}
                        <span className="block text-xs text-muted-foreground">{[d.meals, d.overnight, n ? `${n} dịch vụ` : ""].filter(Boolean).join(" · ") || "—"}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Cách chèn">
              {([["after", `Chèn thành ngày mới sau ngày ${dayNo}`], ["merge", `Gộp vào ngày ${dayNo}`]] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={mode === k}
                  onClick={() => { setMode(k); if (k === "merge") setPick(pick.slice(0, 1)); }}
                  className={cn("h-8 rounded-md border px-3 text-sm transition-colors", mode === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {sel && (
          <DialogFooter>
            <Button variant="ghost" onClick={reset}>← Chọn tour khác</Button>
            <Button
              disabled={pick.length === 0}
              onClick={() => {
                onInsert(sel, pick, mode);
                setOpen(false);
                reset();
              }}
            >
              {mode === "merge" ? "Gộp vào ngày" : `Chèn ${pick.length || ""} ngày`}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------- Cách tính số lượng ----------------

/** "1 đơn vị / N khách": các mức hay dùng (thuyền 3 khách, cano 18 chỗ, xe điện…) */
const PER_PAX_CHOICES = [2, 3, 4, 5, 6, 8, 10, 12, 14, 15, 18, 20, 25, 30, 35, 40, 45];

/** Ô số lượng + cách tính: tự tính (theo nhóm / đơn vị), cố định (sửa tay), hoặc 1 đơn vị cho mỗi N khách */
function QtyCell({ l, ctx, editable, onChange }: { l: Line; ctx: AutoCtx; editable: boolean; onChange: (p: Partial<QuoteLine>) => void }) {
  const auto = autoQty({ ...l, perPax: null }, ctx).quantity;
  const mode = l.perPax ? `p${l.perPax}` : l.quantity === auto ? "auto" : "fixed";
  const label = l.perPax ? `1 / ${l.perPax} khách` : mode === "auto" ? "tự tính" : "cố định";
  const short = vehicleWarnings([l], ctx.pax, ctx.vehicles)[0];
  const warn = short && <div className="text-[11px] text-amber-700 dark:text-amber-300" title={short.text}>Thiếu chỗ</div>;
  if (!editable) return <div className="tabular-nums">{l.quantity}<div className="text-[11px] text-muted-foreground">{label}</div>{warn}</div>;
  return (
    <div className="grid gap-0.5">
      <NumInput ariaLabel={`Số lượng ${l.name}`} value={l.quantity} step={1} disabled={!!l.perPax} onChange={(v) => onChange({ quantity: v })} className="h-8 text-right" />
      <select
        aria-label={`Cách tính số lượng ${l.name}`}
        value={mode}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "auto") onChange({ perPax: null, quantity: auto });
          else if (v === "fixed") onChange({ perPax: null });
          else {
            const n = Number(v.slice(1));
            onChange({ perPax: n, quantity: autoQty({ ...l, perPax: n }, ctx).quantity });
          }
        }}
        className="h-6 w-full rounded border bg-transparent px-0.5 text-[11px] text-muted-foreground"
        title="Cách tính số lượng khi đổi số khách"
      >
        <option value="auto">Tự tính ({auto})</option>
        <option value="fixed">Cố định</option>
        {PER_PAX_CHOICES.map((n) => <option key={n} value={`p${n}`}>1 / {n} khách</option>)}
        {l.perPax && !PER_PAX_CHOICES.includes(l.perPax) && <option value={`p${l.perPax}`}>1 / {l.perPax} khách</option>}
      </select>
      {warn}
    </div>
  );
}

/** Tour mẫu: giá / khách theo cỡ đoàn + phụ thu phòng đơn */
function PriceGridCard({ rows, startDate }: { rows: { pax: number; pricePerPax: number; pricePerPaxUsd: number; marginLand: number; singleSupplement: number; missing: number }[]; startDate?: string }) {
  const missing = Math.max(0, ...rows.map((r) => r.missing));
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Giá từ<InfoTip>Giá / khách theo cỡ đoàn, ở phòng đôi. % lợi nhuận land theo mức tối thiểu của cỡ đoàn. Phụ thu phòng đơn = giá phòng ÷ 2 × số đêm, cộng % LN land.</InfoTip></CardTitle>
        <CardDescription>Phòng đôi · ngày đến {startDate ? fmtDate(startDate) : "—"}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <table className="w-full tabular-nums">
          <thead className="text-xs text-muted-foreground">
            <tr><th className="text-left font-normal">Khách</th><th className="text-right font-normal">VND / khách</th><th className="text-right font-normal">USD</th><th className="text-right font-normal">% LN</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pax} className="border-t">
                <td className="py-1">{r.pax}</td>
                <td className="text-right">{money(r.pricePerPax)}</td>
                <td className="text-right font-medium">{r.pricePerPaxUsd}</td>
                <td className="text-right text-muted-foreground">{r.marginLand}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows[0]?.singleSupplement ? (
          <p className="text-xs text-muted-foreground">Phụ thu phòng đơn: {money(rows[0].singleSupplement)}đ / khách</p>
        ) : (
          <p className="text-xs text-muted-foreground">Chưa có dòng khách sạn để tính phụ thu phòng đơn.</p>
        )}
        {missing > 0 && (
          <p className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100"><AlertTriangle className="size-3.5 shrink-0" />{missing} dịch vụ chưa có giá vốn — giá trên đang thiếu</p>
        )}
      </CardContent>
    </Card>
  );
}

/** Đổi nhóm dòng tự nhập: khách sạn tính theo phòng/đêm; rời khách sạn thì về "lần" */
function categoryPatch(l: Pick<QuoteLine, "unit">, category: ProductCategory): Partial<QuoteLine> {
  if (category === "HOTEL") return { category, unit: "ROOM_NIGHT" };
  return { category, unit: l.unit === "ROOM_NIGHT" ? "ITEM" : l.unit };
}


// ---------------- Điểm đến ----------------

/**
 * Ô "Điểm đến" của 1 ngày: chọn 1 thành phố (nơi nghỉ đêm — chương trình hiện "Overnight: <tên tiếng Anh>").
 * Dịch vụ "Thêm từ danh mục" của ngày lọc theo thành phố này. Ngày cũ chỉ có chữ → hiện chữ cũ + gợi ý thành phố khớp.
 */
function CityCombo({
  dayNo, value, legacy, onChange, disabled, cities, used, hint, lastDay,
}: {
  dayNo: number;
  value?: string;
  /** Nơi nghỉ dạng chữ cũ (chưa chọn thành phố) */
  legacy?: string;
  onChange: (c: City | undefined) => void;
  disabled?: boolean;
  cities: City[];
  /** Thành phố đã dùng ở các ngày khác — lên đầu */
  used: string[];
  hint?: City;
  lastDay?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const cur = value ? cities.find((c) => c.id === value) : undefined;
  const t = cityNorm(q);
  const match = (c: City) => !t || cityTerms(c).some((x) => x.includes(t)) || cityNorm(c.code).includes(t);
  const list = cities.filter((c) => (c.active || c.id === value) && match(c));
  const top = used.map((id) => list.find((c) => c.id === id)).filter((c): c is City => !!c);
  const pick = (c: City | undefined) => {
    onChange(c);
    setOpen(false);
    setQ("");
  };
  const item = (c: City, prefix: string) => (
    <CommandItem key={`${prefix}-${c.id}`} value={`${prefix}-${c.id}`} onSelect={() => pick(c)}>
      <div className="min-w-0 flex-1"><span>{c.nameEn}</span>{c.nameVi !== c.nameEn && <span className="ml-1.5 text-xs text-muted-foreground">{c.nameVi}</span>}</div>
      {c.id === value && <Check className="size-4" />}
    </CommandItem>
  );
  return (
    <div className="flex min-w-0 gap-1">
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            aria-label={`Điểm đến ngày ${dayNo}`}
            title={lastDay ? "Ngày cuối: điểm đến dùng để lọc dịch vụ, không hiện nghỉ đêm trên chương trình" : "Điểm đến (nơi nghỉ đêm) — lọc dịch vụ theo thành phố này"}
            className={cn("h-9 min-w-0 flex-1 justify-start px-3 font-normal", !cur && "text-muted-foreground")}
          >
            <MapPin className="shrink-0 opacity-60" />
            <span className="truncate">{cur ? cur.nameEn : legacy ? legacy : hint ? `Gợi ý: ${hint.nameEn}` : "Điểm đến…"}</span>
            {!cur && legacy && <span className="ml-auto shrink-0 rounded bg-amber-100 px-1 text-[10px] text-amber-800 dark:bg-amber-500/20 dark:text-amber-200" title="Chưa gán thành phố trong danh mục — chọn để lọc dịch vụ theo điểm đến">chưa gán TP</span>}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[20rem] p-0" align="end">
          <Command shouldFilter={false}>
            <CommandInput placeholder="Tìm thành phố (Hanoi, Sapa, Hội An…)" value={q} onValueChange={setQ} />
            <CommandList className="max-h-80">
              {top.length > 0 && <CommandGroup heading="Đã dùng trong lịch trình">{top.map((c) => item(c, "u"))}</CommandGroup>}
              {REGIONS.map((r) => {
                const cs = list.filter((c) => c.region === r && !top.includes(c));
                return cs.length ? <CommandGroup key={r} heading={REGION_LABEL[r]}>{cs.map((c) => item(c, r))}</CommandGroup> : null;
              })}
              {list.filter((c) => !c.region && !top.includes(c)).length > 0 && (
                <CommandGroup heading="Khác">{list.filter((c) => !c.region && !top.includes(c)).map((c) => item(c, "o"))}</CommandGroup>
              )}
              {value && (
                <CommandGroup heading="Bỏ chọn">
                  <CommandItem value="none" onSelect={() => pick(undefined)}>Không chọn điểm đến</CommandItem>
                </CommandGroup>
              )}
              {list.length === 0 && <p className="p-3 text-sm text-muted-foreground">Không có thành phố khớp — thêm ở Dịch vụ & giá › Thành phố.</p>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {!cur && hint && !disabled && (
        <Button type="button" variant="outline" size="icon" className="size-9 shrink-0" title={`Dùng gợi ý: ${hint.nameEn}`} aria-label={`Dùng gợi ý điểm đến ngày ${dayNo}: ${hint.nameEn}`} onClick={() => onChange(hint)}>
          <Check />
        </Button>
      )}
    </div>
  );
}

/** Ngày cuối không có Overnight — chuyển thành phố của ô đó sang Destinations */
/** Ô chọn dạng nhóm nút liền (mockup D25): nhãn nhỏ + các lựa chọn trên nền xám */
function Seg({ label, value, options, onChange, disabled, hideLabel }: { label: string; value: string; options: (readonly [string, string])[]; onChange: (v: string) => void; disabled?: boolean; hideLabel?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      {!hideLabel && <span className="text-xs text-muted-foreground">{label}</span>}
      <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
        {options.map(([v, l]) => (
          <button key={v} type="button" disabled={disabled} aria-pressed={value === v} onClick={() => onChange(v)}
            className={cn("h-7 rounded-md px-2.5 text-sm transition-colors disabled:cursor-not-allowed", value === v ? "bg-card font-medium text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Booking: gửi bản cập nhật cho điều hành — giá theo bản này khác giá bán đã chốt → chọn giữ hay cập nhật giá bán */
function PushOpsDialog({ open, onOpenChange, revision, isMain, soldVnd, quoteVnd, pending, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  revision: number;
  isMain: boolean;
  soldVnd: number;
  quoteVnd: number;
  pending: boolean;
  onConfirm: (price: boolean) => void;
}) {
  const [choice, setChoice] = useState<"keep" | "update" | "">("");
  const diff = quoteVnd - soldVnd;
  const differs = soldVnd > 0 && diff !== 0;
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setChoice(""); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            Gửi điều hành
            <InfoTip>Gửi bản cập nhật Booking form theo dịch vụ của RV{revision}: dòng chưa đặt tự cập nhật, dòng đã đặt chuyển Cần đổi / Cần huỷ.{isMain ? "" : ` RV${revision} thành bản chính và khoá lại.`}</InfoTip>
          </DialogTitle>
          <DialogDescription>{isMain ? `Bản chính RV${revision}` : `RV${revision} thành bản chính`}</DialogDescription>
        </DialogHeader>
        {differs && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2">
              <span className="text-muted-foreground">Giá bán booking</span><span className="text-right tabular-nums">{fmtMoney(soldVnd, "VND")}</span>
              <span className="text-muted-foreground">Theo RV{revision}</span>
              <span className="text-right tabular-nums">{fmtMoney(quoteVnd, "VND")} <b className={diff > 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700"}>({diff > 0 ? "+" : "−"}{fmtMoney(Math.abs(diff), "VND")})</b></span>
            </div>
            <div className="grid gap-2" role="radiogroup" aria-label="Giá bán">
              <label className="flex items-start gap-2"><input type="radio" name="pushPrice" className="mt-1" checked={choice === "keep"} onChange={() => setChoice("keep")} /> <span>Giữ giá bán{diff > 0 && <span className="block text-xs text-muted-foreground">công ty chịu chênh</span>}</span></label>
              <label className="flex items-start gap-2"><input type="radio" name="pushPrice" className="mt-1" checked={choice === "update"} onChange={() => setChoice("update")} /> <span>Cập nhật giá bán theo RV{revision}</span></label>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Huỷ</Button>
          <Button disabled={pending || (differs && !choice)} onClick={() => onConfirm(differs && choice === "update")}><Send /> Gửi điều hành</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
