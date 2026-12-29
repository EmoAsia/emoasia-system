"use client";

import { CHANNELS, type Channel } from "@/lib/domain/channel";
import { confirmDialog, promptDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { localTrips, localTripWarnings } from "@/lib/domain/vehicle-zones";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadDayTours } from "@/app/actions/day-tours";
import { aiPlanQuote, aiSuggestServices } from "@/app/actions/quote-ai";
import { linesForDays, type MissingItem } from "@/lib/domain/service-suggest";
import { AiServicesDialog, type ServiceSuggestion } from "./ai-services-dialog";
import { cleanPlan, composeProgram, planSummary } from "@/lib/domain/tour-compose";
import { useRouter } from "next/navigation";
import { QuoteMessageDialog, SendQuoteDialog, type QuoteMessaging } from "./quote-send";
import { fixTitleDays, programNotes, sendErrors, titleDaysWarning, type SendNote } from "@/lib/domain/quote-check";
import {
  Download,
  FileText,
  ArrowDown,
  ArrowUp,
  ExternalLink, AlertTriangle, Ban, Maximize2, Check, ChevronDown, Copy, CopyPlus, Eye, MessageCircle, Link2, Link2Off, Lock, Map as MapIcon, MapPin, MapPinned, MoreHorizontal, Plus, RefreshCw, Send, Sparkles, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import { allowedItinerarySources, allowedPricingModes } from "@/lib/domain/quote-owner";
import { TickGrid, type OpsTag } from "./tick-grid";
import type { QuoteWarn } from "./quote-warn";
import { pushQuoteToOps, quoteOpsChanges, useTourForRequest } from "@/app/actions/quotes";
import type { OpsChanges } from "@/lib/data/booking-quote";
import { paxText } from "@/lib/domain/pax-range";
import { tripDiffers, tripLabel, tripPeople, type TripNow } from "@/lib/domain/quote-source";
import { QuoteSourceDialog } from "../../_trip/quote-source-dialog";
import { ProgramStudio, dayFlag, type StudioSel } from "./program-studio";
import { DayContent, type Snippet } from "./day-content";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import type { ServiceStatus } from "@/lib/domain/types";
import { isNightly, tripNights, coverage, coverageGaps, freshMornings, gapSummary, gridRows, hasOnDay, skipsAfterInsert, skipsAfterRemove, withBreakfast, type CoverageSkip } from "@/lib/domain/tick-grid";
import { costDiffs, holidayPatch, lineCoster, repriceMoved, repriceTrip } from "@/lib/domain/quote-reprice";
import { holidayOf, type HolidayRate } from "@/lib/domain/transport";
import { autoProduct, doubleGuideDays, insertProgramDay, moveProgramDay, movedDayNo, offPlaceDays, realignAfterInsert, removeProgramDay, resizeProgram, syncAutoDays } from "@/lib/domain/auto-days";
import { createQuote, declineQuote, deleteQuote, saveQuote, sendQuote, setRequestTourFromQuote, shareQuote, unshareQuote } from "@/app/actions/quotes";
import { deleteTour, duplicateTour, saveQuoteAsTour, saveTour } from "@/app/actions/tours";
import {
  NEW_TOUR_NAME, durationLabel, insertDayTour, insertTourDaysAfter, normRegions, quoteFromTour, tourDayCount, regionsLabel, regionsOfLines, singleSupplementCost, singleSupplementSell, tourLinesFromQuote, tourMissing, tourPriceGrid, type TourBlock, type TourDay, type TourLine, type TourProduct,
} from "@/lib/domain/tour";
import { programChanges, replaceName } from "@/lib/domain/program-diff";
import { BLOCK_KINDS, BLOCK_KIND_LABEL, blockMissing, blockRow, blocksForQuote, formatDayImages, parseDayImages, suggestDescription, type BlockKind, type ContentBlock, type QuoteBlock } from "@/lib/domain/program";
import { excludedList, includedFromLines, includedList, isDerivedIncluded, isWholeList, unlistedServices, type AutoIncluded, type IncludedItem } from "@/lib/domain/included";
import { needsNameEn, serviceNameEn } from "@/lib/domain/service-name";
import { SaveState, StashBar } from "./save-state";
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
import { actionErrorText, needsUser, toastActionError, useRun } from "@/components/use-run";
import {
  PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABEL, REGIONS, REGION_LABEL, SEASON_LABEL, UNIT_LABEL, effectivePrice, type Product, type ProductCategory, type ProductPrice, type Region, type Unit,
  priceVnd,
} from "@/lib/domain/catalog";
import { addDays, fmtDate, todayISO, vnDay, fmtDateTime } from "@/lib/domain/dates";
import { MAX_MARKUP, marginFromMarkup, minMarginFor } from "@/lib/domain/finance";
import { ageInfo, childAgeEn, fillAges, partyShort, partyText } from "@/lib/domain/guests";
import { DEFAULT_CHILD_PCT, guestSplit, hasChildRate, singleGuestsOf,
  type ItinerarySource, BOOKING_QUOTE_STATUS_LABEL, QUOTE_STATUS_LABEL, dayDate, halfRoomCost, toUsd, markupPct, quoteTotals, MAX_QUOTE_DAYS,
  type Quote, type QuoteDay, type QuoteLine,
} from "@/lib/domain/quote";
import {
  PRICE_LINE_CATEGORIES, PRICE_LINE_CATEGORY_LABEL, PRICE_PER, PRICE_PER_LABEL, QUOTE_CURRENCIES, catalogCurrency, fmtMoney, lineTotal, manualRate, manualTotals, newPriceLine, scalePaxLines, singleUnit, unitOddWarning,
  type ManualPriceLine, type PricingMode, type QuoteCurrency,
} from "@/lib/domain/quote-price";
import { COMMON_GROUP_SIZES, MAX_TIERS, catalogTier, cleanTiers, mainSplit, overrideMargin, shiftMargin, tierWarnings, type CatalogTierResult, type PaxTier } from "@/lib/domain/quote-tiers";
import {
  autoCtx, autoQty, cabinPerPaxFor, groupProducts, hotelNightsWarning, lineName, manualUnit, swapUnits, swapVehicles, syncAuto, vehicleWarnings, type AutoCtx, type VehicleRule,
} from "@/lib/domain/quote-auto";
import { cityNorm, cityOfText, cityTerms, productInCity, productInRegion, type City } from "@/lib/domain/city";
import { overnightWarnings, staysForNight } from "@/lib/domain/overnight";
import { money, pct } from "@/lib/format";
import { NUM_ERROR, numText, parseNumText, readNum, selectAllProps, showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";

type Line = QuoteLine & { key: string; rowId?: string };
/** Dòng tự nhập chưa gõ gì thì chưa lưu; có giá mà chưa có tên thì lưu tên tạm (server bắt buộc có tên) */
const savable = (ls: Line[]): Line[] =>
  ls.filter((l) => l.name.trim() || l.unitCost > 0).map((l) => (l.name.trim() ? l : { ...l, name: `${PRODUCT_CATEGORY_LABEL[l.category]} chưa có tên` }));
/** Giá cỡ nhóm tự tính; thiếu giá vốn → 0 (không hiện cho khách) */
const tierPrice = (r?: CatalogTierResult) => (r && !r.missing.length ? r.landPerPaxUsd : 0);
type PLine = ManualPriceLine & { key: string };
type Tier = PaxTier & { key: string };
type Header = Pick<
  Quote,
  "title" | "startDate" | "adults" | "children" | "infants" | "foc" | "childPct" | "childAirPct" | "childFrom" | "adultFrom" | "marginLand" | "marginFlight" | "marginOverseas" | "usdRate" | "singleSupplement" | "singleGuests" | "note" | "introEn" | "showPrice" | "validUntil" | "depositPercent" | "itinerarySource" | "itineraryUrl"
> & { pricingMode: PricingMode; currency: QuoteCurrency };
type Block = QuoteBlock & { key: string };
/** Booking: so với bản đã gửi điều hành (Tính giá) và bản khách đã xác nhận / đã gửi (Chương trình) — mockup Booking */
export interface BookingCtx {
  bookingNo?: string;
  isMain: boolean;
  mainRevision?: number;
  opsSent: boolean;
  /** Tour đã hoàn tất / booking đã huỷ: không đổi bản chính, giá bán, không gửi điều hành */
  locked: boolean;
  /** Giá bán đã chốt của booking, USD cả đoàn (chia theo số khách của bản đang soạn thì mới so được với giá / khách) */
  soldTotalUsd: number;
  /** Giá bán booking (VND, cả đoàn) */
  soldVnd?: number;
  /** Booking tính bằng USD: so giá theo USD (tỷ giá booking có thể khác tỷ giá báo giá) */
  inUsd?: boolean;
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

/** Giá / khách trong thông báo của Dùng AI */
const usdText = (n: number) => (n > 0 ? `USD ${Math.round(n).toLocaleString("en-US")}` : "—");

export function QuoteEditor({
  quote, initialDays, initialLines, initialBlocks, library, products, prices, editable, canRevise, margins, acceptSlot, notice, revisionPicker, tourMode, canSaveAsTour, cities, catalogEdit, customerName, messaging, validUntilDefault, opsServices, bookingCtx, trip, dayTourCount, dayToursExclude, transportHolidays, aiQuote,
}: {
  /** Dịp lễ nhà xe cộng %, số ngày của tuyến nhiều ngày — nhắc ở dòng xe */
  transportHolidays?: { rates: HolidayRate[]; routeDays: Record<string, number> };
  /** Booking: so với bản đã gửi điều hành / khách đã xác nhận */
  bookingCtx?: BookingCtx;
  /** Ngày đến, số khách đang ghi ở request / booking — bản này khác thì nhắc + nút Áp dụng */
  trip?: TripNow;
  quote: Quote;
  initialDays: QuoteDay[];
  initialLines: QuoteLine[];
  /** Danh mục từ gói tải sẵn ở trình duyệt (`QuoteEditorLoader`) — vài nghìn dịch vụ / dòng giá */
  products: Product[];
  prices: ProductPrice[];
  editable: boolean;
  canRevise: boolean;
  initialBlocks: QuoteBlock[];
  /** Thư viện đoạn nội dung mẫu */
  library: ContentBlock[];
  /** Thông số kinh doanh: margin tối thiểu + quy tắc chọn xe */
  margins: { minMarginB2C: number; minMarginGroup10: number; minMarginGroup20: number; vehicleRules?: VehicleRule[]; depositPercent?: number; childPct?: number; childFrom?: number; adultFrom?: number; childAirPct?: number; oldPricePct?: number };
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
  /** Nút Dùng AI (cờ aiAssist + khoá Claude API, bản nháp sửa được): ghép chương trình từ tour mẫu theo yêu cầu khách */
  aiQuote?: boolean;
  /** Tour đang sửa (tour mẫu) — không tự chèn chính nó */
  dayToursExclude?: string;
  /** Hiện nút "Lưu thành tour mẫu" */
  canSaveAsTour?: boolean;
  /** Thành phố (điểm đến) cho ô Điểm đến của từng ngày + lọc dịch vụ */
  cities?: City[];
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
  const [h, setH] = useState<Header>({
    title: tourMode && quote.title === NEW_TOUR_NAME ? "" : quote.title, startDate: quote.startDate, adults: quote.adults, children: quote.children, infants: quote.infants ?? 0, foc: quote.foc ?? 0, childPct: quote.childPct, childAirPct: quote.childAirPct ?? margins.childAirPct, childFrom: quote.childFrom ?? margins.childFrom, adultFrom: quote.adultFrom ?? margins.adultFrom,
    marginLand: quote.marginLand, marginFlight: quote.marginFlight, marginOverseas: quote.marginOverseas, usdRate: quote.usdRate,
    singleSupplement: quote.singleSupplement, singleGuests: quote.singleGuests ?? 0, note: quote.note,
    introEn: quote.introEn, showPrice: quote.showPrice ?? true, validUntil: quote.validUntil,
    pricingMode: quote.pricingMode ?? "CATALOG", currency: quote.currency ?? "USD",
    depositPercent: quote.depositPercent,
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
  const [pending, start] = useRun();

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
  /** Dịch vụ cho quy tắc tự gán ngày: kèm các thành phố cùng miền (auto-days.ts) */
  const autoOf = useCallback((p: Product) => autoProduct(p, cities ?? []), [cities]);
  const autoById = useCallback((id: string) => { const p = productsById.get(id); return p && autoOf(p); }, [productsById, autoOf]);
  const groups = useMemo(() => groupProducts(products), [products]);
  const groupIndex = useMemo(() => new Map(groups.flatMap((g) => g.options.map((o) => [o.product.id, g] as const))), [groups]);
  const groupOf = useCallback((id: string) => groupIndex.get(id), [groupIndex]);
  /** Giá vốn danh mục (VND) của dòng theo ngày, số đêm, km và số khách (quote-reprice.ts — cùng cách với lúc lưu) */
  const costInfo = useMemo(
    () => lineCoster({ productOf: (id) => productsById.get(id), pricesOf: (id) => pricesBy.get(id) ?? [], startDate: h.startDate, usdRate: h.usdRate, oldPct: margins.oldPricePct }),
    [productsById, pricesBy, h.startDate, h.usdRate, margins.oldPricePct],
  );
  const costOf = useCallback((l: Parameters<typeof costInfo>[0], n: number) => costInfo(l, n)?.cost, [costInfo]);
  /** Giá của 1 sản phẩm chưa có dòng (ô chọn dịch vụ) */
  const priceOf = useCallback((p: Pick<Product, "id">, dayNo: number | null | undefined, nights = 1) => costOf({ productId: p.id, dayNo, times: nights }, pax), [costOf, pax]);
  const catalogOf = useCallback((l: Parameters<typeof costInfo>[0]) => costOf(l, pax), [costOf, pax]);
  /** Dịp lễ nhà xe cộng % vào ngày của dòng (dịch vụ theo tuyến xe) */
  const holidayAt = useCallback((l: Pick<QuoteLine, "productId" | "dayNo">) => {
    const p = l.productId ? productsById.get(l.productId) : undefined, from = l.dayNo && h.startDate ? dayDate(h.startDate, l.dayNo) : undefined;
    return !tourMode && transportHolidays && p?.transportRouteId && from ? holidayOf(transportHolidays.rates, p.region, from, addDays(from, (transportHolidays.routeDays[p.transportRouteId] ?? 1) - 1)) : undefined;
  }, [productsById, h.startDate, tourMode, transportHolidays]);
  const holidayPct = useCallback((l: Pick<QuoteLine, "productId" | "dayNo">) => holidayAt(l)?.pct || undefined, [holidayAt]);
  /** Dòng đang tính theo giá năm cũ / ngày Tết chưa có giá Tết / dịp lễ nhà xe cộng % / giá nhà xe / chưa VAT (giá sửa tay thì không nhắc) */
  const priceNote = useCallback((l: QuoteLine) => {
    const c = l.costManual ? undefined : costInfo(l, pax);
    if (!c || c.cost !== l.unitCost) return undefined;
    // Vé, tour ghép… thường không có giá Tết riêng → không nhắc
    const holiday = c.tariff ? undefined : holidayAt(l);
    const noTet = c.noTet && !holiday && ["HOTEL", "CRUISE", "TRANSPORT", "GUIDE"].includes(l.category);
    return c.oldYear || noTet || c.tariff || holiday || c.noVat ? { oldYear: c.oldYear, noTet, tariff: c.tariff, holiday, noVat: c.noVat } : undefined;
  }, [costInfo, pax, holidayAt]);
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
          repick: costOf,
          minMargin: (n) => minMarginFor(n, margins),
          // giống lúc lưu (actions/quotes.ts): đổi loại xe theo cỡ nhóm
          groupOf,
          vehicleRules: margins.vehicleRules,
        }),
      );
    }
    return m;
  }, [manual, tiers, h, lines, costOf, margins, groupOf]);
  const main = useMemo(
    // Màn soạn (nội bộ) luôn tách giá danh mục theo USD; "Báo khách bằng" chỉ đổi đơn vị trên chương trình gửi khách
    () => mainSplit({ ...h, currency: manual ? h.currency : "USD", priceLines }, lines),
    [h, manual, priceLines, lines],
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
  /** Đổi số khách, cách tính trẻ em: % lãi land đi theo cỡ đoàn, giữ phần sales thêm / bớt so với mức chuẩn; giá tay: dòng / khách cho cả đoàn đổi theo */
  const setGuests = (patch: Partial<Pick<Header, "adults" | "children" | "infants" | "childPct">>) => {
    const next = { adults: h.adults, children: h.children, infants: h.infants, childPct: h.childPct, ...patch };
    // Nháp có trước khi có giá trẻ em: thêm trẻ lần đầu thì theo mức chung
    if (next.childPct === undefined && !h.children) next.childPct = margins.childPct ?? DEFAULT_CHILD_PCT;
    const n0 = h.adults + h.children, n1 = next.adults + next.children;
    edit<Header>((x) => ({ ...x, ...next, foc: Math.min(x.foc ?? 0, next.adults - 1), marginLand: shiftMargin(x.marginLand, n0, n1, (n) => minMarginFor(n, margins)) }), setH);
    setPriceLines((ls) => scalePaxLines(ls, n0, n1));
  };
  const setDay = (dayNo: number, patch: Partial<QuoteDay>) => edit<QuoteDay[]>((ds) => ds.map((d) => (d.dayNo === dayNo ? { ...d, ...patch } : d)), setDays);

  /**
   * Đổi chuyến hoặc dời dòng → tính lại, chỉ các số chưa sửa tay:
   * - số khách / số ngày / ngày guide: số lượng, số xe, loại xe (quote-auto.ts);
   * - ngày đến / số khách / tỷ giá: giá vốn theo danh mục cho chuyến mới; dòng dời ngày, đổi số đêm: giá theo ngày mới (quote-reprice.ts).
   */
  const ctx = useMemo(() => autoCtx(h, days.length, lines, margins.vehicleRules), [h, days.length, lines, margins.vehicleRules]);
  const calc = useRef({ ctx, h, lines, catalogOf, holidayPct, undo: false });
  useEffect(() => {
    const prev = calc.current;
    calc.current = { ctx, h, lines, catalogOf, holidayPct, undo: false };
    if (!editable || manual || prev.undo) return;
    const auto = prev.ctx.pax !== ctx.pax || prev.ctx.beds !== ctx.beds || prev.ctx.rooms !== ctx.rooms || prev.ctx.singles !== ctx.singles || prev.ctx.days !== ctx.days || prev.ctx.guideDays !== ctx.guideDays;
    const trip = prev.h.startDate !== h.startDate || prev.ctx.pax !== ctx.pax || prev.h.usdRate !== h.usdRate;
    // Vừa chọn khách sạn / tàu cho đêm nào thì sáng hôm sau có sẵn bữa sáng
    const mornings = prev.lines === lines ? [] : freshMornings(prev.lines, lines, ctx.days);
    if (mornings.length) setDays((ds) => (ds.some((d) => mornings.includes(d.dayNo) && !d.meals) ? withBreakfast(ds, lines, mornings) : ds));
    if (!auto && !trip && prev.lines === lines) return;
    const counted = (ls: Line[]) => (auto ? swapVehicles(syncAuto(ls, prev.ctx, ctx), groupOf, prev.ctx.pax, ctx.pax, (l, p) => costOf({ ...l, productId: p.id }, ctx.pax), ctx.vehicles, prev.catalogOf) : ls);
    const priced = (ls: Line[]) => (trip ? repriceTrip(ls, prev.catalogOf, catalogOf, { was: prev.holidayPct, now: holidayPct }) : ls);
    setLines((ls) => priced(repriceMoved(prev.lines, counted(ls), catalogOf, holidayPct)));
    // Giá vốn đổi theo chuyến → báo để sales biết giá bán vừa đổi vì sao
    const old = new Map(lines.map((l) => [l.key, l.unitCost]));
    const next = trip ? priced(counted(lines)) : [];
    const changed = next.filter((l) => old.get(l.key) !== l.unitCost).length, kept = next.filter((l) => l.productId && l.costManual && old.get(l.key) === l.unitCost).length;
    if (!changed) return;
    const by = prev.h.startDate !== h.startDate ? (h.startDate ? `ngày đến ${fmtDate(h.startDate)}` : "") : prev.ctx.pax !== ctx.pax ? `đoàn ${ctx.pax} khách` : `tỷ giá ${h.usdRate.toLocaleString("vi-VN")}`;
    toast(`Đã lấy giá mới cho ${changed} dịch vụ${by && ` theo ${by}`}${kept ? ` · ${kept} dòng sửa tay giữ nguyên` : ""}`, {
      id: "reprice",
      action: { label: "Hoàn tác", onClick: () => { calc.current.undo = true; setH(prev.h); setLines(prev.lines); setDirty(true); } },
    });
  }, [ctx, h, lines, catalogOf, holidayPct, costOf, editable, manual, groupOf]);

  /** Chèn / xoá ngày giữa chương trình: dời dịch vụ, nối / cắt đêm khách sạn, dòng tự gán tính lại (auto-days.ts) */
  const autoMake = (base: Line, dayNo: number | null, times?: number): Line => ({ ...base, id: undefined, key: newKey(), dayNo, times: times ?? base.times });
  const addDayAfter = (after: number) => {
    const r = insertProgramDay(days, lines, after, autoById, autoMake);
    r.days = withBreakfast(r.days, r.lines, [after + 1]);
    daysRef.current = r.days; // dòng tự gán đã tính lại ở trên — không để effect bên dưới tính lần nữa theo ngày cũ
    setDays(r.days); setLines(r.lines); setSkips((xs) => skipsAfterInsert(xs, after)); setDirty(true);
    return r;
  };
  /** Xoá ngày; hỏi trước nếu mất dịch vụ không tự gán (dòng tự gán tự tính lại nên không đếm). false = huỷ */
  const dropDay = (dayNo: number) => {
    const r = removeProgramDay(days, lines, dayNo, autoById, autoMake);
    const lost = [r.lost > 0 && `xoá ${r.lost} dịch vụ của ngày đó`, r.trimmed > 0 && `bớt 1 đêm ${r.trimmed} khách sạn / du thuyền`].filter(Boolean).join(" và ");
    if (lost && !confirm(`Xoá ngày ${dayNo} sẽ ${lost}. Tiếp tục?`)) return false;
    daysRef.current = r.days;
    setDays(r.days); setLines(r.lines); setSkips((xs) => skipsAfterRemove(xs, dayNo)); setDirty(true);
    return true;
  };
  /** Kéo thả / Chuyển ngày: nội dung + dịch vụ đi theo ngày, ngày tháng giữ theo vị trí (auto-days.ts `moveProgramDay`). false = huỷ */
  const moveDay = (from: number, to: number) => {
    const r = moveProgramDay(days, lines, from, to, autoById, autoMake);
    if (r.days === days) return false;
    if (r.trimmed > 0 && !confirm(`Chuyển ngày ${from} thành ngày ${to} sẽ bớt đêm ${r.trimmed} khách sạn / du thuyền (đêm rơi vào ngày cuối). Tiếp tục?`)) return false;
    const at = movedDayNo(days.length, from, to);
    daysRef.current = r.days;
    setDays(r.days); setLines(r.lines); setSkips((xs) => xs.map((x) => ({ ...x, d: at(x.d) }))); setDirty(true);
    return true;
  };
  /** Đổi Số ngày: thêm / bớt ở cuối, khách sạn cắt đêm cho vừa (auto-days.ts `resizeProgram`) */
  const changeDayCount = (n: number) => {
    const r = resizeProgram(days, lines, n, MAX_QUOTE_DAYS, autoById);
    if (r.days.length === days.length) return true;
    const lost = [r.lost > 0 && `xoá ${r.lost} dịch vụ ở các ngày / đêm ngoài tour`, r.trimmed > 0 && `bớt đêm ${r.trimmed} khách sạn / du thuyền`].filter(Boolean).join(" và ");
    if (lost && !confirm(`Bớt ${r.removedDays} ngày cuối sẽ ${lost}. Tiếp tục?`)) return false;
    // Không đụng daysRef: `resizeProgram` để dòng tự gán cho effect syncAutoDays tính lại theo số ngày mới
    setDays(withBreakfast(r.days, r.lines, r.days.slice(days.length).map((d) => d.dayNo)));
    setLines(r.lines);
    setSkips((xs) => xs.filter((x) => x.d <= r.days.length));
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
    setLines((ls) => syncAutoDays(ls, prev, days, autoById,
      (base, dayNo, times) => ({ ...base, id: undefined, key: newKey(), dayNo, times: times ?? base.times })));
  }, [days, editable, manual, autoById]);

  const addProduct = (p: Product, dayNo: number | null) => {
    const pr = priceOf(p, dayNo);
    const a = autoQty({ ...p, name: lineName(p) }, ctx);
    edit<Line[]>(
      (ls) => [
        ...ls,
        {
          key: newKey(), dayNo, sort: ls.length, productId: p.id, category: p.category, name: lineName(p), unit: p.unit,
          unitCost: pr ?? 0, quantity: a.quantity, times: (dayNo ? 1 : a.times) ?? 1, km: p.km ?? null, perPax: p.perPax ?? null,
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
          const { perPax, quantity } = swapUnits(l, p, ctx);
          const times = tripNights({ ...p, name: lineName(p) }) ? 1 : l.times; // tàu giá trọn chuyến: không nhân số đêm
          // Dịch vụ mới chưa có giá → 0 (báo thiếu), không giữ giá của dịch vụ cũ
          return { ...l, productId: p.id, name: lineName(p), unit: p.unit, category: p.category, km, perPax, quantity, times, unitCost: catalogOf({ productId: p.id, dayNo: l.dayNo, times, km }) ?? 0, costManual: undefined };
        }),
      setLines,
    );

  // Request / booking đã đổi ngày đến hoặc số khách so với bản này
  const tripOff = !!trip && !tourMode && tripDiffers(h, trip);
  const tripName = quote.bookingId ? "Booking" : "Request";
  const tripNowText = trip ? tripLabel({ startDate: trip.startDate ?? h.startDate, pax: paxText(trip) || pax }) : "";
  /** Lấy ngày đến + số khách theo request / booking — như sales tự sửa 2 ô đó: số lượng, loại xe, giá chưa sửa tay tính lại ở effect trên */
  const applyTrip = () => {
    if (!trip) return;
    setGuests(tripPeople(h, trip));
    if (trip.startDate) setHeader({ startDate: trip.startDate });
  };

  /** Tour mẫu: vừa bấm "Cập nhật giá" → lần lưu tới ghi ngày kiểm giá */
  const pricesChecked = useRef(false);
  const [checkedAt, setCheckedAt] = useState(tourMode?.tour.priceCheckedAt);
  /** Dòng khác giá danh mục: danh mục đã đổi giá / sales sửa tay / danh mục chưa có giá cho ngày + cỡ đoàn này */
  const diffs = useMemo(() => costDiffs(manual ? [] : lines, catalogOf), [manual, lines, catalogOf]);
  /** Tàu đang tính khác đơn vị giá của danh mục (cabin ↔ khách) */
  const cabinOld = manual ? [] : lines.filter((l) => l.productId && cabinPerPaxFor(l, productsById.get(l.productId), ctx) !== undefined);
  /** Tàu mà danh mục chưa rõ giá cabin hay giá khách: đang tạm nhân theo khách */
  const cabinUnknown = manual ? [] : lines.filter((l) => l.productId && l.unitCost > 0 && productsById.get(l.productId)?.perPaxUnclear);
  /** Lấy giá danh mục hiện tại cho các dòng cũ; giá sửa tay giữ nguyên (đổi từng dòng ở ô Đơn giá) */
  const refreshPrices = () => {
    if (tourMode) { pricesChecked.current = true; setDirty(true); }
    const before = lines;
    const old = new Set([...diffs.stale, ...cabinOld].map((l) => l.key));
    const kept = diffs.manual.length ? ` · ${diffs.manual.length} dòng sửa tay giữ nguyên` : "";
    if (!old.size) return void toast.success(`Giá đã đúng danh mục${kept}`);
    edit<Line[]>((ls) => ls.map((l) => {
      if (!old.has(l.key)) return l;
      const cabin = cabinPerPaxFor(l, productsById.get(l.productId!), ctx);
      return { ...l, unitCost: l.costManual ? l.unitCost : catalogOf(l) ?? l.unitCost, ...(cabin !== undefined ? { perPax: cabin, quantity: autoQty({ ...l, perPax: cabin }, ctx).quantity } : {}) };
    }), setLines);
    toast.success(`Đã cập nhật giá ${old.size} dịch vụ${kept}`, { action: { label: "Hoàn tác", onClick: () => edit<Line[]>(() => before, setLines) } });
  };
  const nightsWarning = manual ? null : hotelNightsWarning(lines, days.length);
  const vehicleWarns = manual ? [] : vehicleWarnings(lines, ctx.pax, ctx.vehicles);
  /** Phụ thu phòng đơn gợi ý từ các dòng khách sạn */
  const ssSuggest = manual || pax <= 1 ? 0 : singleSupplementSell(singleSupplementCost(lines), h.marginLand);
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
  /** Ai trả bao nhiêu: trẻ em theo %, khách miễn phí (guestSplit) */
  const split = guestSplit(h), kids = !tourMode && hasChildRate(split), unit = kids ? "người lớn" : "khách";
  /** Có khách ở phòng đơn mà số khách của dòng cao hơn số tự tính → nửa phòng đó bị thu 2 lần */
  const doubled = manual || tourMode || !singles ? [] : [...new Set(lines.filter((l) => l.unit === "ROOM_NIGHT" && l.unitCost > 0 && l.quantity > autoQty(l, ctx).quantity).map((l) => l.name))];
  /** Bình quân / khách gồm phụ thu phòng đơn — so với giá đã chốt của booking (cũng là tổng ÷ số khách) */
  /** Giá đã chốt của booking và giá bản này theo cùng một tiền tệ: cả hai tính bằng USD thì so USD, không thì VND */
  const soldCur: QuoteCurrency = bookingCtx?.inUsd && (manual ? h.currency : catalogCurrency(h)) === "USD" ? "USD" : "VND";
  const sold = bookingCtx ? { currency: soldCur, sold: soldCur === "USD" ? bookingCtx.soldTotalUsd : bookingCtx.soldVnd ?? 0, now: manual ? (soldCur === "USD" ? mTotals.total : mTotals.totalPrice) : soldCur === "USD" ? totals.clientTotal : totals.totalPrice } : undefined;
  const soldUsd = bookingCtx ? Math.round(bookingCtx.soldTotalUsd / pax) : 0;
  const avgUsd = singles || kids || split.foc ? toUsd(totals.totalPrice / pax, h.usdRate) : totals.pricePerPaxUsd;
  /** Tour mẫu: bảng "Giá từ" theo cỡ đoàn, tính từ dịch vụ đang soạn (chưa lưu cũng được) */
  const grid = useMemo(() => {
    if (!tourMode) return [];
    const tl = tourLinesFromQuote(savable(lines).map(({ key: _k, rowId: _r, ...l }) => l), ctx);
    return tourPriceGrid(tl, days.length, {
      costOf,
      groupOf,
      margins: (n) => ({ marginLand: minMarginFor(n, margins), marginFlight: h.marginFlight, marginOverseas: h.marginOverseas }),
      usdRate: h.usdRate,
      vehicleRules: ctx.vehicles,
    });
  }, [tourMode, lines, ctx, days.length, costOf, groupOf, margins, h.marginFlight, h.marginOverseas, h.usdRate]);
  const cityById = useMemo(() => new Map((cities ?? []).map((c) => [c.id, c])), [cities]);
/** Xe trong khu vực hạn chế xe (Sapa): từng chuyến cần xe local — vehicle-zones.ts */
  const carTrips = useMemo(() => (manual ? [] : localTrips(lines, {
    startDate: tourMode ? undefined : h.startDate || undefined, skips,
    days: days.map((d) => ({ dayNo: d.dayNo, cityCode: d.cityId ? cityById.get(d.cityId)?.code : undefined, title: d.title, text: d.descriptionEn, meals: d.meals })),
  })), [manual, tourMode, lines, h.startDate, skips, days, cityById]);
  const noted = useMemo(() => (manual ? [] : lines.flatMap((l) => { const c = priceNote(l); return c ? [{ name: l.name, ...c }] : []; })), [manual, lines, priceNote]);
  const olds = noted.filter((x) => x.oldYear);
  const noTets = tourMode ? [] : noted.filter((x) => x.noTet), holidays = noted.filter((x) => x.holiday), noVats = noted.filter((x) => x.noVat);
  /** Dịch vụ gán vào ngày chương trình không tới nơi đó (tiễn Nội Bài ở ngày bay về từ Sài Gòn) */
  const misplaced = useMemo(() => (manual ? [] : gridRows(lines, days.length).flatMap((r) => {
    const p = r.whole || !r.lines[0].productId ? undefined : autoById(r.lines[0].productId);
    const bad = p ? offPlaceDays(p, r.days, days) : [];
    return bad.length ? [`${r.lines[0].name} (ngày ${bad.join(", ")})`] : [];
  })), [manual, lines, days, autoById]);
  const twoGuides = manual ? undefined : doubleGuideDays(lines);
  const names = (xs: { name: string }[]) => { const u = [...new Set(xs.map((x) => x.name))]; return `${u.slice(0, 3).join(", ")}${u.length > 3 ? ` và ${u.length - 3} dịch vụ khác` : ""}`; };
  const surcharged = holidays.filter((x) => x.holiday!.pct), unknownPct = holidays.filter((x) => !x.holiday!.pct);
  const holidayText = surcharged.length ? `Xe đi dịp ${[...new Set(surcharged.map((x) => `${x.holiday!.name} (nhà xe +${x.holiday!.pct}%)`))].join(", ")}, giá chưa cộng: ${names(surcharged)}` : "";
  const addHoliday = () => edit<Line[]>((ls) => ls.map((l) => { const x = priceNote(l)?.holiday; return x?.pct ? { ...l, ...holidayPatch(l, x.pct) } : l; }), setLines);
  const refreshFix = { label: "Cập nhật giá", onClick: refreshPrices };
  const titleWarn = tourMode ? null : titleDaysWarning(h.title, days.length);
  const halfRooms = manual || tourMode || !totals.totalPrice ? 0 : halfRoomCost(lines);
  const extraWarnings: QuoteWarn[] = [
    ...(!manual && !h.startDate ? ["Chưa có ngày đến: giá vốn đang lấy tạm theo hôm nay, chọn ngày thì tính lại"] : []),
    ...(diffs.stale.length ? [{ text: `Danh mục đã đổi giá: ${names(diffs.stale)} đang tính theo giá cũ`, action: refreshFix }] : []),
    ...(cabinOld.length ? [{ text: `${names(cabinOld)}: số lượng đang tính khác đơn vị giá của danh mục (cabin / khách)`, action: refreshFix }] : []),
    ...(cabinUnknown.length ? [`${names(cabinUnknown)}: danh mục chưa rõ giá cabin hay giá khách, đang nhân theo số khách`] : []),
    ...(diffs.noPrice.length ? [`Danh mục chưa có giá cho ngày / cỡ đoàn này: ${names(diffs.noPrice)}, đang giữ giá cũ`] : []),
    ...(noTets.length ? [`Chuyến rơi vào Tết mà chưa có giá Tết: ${names(noTets)} — hỏi NCC, giá thật thường cao hơn`] : []),
    ...(holidayText ? [editable ? { text: holidayText, action: { label: "Cộng vào giá", onClick: addHoliday } } : holidayText] : []),
    ...(unknownPct.length ? [`Xe đi dịp ${[...new Set(unknownPct.map((x) => x.holiday!.name))].join(", ")}, nhà xe chưa ghi % lễ tết: ${names(unknownPct)}. Hỏi giá rồi sửa tay`] : []),
    ...(noVats.length ? [`Giá danh mục chưa gồm VAT: ${names(noVats)}`] : []),
    ...(olds.length ? [`${olds.length} dòng đang tính theo giá cũ (${[...new Set(olds.map((x) => `giá ${x.oldYear}`))].sort().join(", ")}), chưa có giá mới`] : []),
    ...(manual ? [] : localTripWarnings(carTrips)),
    ...(nightsWarning ? [nightsWarning] : []),
    ...(!singles && halfRooms > 0
      ? [`Đoàn lẻ khách, giá phòng đang tính ở ghép đôi: đặt đủ phòng thì vốn thêm ${money(halfRooms)}đ, lãi còn ${pct(((totals.totalPrice - totals.totalCost - halfRooms) / totals.totalPrice) * 100)}. Có khách ở một mình thì điền ô Khách ở phòng đơn; ở phòng triple thì bỏ qua`] : []),
    ...(doubled.length ? [`${doubled.join(", ")}: đang tính nhiều hơn số khách, mà khách ở phòng đơn đã trả thêm nửa phòng qua phụ thu — tính trùng. Xoá trống ô Số khách để về số tự tính`] : []),
    // Khách sạn thường không thu trẻ ngủ chung, tàu thì có: vốn chỉ tính theo cabin
    ...(kids && ctx.beds! < ctx.pax && lines.some((l) => l.category === "CRUISE" && l.unitCost > 0 && (l.unit === "ROOM_NIGHT" || l.perPax === 2))
      ? ["Trẻ em ngủ chung cabin: vốn tàu chưa gồm phụ thu trẻ em, hỏi tàu rồi thêm dòng phụ thu nếu có"] : []),
    ...(!tourMode && singles && !h.singleSupplement ? [`${singles} khách ở phòng đơn nhưng chưa có mức phụ thu — công ty đang chịu phần phòng này`] : []),
    ...new Set(vehicleWarns.map((w) => `Xe “${w.line.name.split(" · ")[0]}”: ${w.text}`)),
    ...(misplaced.length ? [`Dịch vụ ở ngày chương trình không tới nơi đó: ${misplaced.join(", ")}`] : []),
    ...(twoGuides ? [`Ngày ${twoGuides.days.join(", ")} đang tính ${twoGuides.names.length} guide: ${twoGuides.names.join(", ")}`] : []),
    ...(manual ? [] : overnightWarnings(days, lines)),
    ...(titleWarn ? [{ text: titleWarn, action: { label: "Mở", onClick: () => goFix("common") } }] : []),
    ...(manual || tourMode ? [] : tierWarnings({ pax, landUsd: kids ? 0 : main.landPerPax }, tiers, tierCalc, h.usdRate)),
  ];
  const warnings = [...totals.warnings, ...extraWarnings];
  const priceText = (v: number) => (totals.per.currency === "USD" ? `USD ${v.toLocaleString("en-US")}` : `${money(v)}đ`);
  /** D24: 2 tab cấp 1 — Itinerary (lịch trình + nội dung gửi khách) / Pricing (tính giá) — nhớ trên trình duyệt */
  const newTour = !!tourMode && quote.title === NEW_TOUR_NAME && initialLines.length === 0;
  const [part, setPartState] = useState<"itinerary" | "pricing">(newTour ? "itinerary" : "pricing");
  useEffect(() => {
    if (localStorage.getItem("quotePart") === "itinerary") setPartState("itinerary");
  }, []);
  const setPart = (v: "itinerary" | "pricing") => {
    setPartState(v);
    localStorage.setItem("quotePart", v);
  };
  /** Đêm thiếu nơi nghỉ (bấm ở bảng tính giá) → mở đúng ngày ở Chương trình, con trỏ ở ô Overnight */
  const openStay = (d: number) => {
    setTickFull(false); setPart("itinerary"); setStudioDay(d);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[aria-label="Điểm đến ngày ${d}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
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
      childPct: h.childPct ?? null,
      depositPercent: h.depositPercent ?? null,
      itineraryUrl: h.itineraryUrl ?? "",
      note: h.note ?? "",
      days: days.map((d) => ({
        dayNo: d.dayNo, title: d.title ?? "", meals: d.meals ?? "", overnight: d.overnight ?? "", cityId: d.cityId ?? null, destCityIds: d.destCityIds ?? [], descriptionEn: d.descriptionEn ?? "", imageUrl: d.imageUrl ?? "",
      })),
      introEn: h.introEn ?? "",
      showPrice: h.showPrice ?? true,
      validUntil: h.validUntil ?? "",
      blocks: blocks.filter((b) => !blockMissing(b)).map((b, i) => blockRow(b, i)),
      lines: savable(lines).map(({ key: _k, rowId: _r, id: _i, quoteId: _q, ...l }, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, costManual: !!l.costManual, note: l.note ?? "" })),
      priceLines: priceLines.map(({ key: _k, ...l }) => ({ ...l, label: l.label ?? "" })),
      paxTiers: tiers.filter((t) => t.pax >= 1).map(({ key: _k, ...t }) => ({ pax: t.pax, price: t.auto ? tierPrice(tierCalc.get(t.pax)) : t.price, auto: !manual && !!t.auto })),
      coverageSkips: skips,
    }),
    [h, days, lines, blocks, priceLines, tiers, tierCalc, manual, skips],
  );

  // --- Chế độ tour mẫu ---
  const [tm, setTm] = useState(() => ({
    code: tourMode?.tour.code ?? "", regions: tourMode?.tour.regions ?? ([] as Region[]), active: tourMode?.tour.active ?? true, half: (tourMode?.tour.durationDays ?? 1) < 1,
    seasonNote: tourMode?.tour.seasonNote ?? "", tags: tourMode?.tour.tags ?? "", channels: tourMode?.tour.channels ?? (["B2C"] as Channel[]),
  }));
  const setTour = (patch: Partial<typeof tm>) => {
    setTm((x) => ({ ...x, ...patch }));
    setDirty(true);
  };
  const tourPayload = () => {
    const p = payload();
    return {
      updatedAt: updatedAt.current, code: tm.code, name: h.title?.trim() || "", durationDays: days.length === 1 && tm.half ? 0.5 : days.length,
      regions: tm.regions, introEn: p.introEn, note: h.note ?? "", active: tm.active,
      seasonNote: tm.seasonNote, tags: tm.tags, channels: tm.channels, pricesChecked: pricesChecked.current,
      days: p.days, blocks: p.blocks,
      lines: tourLinesFromQuote(savable(lines).map(({ key: _k, ...l }) => l), ctx).map((l, i) => ({ ...l, sort: i, dayNo: l.dayNo ?? null, productId: l.productId ?? null, note: l.note ?? "" })),
    };
  };
  /** Chèn ngày từ tour mẫu: gộp 1 ngày vào ngày này, hoặc chèn các ngày đã chọn thành ngày mới sau ngày này */
  const insertFromTour = (dayNo: number, t: DayTourData, pick: number[], mode: "merge" | "after") => {
    const o = {
      pax, beds: ctx.beds, rooms: ctx.rooms, singles: ctx.singles,
      costOf,
      groupOf,
      vehicleRules: ctx.vehicles,
    };
    if (mode === "merge") {
      const day = days.find((x) => x.dayNo === dayNo);
      if (!day || !pick[0]) return;
      const r = insertDayTour(day, t.tour, t.days, t.lines, days.length, o, pick[0]);
      edit<QuoteDay[]>((ds) => ds.map((x) => (x.dayNo === dayNo ? r.day : x)), setDays);
      const fresh = r.lines.filter((l) => !hasOnDay(lines, l.productId, dayNo, days.length));
      edit<Line[]>((ls) => [...ls, ...fresh.map((l, i) => ({ ...l, key: newKey(), sort: ls.length + i }))], setLines);
      const dup = r.lines.length - fresh.length;
      toast.success(`Đã gộp ngày ${pick[0]} của “${t.tour.name}” vào ngày ${dayNo}${fresh.length ? ` · ${fresh.length} dịch vụ` : ""}${dup ? ` · bỏ ${dup} dịch vụ ngày này đã có` : ""}`);
      return;
    }
    if (days.length + pick.length > MAX_QUOTE_DAYS) return void toast.error(`Tối đa ${MAX_QUOTE_DAYS} ngày`);
    const r = insertTourDaysAfter(days, lines, dayNo, t.days, t.lines, pick, o);
    const old = r.lines.filter((l): l is Line => "key" in l);
    // Dịch vụ đang tính Cả tour (nước, tips…) tự tăng theo số ngày → không thêm dòng ngày nữa
    const added = r.lines.filter((l) => !("key" in l) && !hasOnDay(lines, l.productId, null, days.length)).map((l, i) => ({ ...(l as QuoteLine), key: newKey(), sort: lines.length + i }));
    daysRef.current = r.days as QuoteDay[];
    setDays(r.days as QuoteDay[]);
    setLines([...realignAfterInsert(days, lines, r.days as QuoteDay[], old, autoById, autoMake), ...added]);
    setSkips((xs) => skipsAfterInsert(xs, dayNo, r.added));
    setDirty(true);
    toast.success(`Đã chèn ${r.added} ngày của “${t.tour.name}” sau ngày ${dayNo}`);
  };

  /** Tên tour / lời mở đầu sales tự viết (khác mọi tour mẫu) → giữ khi thay tour; còn đang chép nguyên từ tour cũ thì theo tour mới */
  const notFromTour = (v: string | undefined, of: (t: TourProduct) => string | undefined) => !!v?.trim() && !tourList.some((x) => of(x.tour)?.trim() === v.trim());
  const ownTitle = notFromTour(h.title, (t) => t.name);
  const ownIntro = notFromTour(h.introEn, (t) => t.introEn);
  /** Thay toàn bộ chương trình bằng 1 tour mẫu: ngày, dịch vụ, đoạn nội dung (Bao gồm / Không bao gồm…) */
  const replaceWithTour = (t: DayTourData) => {
    const r = quoteFromTour(t.tour, t.days, t.lines, t.blocks ?? [], {
      pax, beds: ctx.beds, rooms: ctx.rooms, singles: ctx.singles,
      costOf,
      groupOf,
      vehicleRules: ctx.vehicles,
    });
    daysRef.current = r.days;
    setDays(r.days);
    setLines(r.lines.map((l, i) => ({ ...l, key: newKey(), sort: i })));
    // Loại đoạn nào tour có thì lấy của tour; không có thì giữ đoạn đang soạn, chưa soạn thì lấy đoạn mặc định của thư viện
    const kinds = new Set(r.blocks.map((b) => b.kind));
    setBlocks(blocksForQuote([...r.blocks, ...blocks.filter((b) => !kinds.has(b.kind))], library, !manual).map((b) => ({ ...b, key: newKey() })));
    setSkips([]);
    // Chương trình đang là link ngoài → chuyển sang soạn trong app để khách thấy lịch trình vừa lấy
    setH((x) => ({ ...x, title: ownTitle ? x.title : t.tour.name, introEn: ownIntro ? x.introEn : t.tour.introEn, itinerarySource: "BUILDER" }));
    setDirty(true);
    toast.success(`Đã thay bằng “${t.tour.name}” · ${r.days.length} ngày · ${r.lines.length} dịch vụ`);
    // Bản của request → Ref package của request ghi tour này
    if (quote.requestId && !quote.bookingId) void setRequestTourFromQuote(quote.id, t.tour.id).then((x) => { if (x?.error) toast.error(`Chưa ghi Ref package: ${x.error}`); });
  };
  const [replaceOpen, setReplaceOpen] = useState(false);

  /**
   * Dùng AI: AI trả kế hoạch ghép ngày (giữ ngày đang có / lấy ngày tour mẫu / ngày mới chỉ có tiêu đề), màn soạn dựng lại
   * chương trình bằng cách chép ngày + dịch vụ như Chèn từ tour (giá từ danh mục theo ngày mới). Thông báo có Hoàn tác.
   */
  const [aiPending, setAiPending] = useState(false);
  const runAi = async () => {
    if (!dayTours) return void toast("Đang tải tour mẫu, thử lại sau giây lát");
    setAiPending(true);
    try {
      const res = await aiPlanQuote(quote.id, { adults: h.adults, children: h.children, days: days.map((x) => ({ dayNo: x.dayNo, title: x.title, cityId: x.cityId })) });
      if (res.error || !res.plan) return void toast.error(res.error ?? "AI không trả lời được, thử lại");
      const tours = tourList.map((t) => ({ tour: t.tour, days: t.days, lines: t.lines }));
      const plan = cleanPlan(res.plan, days.length, tours, MAX_QUOTE_DAYS);
      if (!plan.length) return void toast.error("AI chưa ghép được chương trình từ tour mẫu, thử lại hoặc làm tay");
      const o = { pax, beds: ctx.beds, rooms: ctx.rooms, singles: ctx.singles, costOf, groupOf, vehicleRules: ctx.vehicles };
      // Chương trình đang trống → tour nền mang theo Bao gồm / Không bao gồm, tên tour, lời mở đầu như Thay bằng tour mẫu
      const empty = !lines.length && days.every((x) => !x.title?.trim() && !x.cityId && !x.descriptionEn?.trim());
      const r = composeProgram(plan, { days, lines }, tours, o, empty ? res.baseTourId : undefined);
      const before = { days, lines, blocks, skips, title: h.title, introEn: h.introEn };
      // Dòng khách sạn bị tách làm 2 đoạn: đoạn sau là dòng mới
      const seen = new Set<string>();
      const kept = r.kept.map((l) => (seen.has(l.key) ? { ...l, id: undefined, key: newKey() } : (seen.add(l.key), l)));
      const next = [...kept, ...r.added.map((l) => ({ ...l, key: newKey() }))].map((l, i) => ({ ...l, sort: i }));
      const removed = lines.filter((l) => !seen.has(l.key)).length;
      daysRef.current = r.days;
      setDays(r.days);
      setLines(next);
      setSkips([]);
      const base = r.baseTourId ? tourList.find((t) => t.tour.id === r.baseTourId) : undefined;
      if (base) {
        const rb = quoteFromTour(base.tour, base.days, [], base.blocks ?? [], o).blocks;
        const kinds = new Set(rb.map((b) => b.kind));
        setBlocks(blocksForQuote([...rb, ...blocks.filter((b) => !kinds.has(b.kind))], library, !manual).map((b) => ({ ...b, key: newKey() })));
        setH((x) => ({ ...x, title: ownTitle ? x.title : base.tour.name, introEn: ownIntro ? x.introEn : base.tour.introEn }));
        if (quote.requestId && !quote.bookingId) void setRequestTourFromQuote(quote.id, base.tour.id).then((x) => { if (x?.error) toast.error(`Chưa ghi Ref package: ${x.error}`); });
      }
      setDirty(true);
      toast.success(`AI đã ghép chương trình ${r.days.length} ngày`, {
        description: [
          planSummary(plan),
          `Dịch vụ: thêm ${r.added.length} · bỏ ${removed}`,
          `Giá / khách: ${usdText(totals.pricePerPaxUsd)} → ${usdText(quoteTotals(h, next, minMargin).pricePerPaxUsd)}`,
          res.note,
        ].filter(Boolean).join(". "),
        duration: 20_000,
        action: {
          label: "Hoàn tác",
          onClick: () => {
            daysRef.current = before.days;
            setDays(before.days);
            setLines(before.lines);
            setBlocks(before.blocks);
            setSkips(before.skips);
            setH((x) => ({ ...x, title: before.title, introEn: before.introEn }));
            setDirty(true);
          },
        },
      });
    } catch {
      toast.error("AI không trả lời được, thử lại");
    } finally {
      setAiPending(false);
    }
  };

  /**
   * Dùng AI ở tab Tính giá: AI chọn dịch vụ trong danh mục cho chương trình đang có (không đổi ngày nào) → hộp duyệt →
   * dòng tạo như khi tick ở bảng (ngày, số đêm, số lượng tự tính, giá danh mục theo ngày). Thông báo có Hoàn tác.
   */
  const [svc, setSvc] = useState<{ picks: ServiceSuggestion[]; missing: MissingItem[] } | null>(null);
  const runAiServices = async () => {
    setAiPending(true);
    try {
      const res = await aiSuggestServices(quote.id, {
        adults: h.adults, children: h.children,
        days: days.map((x) => ({ dayNo: x.dayNo, title: x.title, cityId: x.cityId, destCityIds: x.destCityIds, meals: x.meals, descriptionEn: x.descriptionEn })),
        lines: lines.map((l) => ({ productId: l.productId, dayNo: l.dayNo, name: l.name })),
      });
      if (res.error || !res.picks) return void toast.error(res.error ?? "AI không trả lời được, thử lại");
      // Bỏ ngày đã có dịch vụ này (đã tick sau lần hỏi trước)
      const picks = res.picks.flatMap((pk): ServiceSuggestion[] => {
        const p = productsById.get(pk.productId);
        if (!p) return [];
        // Khách sạn / tàu theo đêm: ngày cuối không có đêm nghỉ
        // Cùng tuyến loại xe khác, cùng khách sạn hạng phòng khác cũng là đã có
        const same = groupOf(p.id)?.options.map((x) => x.product.id) ?? [p.id];
        const has = (dn: number | null) => same.some((id) => hasOnDay(lines, id, dn, days.length));
        const free = pk.days.filter((dn) => !has(dn) && (!isNightly(p) || dn < days.length));
        if (pk.days.length ? !free.length : has(null)) return [];
        return [{ ...pk, days: free, name: lineName(p), category: p.category }];
      });
      if (!picks.length && !res.missing?.length) return void toast("AI không thấy dịch vụ nào cần thêm");
      setSvc({ picks, missing: res.missing ?? [] });
    } catch {
      toast.error("AI không trả lời được, thử lại");
    } finally {
      setAiPending(false);
    }
  };
  const addSuggested = (picked: ServiceSuggestion[]) => {
    const before = lines;
    const add: Line[] = [];
    for (const pk of picked) {
      const p = productsById.get(pk.productId);
      if (!p) continue;
      const a = autoQty({ ...p, name: lineName(p) }, ctx);
      for (const x of linesForDays({ ...p, name: lineName(p) }, pk.days, days.length)) {
        const times = x.times ?? (x.dayNo ? 1 : a.times) ?? 1;
        add.push({
          key: newKey(), dayNo: x.dayNo, sort: 0, productId: p.id, category: p.category, name: lineName(p), unit: p.unit,
          unitCost: catalogOf({ productId: p.id, dayNo: x.dayNo, times, km: p.km ?? null }) ?? 0, quantity: a.quantity, times, km: p.km ?? null, perPax: p.perPax ?? null,
        });
      }
    }
    const next = [...lines, ...add].map((l, i) => ({ ...l, sort: i }));
    setLines(next);
    setDirty(true);
    setSvc(null);
    toast.success(`Đã thêm ${picked.length} dịch vụ`, {
      description: `Giá / khách: ${usdText(totals.pricePerPaxUsd)} → ${usdText(quoteTotals(h, next, minMargin).pricePerPaxUsd)}`,
      duration: 15_000,
      action: { label: "Hoàn tác", onClick: () => { setLines(before); setDirty(true); } },
    });
  };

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
  /** Lúc bắt đầu có thay đổi chưa lưu; 0 = chưa có */
  const dirtySince = useRef(0);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  /**
   * Lỗi lần lưu gần nhất: dữ liệu chưa hợp lệ (`snap` = nội dung bị từ chối, sửa tiếp thì tự lưu lại), không tới được máy chủ
   * (`tries`: thử lại sau 3 / 10 / 30 giây và khi có mạng), hoặc `stale` = người khác vừa lưu, phải tải lại — không lưu tiếp để khỏi ghi đè.
   */
  const [saveErr, setSaveErr] = useState<{ text: string; snap?: string; stale?: boolean; tries?: number } | null>(null);
  // Phần soạn chưa lưu được cất ở máy này; tải lại trang (hết phiên đăng nhập, người khác vừa lưu) thì khôi phục được
  const stashKey = `draft:${tourMode ? `tour:${tourMode.tour.id}` : `quote:${quote.id}`}`;
  const [stashed, setStashed] = useState<{ at: string; snap: string } | null>(null);
  const stash = () => { try { localStorage.setItem(stashKey, JSON.stringify({ at: new Date().toISOString(), snap: snapRef.current })); } catch { /* máy chặn lưu trữ */ } };
  const dropStash = () => { try { localStorage.removeItem(stashKey); } catch { /* như trên */ } setStashed(null); };
  useEffect(() => {
    try {
      // Bản đã khoá (gửi khách) thì phần cất không dùng được nữa
      if (!editable) return void localStorage.removeItem(stashKey);
      const x = JSON.parse(localStorage.getItem(stashKey) ?? "null") as { at: string; snap: string } | null;
      if (x?.snap === snapRef.current) localStorage.removeItem(stashKey);
      else if (x?.snap) setStashed(x);
    } catch { /* bản cất hỏng: bỏ qua */ }
  }, [editable, stashKey]);
  useEffect(() => {
    if (!saveErr || !dirty) return;
    const t = setTimeout(stash, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveErr, dirty, snapshot]);
  const restoreStash = () => {
    if (!stashed) return;
    const x = JSON.parse(stashed.snap);
    const p = (tourMode ? x.p : x) as ReturnType<typeof payload>;
    const { updatedAt: _u, days: ds, lines: ls, blocks: bs, priceLines: pl, paxTiers, coverageSkips, ...head } = p;
    calc.current.undo = true;
    daysRef.current = ds as QuoteDay[];
    setH({ ...head, childAirPct: h.childAirPct, childFrom: h.childFrom, adultFrom: h.adultFrom, startDate: head.startDate || undefined, validUntil: head.validUntil || undefined, singleSupplement: head.singleSupplement ?? undefined, depositPercent: head.depositPercent ?? undefined, childPct: head.childPct ?? undefined });
    setDays(ds as QuoteDay[]);
    setLines(ls.map((l) => ({ ...l, key: newKey() })));
    setBlocks(bs.map((b) => ({ ...b, key: newKey() })));
    setPriceLines(pl.map((l) => ({ ...l, key: newKey() })));
    setTiers(paxTiers.map((t) => ({ ...t, key: newKey() })));
    setSkips(coverageSkips);
    if (tourMode) setTm(x.tm);
    setDirty(true);
    setStashed(null);
  };
  /** Tải lại trang khi không lưu tiếp được: cất phần đang soạn trước, không hỏi "rời trang" */
  const leaving = useRef(false);
  const reload = () => { stash(); leaving.current = true; window.location.reload(); };

  const save = useCallback(
    async (silent = false, quiet = false) => {
      if (savingRef.current) return false;
      savingRef.current = true;
      setSaving(true);
      const snap = snapRef.current;
      const r: Awaited<ReturnType<typeof saveQuote>> & { offline?: boolean } = await (tourMode ? saveTour(tourMode.tour.id, tourPayload(), { quiet }) : saveQuote(quote.id, payloadRef.current(), { quiet }))
        .catch((e) => {
          const need = needsUser(e);
          if (need === "login") toastActionError(e);
          if (need) return { error: actionErrorText(e), stale: need === "reload", offline: need === "login" };
          return { error: navigator.onLine ? "không tới được máy chủ, đang thử lại" : "mất mạng, có mạng sẽ tự lưu", offline: true };
        });
      savingRef.current = false;
      setSaving(false);
      if (r.error) {
        if (!quiet) toast.error(r.error);
        setSaveErr((x) => ({ text: r.error!, stale: r.stale, ...(r.offline ? { tries: (x?.tries ?? 0) + 1 } : { snap }) }));
        stash();
        return false;
      }
      if (r.updatedAt) updatedAt.current = r.updatedAt;
      if (tourMode && pricesChecked.current) { pricesChecked.current = false; setCheckedAt(new Date().toISOString()); }
      // Booking: tính lại thay đổi so với bản đã gửi điều hành theo bản vừa lưu
      if (bookingCtx && !tourMode) void quoteOpsChanges(quote.id).then((c) => c && setOpsChanges(c));
      // Sửa thêm trong lúc lưu → vẫn còn thay đổi chưa lưu
      if (snapRef.current === snap) setDirty(false);
      dirtySince.current = 0;
      setSavedAt(new Date().toTimeString().slice(0, 5));
      setSaveErr(null);
      dropStash();
      if (!silent) toast.success(tourMode ? "Đã lưu tour" : "Đã lưu báo giá");
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quote.id, payload, tourMode, tm, ctx],
  );

  // Tự lưu (báo giá nháp & tour mẫu) sau 2,5 giây ngừng sửa, gõ liền tay thì 15 giây một lần (không làm mới trang)
  useEffect(() => {
    if (!dirty || !editable || saving || saveErr?.stale || saveErr?.snap === snapshot) return;
    dirtySince.current ||= Date.now();
    const again = () => void save(true, true);
    const t = setTimeout(again, saveErr?.tries ? [3000, 10_000, 30_000][Math.min(saveErr.tries, 3) - 1] : Math.max(0, Math.min(2500, dirtySince.current + 15_000 - Date.now())));
    if (saveErr?.tries) window.addEventListener("online", again);
    return () => { clearTimeout(t); window.removeEventListener("online", again); };
  }, [dirty, snapshot, editable, saving, save, saveErr]);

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
      if (dirty && !leaving.current) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty, editable, save]);

  const incomplete = blocks.filter((b) => blockMissing(b)).length;
  const run = (fn: () => Promise<unknown>) => start(async () => void (await fn()));
  const saveState = editable && <SaveState dirty={dirty} saving={saving} savedAt={savedAt} error={saveErr?.text} onReload={saveErr?.stale || (saveErr?.tries ?? 0) > 2 ? reload : undefined} incomplete={incomplete} onSave={() => run(() => save())} />;

  // --- Gửi khách: kiểm tra trước, khoá bản + tạo link, rồi soạn tin (quote-send.tsx) ---
  const unitOdd = manual ? unitOddWarning(mTotals) : null;
  const sendErrs = sendErrors({
    manual,
    lineCount: lines.length,
    pricedLines: priceLines.filter((l) => l.price > 0).length,
    startDate: h.startDate,
    pricePerPax: manual ? mTotals.pricePerPax : totals.pricePerPax,
    missingItineraryLink: !tourMode && h.itinerarySource === "LINK" && !/^https?:\/\//i.test(h.itineraryUrl ?? ""),
    validUntil: h.validUntil,
    today: todayISO(),
  });
  // Bao gồm khách thấy: suy từ dịch vụ ở Tính giá + phần sales sửa / ẩn / thêm (included.ts)
  const autoInc = useMemo(() => includedFromLines(manual ? [] : lines, days, (id) => productsById.get(id)?.nameEn), [manual, lines, days, productsById]);
  const incItems = useMemo(() => includedList(blocks, autoInc), [blocks, autoInc]);
  const excShown = useMemo(() => new Set(excludedList(blocks, incItems.flatMap((x) => (x.autoKey ? [x.autoKey] : []))).map((b) => b.key)), [blocks, incItems]);
  /** Dịch vụ hiện tên cho khách mà danh mục chưa có tên tiếng Anh → khách thấy tên bỏ dấu */
  const viNames = manual ? [] : [...new Map(lines.filter((l) => needsNameEn(l, l.productId ? productsById.get(l.productId)?.nameEn : undefined)).map((l) => [l.name, l])).values()];
  // Bảng tick: chỗ chương trình cần mà chưa có dịch vụ (không chặn gửi — sales có thể đánh dấu "không cần")
  const cov = useMemo(() => coverage(days, lines, skips), [days, lines, skips]);
  const covGaps = useMemo(() => (manual || tourMode ? [] : coverageGaps(cov, days)), [manual, tourMode, cov, days]);
  const daysWarn = !tourMode && trip?.days && trip.days !== days.length ? [`${tripName} ghi ${trip.days} ngày, chương trình ${days.length} ngày`] : [];
  const tripWarn = tripOff ? [`${tripName} ghi ${tripNowText}, bản này tính cho ${tripLabel({ startDate: h.startDate, pax })}`] : [];
  /** Lời mở đầu còn nguyên của 1 tour mẫu khác số ngày ("Four easy-paced days…" dưới tiêu đề 8 ngày) */
  const introTour = tourMode || !h.introEn?.trim() ? undefined
    : tourList.filter((t) => t.tour.introEn?.trim() === h.introEn!.trim()).find((t, _, xs) => xs.every((x) => tourDayCount(x.tour.durationDays) !== days.length));
  /** Từ hộp Gửi mở đúng ngày / phần cần sửa */
  const goFix = (to: NonNullable<SendNote["go"]>) => {
    setSendOpen(false);
    setPart(to === "pricing" ? "pricing" : "itinerary");
    if (to !== "pricing") setStudioDay(to);
  };
  const fixable = (n: SendNote): QuoteWarn => ({ text: n.text, action: n.go ? { label: "Mở", onClick: () => goFix(n.go!) } : undefined });
  const toPricing = (text: string): QuoteWarn => fixable({ text, go: "pricing" });
  const sendWarns: QuoteWarn[] = [
    ...tripWarn, ...daysWarn,
    ...(tourMode ? [] : programNotes({ days, builder: h.itinerarySource !== "LINK", title: h.title, blocks, included: incItems, unlisted: unlistedServices(blocks, autoInc), incomplete })).map(fixable),
    ...(introTour ? [fixable({ text: `Lời mở đầu chép nguyên từ tour ${tourDayCount(introTour.tour.durationDays)} ngày, chương trình có ${days.length} ngày`, go: "common" })] : []),
    ...(viNames.length ? [{
      text: `Chưa có tên tiếng Anh, khách thấy ${viNames.slice(0, 3).map((l) => `“${serviceNameEn(l).name}”`).join(", ")}${viNames.length > 3 ? ` và ${viNames.length - 3} dịch vụ khác` : ""}`,
      href: viNames.length === 1 && viNames[0].productId && catalogEdit?.all ? `/catalog/${viNames[0].productId}` : undefined,
    }] : []),
    ...(manual
      ? [...(unitOdd ? [toPricing(unitOdd)] : []), ...(titleWarn ? [fixable({ text: titleWarn, go: "common" })] : [])]
      : warnings.map((w): QuoteWarn => (typeof w === "string" ? toPricing(w) : w))),
    ...(covGaps.length ? [toPricing(`Còn ${covGaps.length} chỗ chương trình cần mà chưa có dịch vụ: ${gapSummary(covGaps)}`)] : []),
  ];
  const [sendOpen, setSendOpen] = useState(false);
  /** Tạo RV mới khi chuyến đã đổi → popup chọn theo chuyến hiện tại / giữ như bản này */
  const [sourceOpen, setSourceOpen] = useState(false);
  // Vừa khoá bản này ở bước 1 → trang dựng lại ở trạng thái Đã gửi và mở luôn bước soạn tin
  const [msgOpen, setMsgOpen] = useState(() => {
    const go = openComposeFor === quote.id && quote.status !== "DRAFT";
    if (go) openComposeFor = null;
    return go;
  });
  const enPrice = (v: number) => (totals.per.currency === "VND" ? fmtMoney(v, "VND") : `USD ${v.toLocaleString("en-US")}`);
  const quoteVars = {
    price_per_pax: manual ? fmtMoney(mTotals.perPax, mTotals.currency)
      : !totals.per.total ? "" : kids ? `${enPrice(totals.per.total)} (adult), ${enPrice(totals.child.total)} (child ${childAgeEn(h)})` : enPrice(totals.per.total),
    valid_until: h.validUntil || validUntilDefault ? enDateVar(h.validUntil || validUntilDefault!) : "",
    revision: String(quote.revision),
  };
  const confirmSend = async () => {
    // Giá cỡ nhóm tự tính theo danh mục lúc này: lưu lại cả khi chưa sửa gì, để khách nhận đúng số đang hiện ở màn soạn
    for (let i = 0; savingRef.current && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
    if ((dirtyRef.current || tiers.some((t) => t.auto)) && !(await save(true, true))) return false;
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
  const [studioDay, setStudioDay] = useState<StudioSel>(newTour ? "common" : 1);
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
  const pushOps = bookingCtx && bookingCtx.opsSent && !bookingCtx.locked && (editable || bookingCtx.isMain) && !manual ? () => run(async () => {
    if (dirty && !(await save(true, true))) return;
    setPushOpen(true);
  }) : undefined;
  const confirmPush = (price: boolean) => run(async () => {
    const r = await pushQuoteToOps(quote.id, { price });
    if (r.error) { toast.error(r.error); return; }
    setPushOpen(false);
    toast.success(`Đã gửi điều hành Booking form v${r.version}${price ? " · đã cập nhật giá bán" : ""}`);
    if (r.notice) toast.warning(r.notice);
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
    <ManualTiersCard
      tiers={tiers}
      mainPax={pax}
      main={main}
      editable={editable}
      onChange={(key, patch) => edit<Tier[]>((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)), setTiers)}
      onAdd={(n) => edit<Tier[]>((ts) => [...ts, { key: newKey(), pax: n, price: 0, auto: false }], setTiers)}
      onRemove={(key) => edit<Tier[]>((ts) => ts.filter((t) => t.key !== key), setTiers)}
    />
  );
  // Tab Pricing (theo mockup): chip cài đặt trên bảng tick → khối Khách & cài đặt giá (cùng ô với "Chuyến đi & cài đặt giá")
  const depositPct = h.depositPercent ?? margins.depositPercent ?? 30;
  const settingsLabel = [
    h.startDate ? `${h.startDate.slice(8, 10)}/${h.startDate.slice(5, 7)}` : "chưa có ngày đến",
    `${days.length} ngày`,
    [partyShort(h), split.foc && `${split.foc} miễn phí`].filter(Boolean).join(", "),
    `lãi ${h.marginLand}%`,
    `tỷ giá ${h.usdRate.toLocaleString("vi-VN")}`,
    `cọc ${depositPct}%`,
  ].join(" · ");
  const pctInput = (v: number, set: (n: number) => void, warn?: boolean, label?: string) => (
    <span className="flex items-center gap-1"><NumInput aria-label={label} value={v} step={0.5} disabled={!editable} onChange={(x) => set(Math.min(MAX_MARKUP, x))} className={cn("h-9 w-16", warn && "border-amber-500")} />%</span>
  );
  /** Tour mẫu: ngày đến, khách chỉ để xem thử giá — không lưu vào tour nên không tính là có thay đổi */
  const setPreview = (patch: Partial<Pick<Header, "startDate" | "adults">>) =>
    setH((x) => ({ ...x, ...patch, ...(patch.adults ? { marginLand: minMarginFor(patch.adults, margins) } : {}) }));
  const settingsPanel = tourMode ? (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
      <SetFld label="Số ngày" className="w-16"><DaysInput value={days.length} disabled={!editable} onCommit={changeDayCount} /></SetFld>
      {days.length === 1 && (
        <label className="flex h-9 items-center gap-2 self-end text-sm">
          <input type="checkbox" className="size-4" checked={tm.half} disabled={!editable} onChange={(e) => setTour({ half: e.target.checked })} /> Nửa ngày
        </label>
      )}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 sm:border-l sm:pl-4">
        <span className="flex h-9 items-center gap-1 self-end text-sm font-medium">Xem thử giá<InfoTip>Không lưu vào tour: số lượng, giá vốn tính theo ngày đến và số khách này. Báo giá chép từ tour tính lại theo chuyến của khách.</InfoTip></span>
        <SetFld label="Ngày đến"><Input type="date" aria-label="Ngày đến" value={h.startDate ?? ""} onChange={(e) => setPreview({ startDate: e.target.value || undefined })} className="h-9 w-36" /></SetFld>
        <SetFld label="Số khách"><NumInput aria-label="Số khách" value={h.adults} min={1} onChange={(v) => setPreview({ adults: Math.max(1, v) })} className="h-9 w-16" /></SetFld>
      </div>
    </div>
  ) : (
    <div className="space-y-3">
      {tourMode && <p className="flex items-center text-sm font-medium">Xem thử giá<InfoTip>Không lưu vào tour: số lượng, loại xe và giá vốn tính theo ngày đến + số khách ở đây.</InfoTip></p>}
      {/* Hàng 1: chuyến đi + ghi chú nội bộ */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <SetFld label="Ngày đến" hint={h.startDate ? `${days.length} ngày · về ${dayLabel(dayDate(h.startDate, days.length))}` : manual ? `${days.length} ngày` : <span className="font-medium text-amber-700 dark:text-amber-300">chưa có, giá tạm theo hôm nay</span>}>
          <Input type="date" aria-label="Ngày đến" value={h.startDate ?? ""} disabled={!editable} onChange={(e) => setHeader({ startDate: e.target.value || undefined })} className={cn("h-9 w-36", !h.startDate && editable && "border-amber-500")} />
        </SetFld>
        <SetFld label="Số ngày" className="w-14">
          <DaysInput value={days.length} disabled={!editable} onCommit={changeDayCount} />
        </SetFld>
        <SetFld label="Người lớn" info={ageInfo(h).adults}><NumInput aria-label="Người lớn" value={h.adults} min={1} disabled={!editable} onChange={(v) => setGuests({ adults: Math.max(1, Math.round(v)) })} className="h-9 w-16" /></SetFld>
        <SetFld label="Trẻ em" info={ageInfo(h).children}><NumInput aria-label="Trẻ em" value={h.children} disabled={!editable} onChange={(v) => setGuests({ children: Math.round(v) })} className="h-9 w-16" /></SetFld>
        {!manual && h.children > 0 && (
          <SetFld label="Giá trẻ em" className="w-36" hint={kids && totals.per.total > 0 ? `${priceText(totals.child.total)} / trẻ em` : "như người lớn"} info={`% giá land tour người lớn, vé máy bay ${(h.childAirPct ?? 100) < 100 ? `${h.childAirPct}% giá vé người lớn` : "như người lớn"}. Tổng đoàn giữ nguyên, phần giảm chia sang giá người lớn. Dưới 100% là ngủ chung với bố mẹ nên không thêm phòng. Đoàn có trẻ kê thêm giường thì ghi mức cao hơn; trẻ trả đủ như người lớn (đoàn 2 người lớn + 2 trẻ: trẻ thứ hai) thì ghi vào ô Người lớn.`}>
            <span className="flex items-center gap-1"><NumInput aria-label="% giá trẻ em" value={h.childPct ?? 100} step={5} disabled={!editable} onChange={(v) => setGuests({ childPct: Math.min(100, v) })} className="h-9 w-16" />%</span>
          </SetFld>
        )}
        <SetFld label="Em bé" info={ageInfo(h).infants}><NumInput aria-label="Em bé" value={h.infants ?? 0} disabled={!editable} onChange={(v) => setGuests({ infants: Math.round(v) })} className="h-9 w-16" /></SetFld>
        {!manual && pax > 1 && (
          <SetFld label="Khách miễn phí" className="w-32" hint={split.foc ? `${split.payers} khách trả tiền` : undefined} info="Trưởng đoàn, FOC: đã nằm trong số người lớn, vẫn tính vốn nhưng không trả tiền. Giá / khách chia cho người trả tiền.">
            <NumInput aria-label="Khách miễn phí" value={h.foc ?? 0} disabled={!editable} onChange={(v) => setHeader({ foc: Math.min(h.adults - 1, Math.round(v)) })} className="h-9 w-16" />
          </SetFld>
        )}
        <SetFld label="Ghi chú nội bộ" className="min-w-56 flex-1">
          <Input aria-label="Ghi chú nội bộ" value={h.note ?? ""} disabled={!editable} onChange={(e) => setHeader({ note: e.target.value })} className="h-9" />
        </SetFld>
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
            <SetFld label="Báo khách bằng">
              <select aria-label="Tiền tệ báo khách" value={catalogCurrency(h)} disabled={!editable} onChange={(e) => setHeader({ currency: e.target.value as QuoteCurrency })} className="h-9 rounded-md border bg-card px-2 text-sm disabled:opacity-60">
                <option value="USD">USD</option>
                <option value="VND">VND</option>
              </select>
            </SetFld>
            <SetFld label="Lãi land (trên vốn)" hint={`= ${onPrice(h.marginLand)} giá bán · ${h.marginLand === minMargin ? `mức chuẩn đoàn ${pax} khách` : `sửa tay, mức chuẩn ${minMargin}%`}`}>{pctInput(h.marginLand, (v) => setHeader({ marginLand: v }), h.marginLand < minMargin, "% lãi land")}</SetFld>
            <SetFld label="Lãi vé MB">{pctInput(h.marginFlight, (v) => setHeader({ marginFlight: v }), false, "% lãi vé máy bay")}</SetFld>
            <SetFld label="Lãi tour NN">{pctInput(h.marginOverseas, (v) => setHeader({ marginOverseas: v }), false, "% lãi tour nước ngoài")}</SetFld>
          </>
        )}
        <SetFld label="Tỷ giá USD"><MoneyInput lazy aria-label="Tỷ giá USD" value={h.usdRate} disabled={!editable} onChange={(v) => v > 0 && setHeader({ usdRate: v })} className="h-9 w-28" /></SetFld>
        <SetFld label="Cọc">
          <span className="flex items-center gap-1">
            <Input aria-label="% cọc" type="number" {...selectAllProps} inputMode="decimal" min={0} max={100} value={h.depositPercent ?? ""} placeholder={`${margins.depositPercent ?? 30}`} disabled={!editable}
              onChange={(e) => setHeader({ depositPercent: e.target.value === "" ? undefined : Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} className="h-9 w-16 tabular-nums" />%
          </span>
        </SetFld>
        {/* Đi 1 khách: giá đã tính đủ phòng, không có phụ thu */}
        {pax > 1 && (
          <>
            <SetFld label={`Phụ thu phòng đơn (${ssCur})`} className="w-52" hint={manual || (!ssSuggest && !h.singleSupplement) ? undefined : ssSuggest === (h.singleSupplement ?? 0) ? "tự tính theo khách sạn" : <>{h.singleSupplement ? "sửa tay" : "chưa có"}{ssSuggest > 0 && <> · tự tính {ssText(ssSuggest)} {editable && <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => setHeader({ singleSupplement: ssSuggest })}>Dùng</button>}</>}</>}>
              <MoneyInput aria-label="Phụ thu phòng đơn" value={ssRate > 0 ? Math.round((h.singleSupplement ?? 0) / ssRate) : 0} disabled={!editable || ssRate <= 0} onChange={(v) => setHeader({ singleSupplement: v ? Math.round(v * ssRate) : undefined })} className="h-9 w-32" />
            </SetFld>
            <SetFld label="Khách ở phòng đơn" className="w-44" hint={singles > 0 && h.singleSupplement ? `+ ${fmtMoney(singleUnit(h) * singles, ssCur)} → tổng ${manual ? fmtMoney(mTotals.total, mTotals.currency) : fmtMoney(totals.clientTotal, ssCur)}` : undefined}>
              <NumInput aria-label="Khách ở phòng đơn" value={h.singleGuests ?? 0} disabled={!editable} onChange={(v) => { const n = Math.min(pax, Math.round(v)); setHeader({ singleGuests: n, ...(n > 0 && !h.singleSupplement && ssSuggest > 0 ? { singleSupplement: ssSuggest } : {}) }); }} className="h-9 w-16" />
            </SetFld>
          </>
        )}
      </div>
    </div>
  );
  // Bản đã khoá (đã gửi / chỉ xem): hiện như thường, chỉ đọc — thêm thanh trạng thái gửi khách ở đầu
  const lockedView = !editable && !tourMode;
  /** Bản nháp của booking: chọn kiểu của tab đang mở (hàng riêng trên nội dung tab) */
  const modeRow = !tourMode && (part === "itinerary" ? sourceOptions : modeOptions).length > 1 && (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{part === "itinerary" ? "Chương trình" : "Cách tính"}</span>
      {part === "itinerary"
        ? <Seg hideLabel label="Chương trình" value={h.itinerarySource ?? "BUILDER"} disabled={!editable} options={sourceOptions.map((m) => [m, m === "LINK" ? "Link ngoài" : "Soạn trong app"] as const)} onChange={(m) => setHeader({ itinerarySource: m as ItinerarySource })} />
        : <Seg hideLabel label="Cách tính" value={h.pricingMode} disabled={!editable} options={modeOptions.map((m) => [m, m === "MANUAL" ? "Giá tay" : "Danh mục"] as const)} onChange={(m) => setMode(m as PricingMode)} />}
    </div>
  );
  /** Itinerary là link ngoài (Drive…): không soạn nội dung ngày / chương trình trong app */
  const linkIt = !tourMode && h.itinerarySource === "LINK";
  const lockedNote = quote.status === "SENT" ? "Đã gửi khách — bản này được khoá để giữ đúng giá đã báo." : quote.status === "DECLINED" ? "Bản này đã đánh dấu không dùng." : quote.status === "ACCEPTED" ? "Khách đã chốt bản này." : "";

  /** Đoạn có sẵn cho nội dung ngày: gợi ý từ dịch vụ trong ngày + nội dung các tour ½ / 1 ngày */
  const snippetsFor = (dayNo: number): Snippet[] => {
    const sug = suggestDescription(dayNo, lines, (id) => products.find((p) => p.id === id)?.descriptionEn);
    return [
      ...(sug ? [{ label: "Gợi ý từ dịch vụ trong ngày", text: sug, group: "Từ danh mục" }] : []),
      ...tourList.flatMap((t) => t.days.filter((x) => x.descriptionEn?.trim()).map((x) => ({ label: [t.tour.name, x.title].filter(Boolean).join(" · "), text: x.descriptionEn!, group: "Tour ½ / 1 ngày" }))),
    ];
  };
  const dayContent = (d: QuoteDay, rows?: number) => (
    <DayContent key={d.dayNo} label={`Mô tả ngày ${d.dayNo}`} value={d.descriptionEn ?? ""} onChange={(v) => setDay(d.dayNo, { descriptionEn: v })}
      images={d.imageUrl ?? ""} onImages={(fn) => edit<QuoteDay[]>((ds) => ds.map((x) => (x.dayNo === d.dayNo ? { ...x, imageUrl: formatDayImages(fn(parseDayImages(x.imageUrl))) } : x)), setDays)} disabled={!editable} snippets={snippetsFor(d.dayNo)} rows={rows} />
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
  const programCard = (
    <ProgramCard
      auto={autoInc}
      included={incItems}
      excShown={excShown}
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
  /** Tour không có đoạn loại này: báo giá chép từ tour lấy đoạn mặc định của thư viện */
  const fromLibrary = (k: BlockKind) => !!tourMode && library.some((x) => x.kind === k && x.isDefault && x.active);
  const hasKind = (k: BlockKind) => blocks.some((b) => b.kind === k) || fromLibrary(k);
  const blockPreview = (k: BlockKind) => {
    const bs = blocks.filter((b) => b.kind === k);
    return bs.length ? bs.map((b) => b.title).filter(Boolean).join(" · ") || `${bs.length} đoạn` : fromLibrary(k) ? "mặc định của thư viện" : "chưa có";
  };
  const studioSide = (
    <section aria-label="Phần chung" className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
        <h3 className="flex items-center gap-1 font-semibold">Phần chung<InfoTip>{tourMode ? "Chép sang báo giá khi request chọn tour này." : "Khách đọc ở đầu / cuối chương trình."}</InfoTip></h3>
      </div>
      <ul className="divide-y text-sm">
        {[
          { label: tourMode ? "Lời giới thiệu tour" : "Tên tour · lời mở đầu", detail: [h.title || "chưa có tên tour", h.introEn ? null : "chưa có mở đầu"].filter(Boolean).join(" · "), ok: !!h.title && !!h.introEn },
          { label: BLOCK_KIND_LABEL.INCLUDED, detail: incItems.map((x) => x.title || x.bodyEn).join(" · ") || "chưa có", ok: incItems.length > 0 && !incItems.some((x) => x.outdated) },
          { label: BLOCK_KIND_LABEL.EXCLUDED, detail: blockPreview("EXCLUDED"), ok: hasKind("EXCLUDED") },
          { label: `${BLOCK_KIND_LABEL.BEFORE_YOU_GO} · ${BLOCK_KIND_LABEL.POLICY}`, detail: [blockPreview("BEFORE_YOU_GO"), blockPreview("POLICY")].join(" · "), ok: hasKind("POLICY") },
          ...(tourMode ? [{ label: "Gợi ý thời điểm · nhãn tìm kiếm", detail: [tm.seasonNote, tm.tags].filter(Boolean).join(" · ") || "chưa có", ok: !!(tm.seasonNote || tm.tags) }] : []),
        ].map((x) => (
          <li key={x.label} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap">
            <span className="min-w-0 font-medium sm:shrink-0">{x.label}</span>
            <span className={cn("min-w-0 flex-1 truncate text-right text-xs", x.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")} title={x.detail}>{x.ok && x.label.startsWith("Tên tour") ? "✓" : x.detail}</span>
            <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={() => setStudioDay("common")}>{editable ? "Sửa" : "Xem"}</Button>
          </li>
        ))}
        <li className={cn("flex flex-wrap items-center gap-3 rounded-b-xl px-4 py-2.5", !manual && covGaps.length ? "bg-amber-50/70 dark:bg-amber-500/5" : "")}>
          <span className="shrink-0 font-medium">Giá gửi khách</span>
          <span className="min-w-0 flex-1 text-right text-xs">
            {soldUsd > 0 && !manual ? (
              <span className={cn(avgUsd > soldUsd ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
                đã chốt USD {soldUsd.toLocaleString("en-US")} · dịch vụ hiện tại USD {avgUsd.toLocaleString("en-US")}
                {avgUsd !== soldUsd && ` (${avgUsd > soldUsd ? "+" : ""}${(avgUsd - soldUsd).toLocaleString("en-US")})`}
              </span>
            ) : !manual && covGaps.length > 0
              ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">giá còn tạm — {covGaps.length} chỗ thiếu ở Tính giá</span>
              : tourMode ? <b className="text-sm tabular-nums">{grid.length ? `từ USD ${Math.min(...grid.map((g) => g.pricePerPaxUsd)).toLocaleString("en-US")} / khách` : "chưa có giá"}</b>
              : <b className="text-sm tabular-nums">{manual ? (mTotals.perPax > 0 ? `${fmtMoney(mTotals.perPax, mTotals.currency)} / khách` : "chưa nhập giá") : totals.per.total > 0 ? `${priceText(totals.per.total)} / ${unit}${kids ? ` · ${priceText(totals.child.total)} / trẻ em` : ""}` : "chưa có giá"}</b>}
            {h.showPrice === false && <span className="ml-2 text-muted-foreground">không hiện trên chương trình</span>}
          </span>
          {soldUsd > 0 && avgUsd > soldUsd && editable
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
              editable={editable}
            /></div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 sm:p-5">
        <SetFld label="Gợi ý thời điểm"><Input aria-label="Gợi ý thời điểm" value={tm.seasonNote} disabled={!editable} onChange={(e) => setTour({ seasonNote: e.target.value })} placeholder="vd. Tháng 10–4 · tránh Tết" /></SetFld>
        <SetFld label="Nhãn tìm kiếm"><Input aria-label="Nhãn tìm kiếm" value={tm.tags} disabled={!editable} onChange={(e) => setTour({ tags: e.target.value })} placeholder="vd. Bắc → Nam, văn hoá, biển" /></SetFld>
        <SetFld label="Kênh bán">
          <div role="group" aria-label="Kênh bán" className="flex h-9 flex-wrap items-center gap-x-4">
            {CHANNELS.map((c) => (
              <label key={c} className="flex items-center gap-1.5 text-sm">
                {/* Ít nhất 1 kênh: kênh cuối cùng không bỏ được */}
                <input type="checkbox" checked={tm.channels.includes(c)} disabled={!editable || (tm.channels.length === 1 && tm.channels[0] === c)}
                  onChange={(e) => setTour({ channels: CHANNELS.filter((x) => (x === c ? e.target.checked : tm.channels.includes(x))) })} />
                {c}
              </label>
            ))}
            <InfoTip>Request / báo giá thuộc kênh nào thì tour của kênh đó đứng trước khi chọn. Giá tham khảo tính theo lãi chuẩn của kênh; tour bán cả B2C thì theo B2C.</InfoTip>
          </div>
        </SetFld>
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
  const aiButton = aiQuote && editable && !tourMode && !linkIt && !manual && (part === "pricing" ? (
    <span className="inline-flex items-center">
      <Button size="sm" variant="outline" onClick={runAiServices} disabled={aiPending}><Sparkles /> {aiPending ? "AI đang chọn…" : "AI tính giá"}</Button>
      <InfoTip>AI đọc chương trình đang có và chọn dịch vụ trong danh mục cho từng ngày; chương trình không đổi. Duyệt trong hộp gợi ý rồi bấm Thêm; số lượng, giá tính như khi tick ở bảng. Thông báo có Hoàn tác.</InfoTip>
    </span>
  ) : (
    <span className="inline-flex items-center">
      <Button size="sm" variant="outline" onClick={runAi} disabled={aiPending || !dayTours}><Sparkles /> {aiPending ? "AI đang ghép…" : "AI lên chương trình"}</Button>
      <InfoTip>AI đọc yêu cầu của khách, chương trình đang soạn và danh sách tour mẫu, rồi ghép chương trình từ các ngày có sẵn: giữ ngày đang có hoặc lấy ngày của tour mẫu (kèm dịch vụ của ngày đó). AI không viết chữ nào vào chương trình; ngày không có trong tour mẫu để trống. Dịch vụ và giá đổi theo ngày; thông báo ghi số dịch vụ thêm / bỏ, giá / khách trước → sau, có Hoàn tác.</InfoTip>
    </span>
  ));
  const tabTools = (aiButton || (part === "pricing" ? !manual : !linkIt)) && (
    <>
      {aiButton}
      {(part === "pricing" ? !manual : !linkIt) && <Button size="sm" variant="outline" className="max-sm:hidden" onClick={() => (part === "pricing" ? setTickFull(true) : setStudioFull(true))} title="Phím F"><Maximize2 /> Phóng to <kbd className="ml-1 rounded border border-border px-1 text-[10px]">F</kbd></Button>}
    </>
  );
  return (
    <div className="space-y-4">
      {/* Thanh công cụ */}
      {tourMode ? (
        <div className="z-10 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background/95 px-4 py-3 backdrop-blur md:sticky md:top-[6.5rem] md:-mx-6 md:px-6">
          <div className="min-w-0 flex-1 max-sm:basis-full">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className={cn("min-w-0 truncate text-xl font-semibold tracking-tight", !h.title && "text-muted-foreground italic")}>{h.title || "Chưa có tên tour"}</h1>
              <Pill tone={tm.active ? "green" : "gray"}>{tm.active ? "Đang dùng" : (tourMode.usage?.requests ?? 0) + (tourMode.usage?.bookings ?? 0) > 0 ? "Ngưng dùng" : "Chưa dùng"}</Pill>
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
                </span></>;
              })()}
              {!editable && <span className="inline-flex items-center gap-1 text-xs"><Lock className="size-3" /> Chỉ xem</span>}
              {saveState}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <>
                <Button variant="outline" size="sm" onClick={refreshPrices} disabled={pending} title="Lấy lại giá vốn theo ngày và số khách xem thử">
                  <RefreshCw /> <span className="max-sm:sr-only">Cập nhật giá</span>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label="Thao tác khác" disabled={pending}><MoreHorizontal /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto whitespace-nowrap">
                    <DropdownMenuItem onSelect={() => run(async () => { if (dirty && !(await save(true))) return; const r = await duplicateTour(tourMode.tour.id); if (r?.error) toast.error(r.error); })}><Copy /> Chép tour</DropdownMenuItem>
                    {tm.active && <DropdownMenuItem onSelect={() => setTour({ active: false })}><Ban /> Ngưng dùng</DropdownMenuItem>}
                    <DropdownMenuItem variant="destructive" onSelect={() => run(async () => { if (!(await confirmDialog(`Xoá hẳn tour “${h.title || tourMode.tour.name}”?`, "Xoá tour"))) return; setDirty(false); dirtyRef.current = false; const r = await deleteTour(tourMode.tour.id); if (r?.error) toast.error(r.error); })}><Trash2 /> Xoá tour</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {!tm.active && (
                  <Button size="sm" disabled={pending} onClick={() => {
                    const missing = tourMissing({ name: h.title ?? "", days, lines });
                    if (missing.length) return void toast.error(`Còn thiếu: ${missing.join(", ")}`);
                    setTour({ active: true });
                  }}><Check /> Đưa vào dùng</Button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
      <div className="top-[6.5rem] z-20 -mx-4 flex flex-wrap items-end gap-x-3 gap-y-1 border-b bg-background/95 px-4 pt-2 backdrop-blur sm:sticky md:-mx-6 md:px-6">
        <div className="flex items-center gap-2 pb-2">
          {revisionPicker ? <>{revisionPicker}</> : <><span className="font-mono text-sm font-semibold">RV{quote.revision}</span>
          <ToneBadge t={quote.status === "DRAFT" ? "amber" : quote.status === "SENT" ? "blue" : quote.status === "ACCEPTED" ? "green" : "gray"}>{(quote.bookingId ? BOOKING_QUOTE_STATUS_LABEL : QUOTE_STATUS_LABEL)[quote.status]}</ToneBadge></>}
          {!editable && <span title={lockedNote || "Chỉ xem"} aria-label={lockedNote || "Chỉ xem"} className="text-muted-foreground"><Lock className="size-3.5" /></span>}
        </div>
        {tabsList}
        <div className="ml-auto flex flex-wrap items-center gap-2 pb-2">
          {saveState}
          {acceptSlot && <span className="contents">{acceptSlot}</span>}
          {canRevise && quote.status !== "DRAFT" && <ShareButton quoteId={quote.id} token={shareToken} onChange={setShareToken} viewCount={quote.viewCount ?? 0} lastViewedAt={quote.lastViewedAt} draft={false} />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label="Thao tác khác" disabled={pending}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto whitespace-nowrap">
              <DropdownMenuItem asChild><a href={`/program-preview/${quote.id}`} target="_blank" rel="noreferrer"><Eye /> Preview</a></DropdownMenuItem>
              <DropdownMenuItem asChild><a href={`/program-preview/${quote.id}?print=1`} target="_blank" rel="noreferrer"><Download /> Tải PDF</a></DropdownMenuItem>
              <DropdownMenuItem asChild><a href={`/api/quotes/${quote.id}/docx`} download><FileText /> Tải Word (.docx)</a></DropdownMenuItem>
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
                        const name = await promptDialog("Tên tour mẫu", "Lưu", h.title ?? "");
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
                  <DropdownMenuItem variant="destructive" onSelect={() => run(async () => { if (!(await confirmDialog(`Xoá bản nháp RV${quote.revision}?`, "Xoá bản nháp"))) return; const r = await deleteQuote(quote.id); if (r?.error) toast.error(r.error); })}>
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
      {stashed && <StashBar at={stashed.at} onRestore={restoreStash} onDrop={dropStash} />}
      {editable && tripOff && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 basis-60">{tripName} ghi <b>{tripNowText}</b>, bản này tính cho {tripLabel({ startDate: h.startDate, pax })}</span>
          <Button size="sm" variant="outline" className="bg-card" onClick={applyTrip}>Áp dụng</Button>
        </div>
      )}
      {svc && <AiServicesDialog open onOpenChange={(v) => { if (!v) setSvc(null); }} picks={svc.picks} missing={svc.missing} onAdd={addSuggested} />}
      {!tourMode && hasDayTours && (
        <ReplaceTourDialog open={replaceOpen} onOpenChange={setReplaceOpen} tours={tourList} current={{ days: days.length, lines: lines.length, link: h.itinerarySource === "LINK", request: !!quote.requestId && !quote.bookingId, keep: [ownTitle && `tên tour “${h.title}”`, ownIntro && "lời mở đầu"].filter((x): x is string => !!x), kinds: BLOCK_KINDS.filter((k) => blocks.some((b) => b.kind === k)) }} onReplace={replaceWithTour} />
      )}
      {bookingCtx && pushOps && (
        <PushOpsDialog
          open={pushOpen}
          onOpenChange={setPushOpen}
          revision={quote.revision}
          isMain={bookingCtx.isMain}
          price={sold!}
          pending={pending}
          onConfirm={confirmPush}
        />
      )}
      {!tourMode && editable && (
        <SendQuoteDialog open={sendOpen} onOpenChange={setSendOpen} revision={quote.revision} errors={sendErrs} warnings={sendWarns} onConfirm={confirmSend} previewHref={`/program-preview/${quote.id}`}
          summary={[
            manual ? `${fmtMoney(mTotals.perPax, mTotals.currency)} / khách` : `${priceText(totals.per.total)} / ${unit}`,
            kids && `${priceText(totals.child.total)} / trẻ em`,
            `tổng ${manual ? fmtMoney(mTotals.total, mTotals.currency) : priceText(totals.clientTotal)}`,
            h.children || h.infants ? partyText(h) : `${pax} khách`, split.foc && `${split.foc} khách miễn phí`, `${days.length} ngày`, h.startDate && `đến ${fmtDate(h.startDate)}`,
          ].filter(Boolean).join(" · ")} />
      )}
      {!tourMode && canRevise && quote.status !== "DRAFT" && (
        <QuoteMessageDialog open={msgOpen} onOpenChange={setMsgOpen} quoteId={quote.id} revision={quote.revision} token={shareToken} onToken={setShareToken} messaging={messaging} vars={quoteVars} />
      )}

      {quote.customerConfirmedAt && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100">
          <b>{quote.customerConfirmName}</b> đã xác nhận chương trình này lúc {fmtDateTime(quote.customerConfirmedAt)}
          {quote.customerConfirmNote && <> — “{quote.customerConfirmNote}”</>}
        </div>
      )}

      {tourMode && (
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-b">
          {tabsList}
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {tabTools}
          </div>
        </div>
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
        <section aria-label={tourMode ? "Xem thử giá" : "Chuyến đi & cài đặt giá"} className="rounded-xl border bg-card px-4 py-3">{settingsPanel}</section>
        {modeRow}
        {manual && part === "pricing" && (
          <PriceLinesCard
            lines={priceLines}
            currency={h.currency}
            pax={pax}
            editable={editable}
            onChange={setPriceLine}
            onAdd={() => edit<PLine[]>((ls) => [...ls, { ...newPriceLine(h, ls.length ? "FLIGHT" : "LAND_VN"), key: newKey() }], setPriceLines)}
            onRemove={(k) => edit<PLine[]>((ls) => ls.filter((l) => l.key !== k), setPriceLines)}
            hiddenCatalogLines={lines.length}
          />
        )}
        {manual && part === "pricing" && tiersCard}
        {manual && part === "pricing" && <ManualFooter t={mTotals} usdRate={h.usdRate} price={sold} />}

        {!manual && part === "pricing" && (
          <TickGrid
            days={days}
            startDate={h.startDate}
            tripCities={usedCityIds.map((id) => cityById.get(id)).filter((c): c is City => !!c)}
            cityName={(id) => cityById.get(id)?.nameVi ?? cityById.get(id)?.nameEn}
            lines={lines}
            groups={groups}
            productsById={productsById}
            autoOf={autoOf}
            onOpenDay={openStay}
            ctx={ctx}
            editable={editable}
            priceOf={priceOf}
            catalogOf={catalogOf}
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
            saveState={saveState}
            full={tickFull}
            onFull={setTickFull}
            settings={tickFull ? settingsPanel : undefined}
            settingsLabel={tourMode ? `Xem thử với ${h.startDate ? fmtDate(h.startDate) : "—"} · ${pax} khách` : settingsLabel}
            dayPicker={(dn, onPick) => (
              <ProductPicker oldPct={margins.oldPricePct} products={products} pricesBy={pricesBy} date={dayDate(h.startDate, dn)} pax={pax} defaultRegion={regionOf(dn)} {...dayPickCities(days.find((x) => x.dayNo === dn))} cityRegion={cityRegion} onPick={onPick} />
            )}
            tiers={tourMode ? <PriceGridCard rows={grid} startDate={h.startDate} /> : tiersCompare}
            title={tourMode ? `Tour mẫu · ${h.title || "chưa có tên"}` : [customerName, `RV${quote.revision}`].filter(Boolean).join(" · ")}
            skips={tourMode ? undefined : skips}
            onSkips={tourMode ? undefined : (x) => edit<CoverageSkip[]>(() => x, setSkips)}
            tourMode={!!tourMode}
            carTrips={carTrips}
            opsTag={opsTag}
            booking={bookingCtx && opsChanges ? {
              title: [customerName, bookingCtx.bookingNo, bookingCtx.isMain ? `Bản chính RV${quote.revision}` : `RV${quote.revision}${bookingCtx.mainRevision ? ` · bản chính RV${bookingCtx.mainRevision}` : ""}`].filter(Boolean).join(" · "),
              sentLabel: bookingCtx.opsSent && opsChanges.sentAt ? `Đã gửi điều hành bản ${fmtDate(vnDay(opsChanges.sentAt)).slice(0, 5)}` : undefined,
              counts: bookingCtx.opsSent ? opsChanges.counts : undefined,
              removed: opsChanges.removed,
              kindOf: (i) => opsChanges.lineKinds[i],
              soldUsd,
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
              cost: totals.totalCost, single: totals.singleCost > 0 ? { guests: singles, cost: totals.singleCost } : undefined, pax,
              price: {
                perPax: priceText(totals.per.total), child: kids ? priceText(totals.child.total) : undefined, total: priceText(totals.clientTotal),
                ...(totals.per.currency === "USD" ? { perPaxVnd: `${money(totals.pricePerPax)}đ`, totalVnd: `${money(totals.totalPrice)}đ` } : {}),
              },
              parts: totals.per.flight || totals.per.overseas
                ? ([["Land", totals.per.land], ["Tour NN", totals.per.overseas], ["Vé MB", totals.per.flight]] as const).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v.toLocaleString("en-US")}`).join(" · ") : undefined,
              profit: totals.profit, markupPct: markupPct(totals), marginLand: h.marginLand, minMargin,
              tiers: tourMode ? [] : tiers.filter((t) => t.pax >= 1 && t.pax !== pax).map((t) => ({ pax: t.pax, usd: t.auto ? tierPrice(tierCalc.get(t.pax)) : t.price, manual: !t.auto })).sort((a, b) => a.pax - b.pax),
              warnings,
              fromPrices: tourMode ? grid.map((g) => ({ pax: g.pax, usd: g.pricePerPaxUsd })) : undefined,
            }}
            onSend={!tourMode && editable ? () => { setTickFull(false); setSendOpen(true); } : undefined}
            sendLabel="Gửi báo giá"
            footerExtra={tourUseButton}
          />
        )}

        {/* Itinerary là link ngoài: 1 khối link + tên tour (ngày / số ngày ở khối cài đặt trên) */}
        {part === "itinerary" && linkIt && (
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
        {part === "itinerary" && !linkIt && (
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
            onPricing={() => { setStudioFull(false); setPart("pricing"); if (!manual) setTickFull(true); }}
            onEditPricing={() => { setStudioFull(false); setPart("pricing"); }}
            onSend={!tourMode && editable ? () => { setStudioFull(false); setSendOpen(true); } : undefined}
            sendLabel="Gửi báo giá"
            headerExtra={tourUseButton}
            extraSide={tourUsageCard}
            commonSummary={studioSide}
            onAddDay={editable ? (after) => { addDayAfter(after); setStudioDay(after + 1); } : undefined}
            onMoveDay={editable ? (from, to) => { if (moveDay(from, to)) setStudioDay(to); } : undefined}
            cityName={(id) => cityById.get(id)?.nameVi ?? cityById.get(id)?.nameEn}
            tourMode={!!tourMode}
            saveState={saveState}
            full={studioFull}
            onFull={setStudioFull}
            dayActions={editable ? (d) => {
              return (
                <>
                  {hasDayTours && <TourDaysDialog dayNo={d.dayNo} tours={tourList} onInsert={(t, pick, mode) => insertFromTour(d.dayNo, t, pick, mode)} />}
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
      </div>
    </div>
  );
}

// ---------------- Bản đã gửi / chỉ xem: thanh trạng thái ----------------

function LockedBar({ quote, canRevise, pending, onNewRv }: { quote: Quote; canRevise: boolean; pending: boolean; onNewRv: () => void }) {
  const views = quote.viewCount ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-muted/40 px-4 py-2 text-sm">
      {quote.sentAt && <span className="text-muted-foreground">Gửi khách {fmtDateTime(quote.sentAt)}</span>}
      {quote.status !== "DRAFT" && (views > 0 ? (
        <span className="text-emerald-700 dark:text-emerald-300">Khách mở {views} lần{quote.lastViewedAt && <> · lần cuối {fmtDateTime(quote.lastViewedAt)}</>}</span>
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
function ManualFooter({ t, usdRate, price }: { t: ReturnType<typeof manualTotals>; usdRate: number; price?: SoldPrice }) {
  const cur = t.currency;
  const cell = (label: string, value: React.ReactNode, extra?: React.ReactNode, cls?: string) => (
    <span className={cls}><span className="block text-[10px] uppercase opacity-70">{label}</span><b className="tabular-nums">{value}</b>{extra}</span>
  );
  const diff = price?.sold ? Math.round(price.now) - Math.round(price.sold) : 0;
  return (
    <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-primary px-4 py-2 text-primary-foreground">
      {!!price?.sold && cell("Giá đã chốt", fmtMoney(price.sold, price.currency), undefined, "max-sm:hidden")}
      {!!price?.sold && cell("Giá hiện tại", fmtMoney(price.now, price.currency), diff !== 0 && <span className={cn("ml-1 text-xs font-semibold", diff > 0 ? "text-amber-300" : "text-emerald-300")}>{diff > 0 ? "+" : "−"}{fmtMoney(Math.abs(diff), price.currency)}</span>)}
      {cell(`Tổng đoàn · ${t.pax} khách`, fmtMoney(t.total, cur))}
      {cell("/ khách", fmtMoney(t.perPax, cur), undefined, "max-sm:hidden")}
      {cur !== "VND" && usdRate > 0 && cell(`Quy đổi · tỷ giá ${usdRate.toLocaleString("vi-VN")}`, `${money(t.totalPrice)}đ`, undefined, "max-sm:hidden")}
      <span className="flex-1" />
      {t.total <= 0 ? <span className="rounded-full bg-amber-300 px-3 py-1 text-sm font-semibold text-amber-950">Chưa nhập giá</span>
        : <span className="rounded-full bg-white/15 px-3 py-1 text-sm">Giá tay</span>}
    </div>
  );
}


// ---------------- Giá theo cỡ nhóm ----------------

/** Giá tay: giá land / khách sales nhập cho từng cỡ nhóm (từ danh mục dùng `TiersCompare`) */
function ManualTiersCard({
  tiers, mainPax, main, editable, onChange, onAdd, onRemove,
}: {
  tiers: Tier[];
  mainPax: number;
  main: ReturnType<typeof mainSplit>;
  editable: boolean;
  onChange: (key: string, p: Partial<PaxTier>) => void;
  onAdd: (pax: number) => void;
  onRemove: (key: string) => void;
}) {
  const cur = main.currency;
  const used = new Set([mainPax, ...tiers.map((t) => t.pax)]);
  const suggest = COMMON_GROUP_SIZES.filter((n) => !used.has(n)).slice(0, 5);
  const dup = new Set(cleanTiers(tiers, mainPax).map((t) => t.pax));
  const rows = [...tiers].sort((a, b) => (a.pax || 0) - (b.pax || 0));
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Giá theo cỡ nhóm<InfoTip>Giá land tour / khách ({cur}) cho các cỡ nhóm khác. Vé máy bay không đổi theo cỡ nhóm.
          Chương trình gửi khách hiện mỗi cỡ nhóm 1 dòng; khi chốt booking với số khách khớp 1 cỡ nhóm, app gợi ý giá của cỡ đó.</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="w-44 py-1.5 pl-6 text-left font-normal">Cỡ nhóm</th>
                <th className="text-right font-normal">Land tour / khách ({cur})</th>
                <th className="w-40 pr-6" />
              </tr>
            </thead>
            <tbody>
              <tr className="border-b bg-primary/5">
                <td className="py-2 pl-6 font-medium whitespace-nowrap">{mainPax} khách <span className="text-xs font-normal text-muted-foreground">· đang báo</span></td>
                <td className="text-right font-medium tabular-nums">{fmtMoney(main.landPerPax, cur)}</td>
                <td className="pr-6 text-right text-xs text-muted-foreground">{main.flightPerPax > 0 ? `+ vé MB ${fmtMoney(main.flightPerPax, cur)}` : ""}</td>
              </tr>
              {rows.map((t) => {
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
                      {cur === "VND" ? (
                        <MoneyInput ariaLabel={`Giá land tour / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-36", !t.price && "border-amber-500")} />
                      ) : (
                        <NumInput ariaLabel={`Giá land tour / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-28 text-right", !t.price && "border-amber-500")} />
                      )}
                    </td>
                    <td className="pr-6 text-right">
                      {editable && <Button variant="ghost" size="icon" className="size-8" aria-label={`Xoá cỡ nhóm ${t.pax} khách`} onClick={() => onRemove(t.key)}><X className="size-3.5" /></Button>}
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
  tiers, mainPax, mainUsd, mainCostPerPax, mainMargin, hasOverseas, calc, usdRate, editable, onChange, onAdd, onRemove,
}: {
  tiers: Tier[];
  hasOverseas: boolean;
  mainPax: number;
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
        <InfoTip>Gửi kèm chương trình: cùng dịch vụ, số lượng / xe và giá vốn tính lại theo từng cỡ nhóm; % lãi land theo mức tối thiểu của cỡ nhóm. Sửa tay giá từng cỡ được.</InfoTip>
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
            {row("Vốn / khách", money(mainCostPerPax), (t, r) => (r ? money(r.totalCost / t.pax) : "–"))}
            {row("Lãi land", `${mainMargin.toLocaleString("vi-VN")}%`, (t, r) => {
              const m = !r ? null : t.auto ? r.marginLand : overrideMargin(r, t.price, usdRate);
              if (m === null || !r) return "–";
              return <span className={cn(m < 0 ? "font-semibold text-destructive" : m < r.marginLand - 0.5 && "font-medium text-amber-700 dark:text-amber-300")}>{m.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%</span>;
            })}
            {row(hasOverseas ? "Land + tour NN / khách" : "Land / khách", usd(mainUsd), (t, r) => (t.auto ? (r?.missing.length ? <span className="text-xs font-medium text-amber-700 dark:text-amber-300" title={`Chưa có giá: ${r.missing.join(", ")}`}>thiếu giá {r.missing.length} dịch vụ</span> : r ? usd(r.landPerPaxUsd) : "–") : (
              <NumInput ariaLabel={`Giá land / khách nhóm ${t.pax}`} value={t.price} disabled={!editable} onChange={(v) => onChange(t.key, { price: v })} className={cn("ml-auto h-8 w-24 text-right", !t.price && "border-amber-500")} />
            )), true)}
            {row("Cách tính", <span className="rounded bg-muted px-1.5 text-xs">tự</span>, (t, r) => (
              <button type="button" disabled={!editable} onClick={() => onChange(t.key, t.auto ? { auto: false, price: tierPrice(r) } : { auto: true })}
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
  const [pending, start] = useRun();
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
              if (!(await confirmDialog(`Tạo bản báo giá mới cho ${o.label} từ tour này?`, "Tạo báo giá"))) return;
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

const onPrice = (markup: number): string => `${marginFromMarkup(markup).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

/** Ô số ngày: chỉ áp dụng khi Enter / rời ô (gõ "12" không đi qua "1" làm mất ngày); huỷ thì trả về số cũ */
/** Ô của khối Khách & cài đặt giá (tab Pricing) */
function SetFld({ label, info, hint, children, className }: { label: string; info?: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid content-start gap-1", className)}>
      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{label}{info && <InfoTip className="-my-1 size-4">{info}</InfoTip>}</span>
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
      className="h-9"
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

/** Ô tiền: hiện có dấu chấm nghìn, nhận "1.250.000", "950k", "1,2tr". `lazy`: áp dụng khi Enter / rời ô (tỷ giá: gõ từng số không tính lại cả bảng) */
function MoneyInput({ value, onChange, disabled, className, ariaLabel, "aria-label": al, lazy }: { value: number; onChange: (v: number) => void; disabled?: boolean; className?: string; ariaLabel?: string; "aria-label"?: string; lazy?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  /** Chữ đang gõ dở / không đọc được → undefined: giữ số cũ */
  const read = (t: string) => { const n = readNum(t, "VND"); return n === null ? 0 : n; };
  const bad = text !== null && read(text) === undefined;
  return (
    <Input
      inputMode="decimal"
      aria-label={ariaLabel ?? al}
      aria-invalid={bad || undefined}
      disabled={disabled}
      value={text ?? (value ? showNum(value, "VND") : "")}
      {...selectAllProps}
      onChange={(e) => {
        setText(e.target.value);
        const n = lazy ? undefined : read(e.target.value);
        if (n !== undefined) onChange(n);
      }}
      onBlur={() => {
        const n = text === null ? undefined : read(text);
        if (bad) toast.error(NUM_ERROR.VND);
        else if (lazy && n !== undefined && n !== value) onChange(n);
        setText(null);
      }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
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


function ProductPicker({
  products, pricesBy, date, pax, defaultRegion, city, alsoCities = [], cityRegion, onPick, oldPct,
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
        <Button variant="link" size="sm" className="h-7 px-0"><Plus /> Dịch vụ</Button>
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
  h, setHeader, blocks, setBlocks, library, editable, isTour, customerName, auto, included, excShown,
}: {
  /** Dòng Bao gồm tự sinh từ dịch vụ ở Tính giá (trống = giá tay / chưa có dịch vụ) */
  auto: AutoIncluded[];
  /** Danh sách Bao gồm khách thấy */
  included: IncludedItem<Block>[];
  /** Key các đoạn Không bao gồm khách thấy (đoạn mâu thuẫn với Bao gồm bị bỏ) */
  excShown: Set<string>;
  isTour?: boolean;
  customerName?: string;
  h: Header;
  setHeader: (p: Partial<Header>) => void;
  blocks: Block[];
  setBlocks: (fn: (b: Block[]) => Block[]) => void;
  library: ContentBlock[];
  editable: boolean;
}) {
  const setBlock = (key: string, patch: Partial<Block>) => setBlocks((bs) => bs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  /** Sửa / ẩn 1 dòng tự sinh: lưu phần sửa theo nhóm dịch vụ; về đúng chữ tự sinh thì bỏ phần sửa */
  const setAuto = (key: string, patch: Partial<Pick<Block, "title" | "bodyEn" | "hidden">> | null) => setBlocks((bs) => {
    const a = auto.find((x) => x.key === key)!;
    const cur = bs.find((b) => b.kind === "INCLUDED" && b.autoKey === key);
    const rest = bs.filter((b) => b !== cur);
    if (!patch) return rest;
    const next: Block = { key: cur?.key ?? newKey(), kind: "INCLUDED", sort: bs.length, title: cur?.title ?? a.title, bodyEn: cur?.bodyEn ?? a.bodyEn, autoKey: key, hidden: false, ...patch, autoText: a.bodyEn };
    return !next.hidden && next.title === a.title && next.bodyEn === a.bodyEn ? rest : cur ? bs.map((b) => (b === cur ? next : b)) : [...bs, next];
  });
  const hidden = auto.filter((a) => blocks.some((b) => b.autoKey === a.key && b.hidden));
  const whole = auto.length > 0 && blocks.some(isWholeList);
  const row = "grid gap-1.5 rounded-md border p-2 sm:grid-cols-[12rem_1fr_auto]";
  const blockRowOf = (b: Block) => {
    const miss = blockMissing(b);
    const dropped = b.kind === "EXCLUDED" && !miss && !excShown.has(b.key);
    return (
      <div key={b.key} className={cn(row, miss && "border-amber-500", dropped && "opacity-60")}>
        <Input aria-label="Tiêu đề đoạn" value={b.title} disabled={!editable} onChange={(e) => setBlock(b.key, { title: e.target.value })} className={cn("h-8 font-medium", miss === "title" && "border-amber-500")} />
        <Textarea aria-label={`Nội dung ${b.title}`} value={b.bodyEn} disabled={!editable} onChange={(e) => setBlock(b.key, { bodyEn: e.target.value })} rows={2} className={cn("min-h-8 text-sm", miss === "body" && "border-amber-500")} />
        {editable && <Button variant="ghost" size="icon" className="size-8" aria-label={`Bỏ đoạn ${b.title}`} onClick={() => setBlocks((bs) => bs.filter((x) => x.key !== b.key))}><X /></Button>}
        {miss && <p className="text-xs text-amber-700 sm:col-span-3 dark:text-amber-300">{miss === "title" ? "Thiếu tiêu đề" : "Thiếu nội dung"} — đoạn này chưa được lưu</p>}
        {dropped && <p className="text-xs text-muted-foreground sm:col-span-3">Đã có trong Bao gồm nên khách không thấy mục này</p>}
      </div>
    );
  };
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Chương trình gửi khách<InfoTip>{isTour
            ? "Phần mở đầu và các đoạn Included / Not included / Before you go / Policies của tour — báo giá soạn từ tour sẽ chép sẵn, sales sửa riêng cho từng khách."
            : "Phần mở đầu và các đoạn Included / Not included / Before you go / Policies. Bao gồm tự suy từ dịch vụ ở Tính giá; các đoạn khác lấy từ thư viện rồi sửa riêng cho khách này được."}</InfoTip></CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Fld label="Lời mở đầu" className="sm:col-span-2">
            <Textarea value={h.introEn ?? ""} disabled={!editable} onChange={(e) => setHeader({ introEn: e.target.value })} rows={3} placeholder={`Dear ${customerName?.trim() || "…"}, thank you for choosing EmoAsia Travel. Here is your tailor-made itinerary…`} />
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
          const inc = k === "INCLUDED";
          const list = blocks.filter((b) => b.kind === k && !b.autoKey && !(inc && auto.length && isDerivedIncluded(b)));
          const unused = library.filter((x) => x.kind === k && x.active && !list.some((b) => b.title === x.title) && !(inc && auto.length && isDerivedIncluded(x)));
          const count = inc ? included.length + list.filter((b) => blockMissing(b)).length : list.length;
          const custom = inc ? included.filter((x) => x.edited).length : list.filter((b) => library.find((x) => x.kind === k && x.title === b.title)?.bodyEn.trim() !== b.bodyEn.trim()).length;
          const defaults = isTour && !inc && list.length === 0 ? library.filter((x) => x.kind === k && x.isDefault && x.active).length : 0;
          return (
            <details key={k} className="group">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" />
                <span className="font-semibold">{BLOCK_KIND_LABEL[k]}</span>
                <span className="text-xs text-muted-foreground">
                  {count ? `${count} ${inc ? "mục" : "đoạn"}` : defaults ? `dùng mặc định của thư viện (${defaults})` : inc && !auto.length ? "chưa có dịch vụ ở Tính giá" : "chưa có"}
                  {custom > 0 && <> · <span className="text-primary">{custom} sửa riêng</span></>}
                </span>
                {list.some((b) => blockMissing(b)) && <span className="rounded-full bg-amber-100 px-2 text-[11px] font-medium text-amber-900">thiếu nội dung</span>}
                {inc && included.some((x) => x.outdated) && <span className="rounded-full bg-amber-100 px-2 text-[11px] font-medium text-amber-900">dịch vụ đã đổi</span>}
              </summary>
              <div className="space-y-2 px-3 pb-3">
                {editable && (
                  <div className="flex flex-wrap justify-end gap-1.5">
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
                {inc && !whole && included.filter((x) => x.autoKey).map((x) => (
                  <div key={x.autoKey} className={cn(row, x.outdated && "border-amber-500")}>
                    <Input aria-label="Tiêu đề đoạn" value={x.title} disabled={!editable} onChange={(e) => setAuto(x.autoKey!, { title: e.target.value })} className="h-8 font-medium" />
                    <Textarea aria-label={`Nội dung ${x.title}`} value={x.bodyEn} disabled={!editable} onChange={(e) => setAuto(x.autoKey!, { bodyEn: e.target.value })} rows={1} className="min-h-8 text-sm" />
                    {editable && <Button variant="ghost" size="icon" className="size-8" aria-label={`Ẩn ${x.title}`} onClick={() => setAuto(x.autoKey!, { hidden: true })}><X /></Button>}
                    <p className={cn("flex flex-wrap items-center gap-x-2 text-xs sm:col-span-3", x.outdated ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
                      {x.outdated ? "Sửa tay, dịch vụ đã đổi sau đó" : x.edited ? "Sửa tay" : "Theo dịch vụ ở Tính giá"}
                      {x.edited && editable && <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => setAuto(x.autoKey!, null)}>Theo dịch vụ: {auto.find((a) => a.key === x.autoKey)?.bodyEn}</button>}
                    </p>
                  </div>
                ))}
                {inc && whole && (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    Danh sách viết tay, không tự đổi theo dịch vụ.
                    {editable && <Button variant="outline" size="sm" className="h-7" onClick={() => setBlocks((bs) => bs.filter((b) => !isWholeList(b)))}><Sparkles /> Theo dịch vụ</Button>}
                  </p>
                )}
                {list.map(blockRowOf)}
                {inc && !whole && hidden.length > 0 && (
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">Đã ẩn
                    {hidden.map((a) => editable
                      ? <Button key={a.key} variant="outline" size="sm" className="h-7" onClick={() => setAuto(a.key, null)}><Plus /> {a.title}</Button>
                      : <span key={a.key}>{a.title}</span>)}
                  </p>
                )}
              </div>
            </details>
          );
        })}
        </div>
      </CardContent>
    </Card>
  );
}

/** Bật / sao chép / tắt link chương trình cho khách */
function ShareButton({ quoteId, token, onChange, viewCount, lastViewedAt, draft }: { quoteId: string; token?: string; onChange: (t?: string) => void; viewCount: number; lastViewedAt?: string; draft?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useRun();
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
            <p className="text-xs text-muted-foreground">{viewCount > 0 ? <>Khách đã mở {viewCount} lần{lastViewedAt && <> · lần cuối {fmtDateTime(lastViewedAt)}</>}</> : "Khách chưa mở link."}</p>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => start(async () => {
                if (!(await confirmDialog("Tắt link? Khách mở link cũ sẽ không xem được nữa.", "Tắt link"))) return;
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
                if (draft && !(await confirmDialog("Tạo link cho bản nháp? Khách sẽ thấy mọi chỉnh sửa tiếp theo của bản này.", "Tạo link"))) return;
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


// ---------------- Tour mẫu ----------------

type TourMeta = { code: string; regions: Region[]; active: boolean; half: boolean; seasonNote: string; tags: string; channels: Channel[] };

function TourHeaderCard({
  h, setHeader, tm, setTour, lineRegions, editable,
}: {
  h: Header;
  setHeader: (p: Partial<Header>) => void;
  tm: TourMeta;
  setTour: (p: Partial<TourMeta>) => void;
  /** Các miền mà dịch vụ đang soạn đi qua (nút "Theo dịch vụ") */
  lineRegions: Region[];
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
  current: { days: number; lines: number; link?: boolean; request?: boolean; /** Tên tour, lời mở đầu tự viết → giữ */ keep: string[]; kinds: BlockKind[] };
  onReplace: (t: DayTourData) => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<DayTourData | null>(null);
  const close = (o: boolean) => { onOpenChange(o); if (!o) { setQ(""); setSel(null); } };
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const list = tours.filter((t) => terms.every((x) => fold(`${t.tour.name} ${t.tour.code ?? ""} ${t.tour.tags ?? ""} ${regionsLabel(t.tour.regions, false)}`).includes(x)));
  const n = sel ? tourDayCount(sel.tour.durationDays) : 0;
  const nBlocks = sel?.blocks?.length ?? 0;
  /** Loại đoạn của bản này bị thay: chỉ loại tour có */
  const swapped = current.kinds.filter((k) => sel?.blocks?.some((b) => b.kind === k));
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            {sel ? sel.tour.name : "Thay bằng tour mẫu"}
            <InfoTip>Thay toàn bộ ngày và dịch vụ của bản này bằng tour mẫu; đoạn nội dung (Bao gồm / Không bao gồm…) thay bằng của tour nếu tour có. Số lượng dịch vụ tính lại theo số khách, giá theo ngày đến của bản này. Bảng giá tay, số khách, ngày đến giữ nguyên.</InfoTip>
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
              Xoá {current.days} ngày · {current.lines} dịch vụ đang có{swapped.length > 0 && <>, thay phần {swapped.map((k) => BLOCK_KIND_LABEL[k]).join(", ")}</>}.
              {current.keep.length > 0 && ` Giữ ${current.keep.join(", ")} đang soạn.`}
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
function TourDaysDialog({ dayNo, tours, onInsert }: { dayNo: number; tours: DayTourData[]; onInsert: (t: DayTourData, pick: number[], mode: "merge" | "after") => void }) {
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
        <Button variant="outline" size="sm" title="Chèn từ tour mẫu"><MapPinned /> <span className="max-sm:sr-only">Chèn từ tour</span></Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center">
            {sel ? sel.tour.name : `Chèn từ tour mẫu vào ngày ${dayNo}`}
            <InfoTip>Chép tiêu đề, bữa, điểm đến, tuyến, mô tả và dịch vụ của các ngày đã chọn. Số lượng dịch vụ tính lại theo số khách, giá theo ngày đến của báo giá này. Không chép Bao gồm / Không bao gồm.</InfoTip>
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
interface SoldPrice { currency: QuoteCurrency; sold: number; now: number }

function PushOpsDialog({ open, onOpenChange, revision, isMain, price, pending, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  revision: number;
  isMain: boolean;
  price: SoldPrice;
  pending: boolean;
  onConfirm: (price: boolean) => void;
}) {
  const [choice, setChoice] = useState<"keep" | "update" | "">("");
  const diff = Math.round(price.now) - Math.round(price.sold);
  const differs = price.sold > 0 && diff !== 0;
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
              <span className="text-muted-foreground">Giá bán booking</span><span className="text-right tabular-nums">{fmtMoney(price.sold, price.currency)}</span>
              <span className="text-muted-foreground">Theo RV{revision}</span>
              <span className="text-right tabular-nums">{fmtMoney(price.now, price.currency)} <b className={diff > 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700"}>({diff > 0 ? "+" : "−"}{fmtMoney(Math.abs(diff), price.currency)})</b></span>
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
