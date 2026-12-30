"use server";

import { channelSettings } from "@/lib/domain/channel";
import { revalidatePath } from "next/cache";
import { bookingUrl, leadUrl, quoteHref } from "@/lib/trip-nav";
import { QUOTES_DISABLED, quotesOn } from "@/lib/data/features";
import { redirect } from "next/navigation";
import { z } from "zod";
import { cleanDayImages } from "@/lib/domain/program";
import { audit, dbWithCatalog, quoteParts, withQuotes, type CoreDB, type DB } from "@/lib/data/repo";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { citiesData, dayCity } from "@/lib/data/cities";
import { PRODUCT_CATEGORIES, UNITS } from "@/lib/domain/catalog";
import { blockRow, blocksForQuote, newShareToken, sleepsLastNight } from "@/lib/domain/program";
import { ProgramBlockSchema } from "@/lib/domain/program-input";
import { randomBytes } from "node:crypto";
import { diffDays, followUpAfterQuote, todayISO, vnDay } from "@/lib/domain/dates";
import { stateAfter } from "@/lib/domain/request-list";
import { lockRequest, saveState } from "@/lib/data/request-state";
import { partyBrief } from "@/lib/domain/guests";
import { ITINERARY_SOURCES, defaultMargins, priceUnit, quoteTotals, QUOTE_STATUS_LABEL, cleanRevName, type PayingQuote, type Quote } from "@/lib/domain/quote";
import { defaultRooms } from "@/lib/domain/quote-auto";
import { cleanTiers, MAX_TIERS } from "@/lib/domain/quote-tiers";
import { validUntilError } from "@/lib/domain/quote-check";
import { cleanSkips, mealsText } from "@/lib/domain/tick-grid";
import { toursData, tourDetail } from "@/lib/data/tours";
import { copyChildPct, costerFor, draftFromOther, draftFromRev, draftBlank, draftFromTour, newQuoteInfo, tiersOf, tripNow } from "@/lib/data/quote-source";
import { durationLabel, regionsLabel, tourDayCount } from "@/lib/domain/tour";
import { foldText } from "@/lib/domain/catalog-grid";
import { tripLabel, type QuoteSource, type QuoteSources, type SourceItem, type SourcePreview } from "@/lib/domain/quote-source";
import { MAX_MARKUP, pricesInBooking } from "@/lib/domain/finance";
import { saleChange } from "@/lib/booking-money";
import { PRICE_LINE_CATEGORIES, PRICE_PER, PRICING_MODES, QUOTE_CURRENCIES, manualTotals, type PricingMode } from "@/lib/domain/quote-price";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { REQUEST_CATALOG_ONLY, allowedItinerarySources, allowedPricingModes, catalogOnlyQuote, quoteTrip, quotesOfOwner, type QuoteOwnerRef } from "@/lib/domain/quote-owner";
import { can, canEditBookingQuotes, canEditQuotes, canViewBookingQuotes, canViewQuotes } from "@/lib/rbac";
import { opsChangesForQuote, type OpsChanges } from "@/lib/data/booking-quote";
import { quoteForBooking } from "@/lib/quote-booking";
import { opsServicesForQuote } from "@/lib/data/quote-copy";
import { applyQuoteToForm, insertServicesWithForm, sendFormVersion } from "@/lib/data/booking-form";
import { applyTripChange, lockTrip } from "@/lib/data/trip-change";
import { txOrError } from "@/lib/data/pay-guard";
import { saleLock } from "@/lib/domain/booking-state";
import { impactText } from "@/lib/domain/trip-change";
import { notifyOps } from "@/lib/data/trip-notify";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");

async function loadQuote(id: string) {
  const user = await requireUser();
  const d = await withQuotes(await dbWithCatalog(), [id]);
  const q = d.quotes.find((x) => x.id === id);
  const { r, b } = q ? quoteTrip(d, q) : {};
  return { user, d, q, r, b };
}

/**
 * Quyền với các bản của 1 chủ: bản của request — sales request, chỉ khi chưa chốt (sau chốt là lịch sử, sửa chương trình ở booking);
 * bản của booking — sales phụ trách / quản lý booking.
 */
function ownerError(user: User, owner: QuoteOwnerRef, r?: Lead, b?: Booking): string | null {
  if (owner.bookingId) {
    if (!b) return "Không tìm thấy booking";
    return canEditBookingQuotes(user, b) ? null : "Bạn không có quyền sửa chương trình của booking này";
  }
  if (!r) return "Không tìm thấy request";
  if (!canEditQuotes(user, r)) return "Bạn không có quyền sửa báo giá của request này";
  if (r.bookingId) return "Request đã có booking — sửa chương trình ở booking";
  return null;
}

function guard(user: User, q: Quote, r?: Lead, b?: Booking): string | null {
  const e = ownerError(user, q, r, b);
  if (e) return e;
  if (q.status !== "DRAFT") return "Bản này đã gửi khách / đã chốt nên đã khoá — tạo bản RV mới để sửa";
  return null;
}

/** Nhật ký theo chủ: bản của booking ghi vào booking */
const auditOwner = (userId: string, q: QuoteOwnerRef, action: string, detail: Record<string, unknown>) =>
  q.bookingId ? audit(userId, "booking", q.bookingId, action, detail) : audit(userId, "request", q.requestId!, action, detail);

/**
 * Tạo bản mới cho request (chào giá) hoặc booking (chương trình của booking): bản đầu lấy thông tin từ request / booking;
 * các bản sau chép toàn bộ ngày + dịch vụ + bảng giá tay từ bản `fromId` (hoặc bản mới nhất).
 * `mode` (khi tạo mới, không chép): cách tính giá — từ danh mục hoặc giá tay.
 * `revName`: tên revision (không chép tên của bản cũ). `start`: "blank" = bản trống (không chép bản cũ, không lấy tour của request); { otherId } = chép từ báo giá của request khác.
 * Chép bản cũ mà request / booking đã đổi ngày đến / số khách → tính lại theo chuyến hiện tại, trừ khi `keepTrip`.
 */
export async function createQuote(owner: { requestId: string } | { bookingId: string }, fromId?: string, mode?: PricingMode, tourId?: string, start?: "blank" | { otherId: string }, revName?: string, keepTrip?: boolean) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  const all = await dbWithCatalog();
  const own: QuoteOwnerRef = owner;
  const { r, b } = quoteTrip(all, own);
  // % lãi chuẩn theo kênh bán của chuyến
  const d0 = { ...all, settings: channelSettings(all.settings, (b ?? r)?.channel) };
  const err = ownerError(user, own, r, b);
  if (err) return { error: err };
  // Request: chỉ báo giá từ danh mục + chương trình trong app (giá tay / link ngoài chỉ ở booking)
  const catalogOnly = catalogOnlyQuote(own);
  if (catalogOnly && mode === "MANUAL") return { error: REQUEST_CATALOG_ONLY };
  const existing = quotesOfOwner(d0.quotes, own);
  // tourId: "Dùng cho request…" từ tour mẫu → bản mới dựng từ tour (không chép bản cũ)
  const src = tourId || start ? undefined : fromId ? existing.find((x) => x.id === fromId) : existing.at(-1);
  let revision = 0;
  const info = newQuoteInfo(own, d0.settings, r, b);
  const tourSrc = start ? undefined : tourId ? await tourDetail(tourId) : !src && info.tourId ? await tourDetail(info.tourId) : undefined;
  if (tourId && !tourSrc) return { error: "Không tìm thấy tour" };
  // Báo giá của request khác: chỉ bản người này xem được
  const otherId = typeof start === "object" ? start.otherId : undefined;
  const other = otherId ? await findOther(d0, user, own, otherId) : undefined;
  if (otherId && !other) return { error: "Không tìm thấy báo giá để chép" };
  const d = await withQuotes(d0, [src?.id, otherId]);
  const name = cleanRevName(revName);
  const changed = src && !keepTrip ? draftFromRev(d, src, tripNow(own, r, b)) : undefined;
  const s = await sql();
  await s.tx(async (q) => {
    // Hai người cùng tạo: khoá request / booking rồi lấy số RV từ DB, người sau được số kế tiếp
    const [table, id] = own.bookingId ? ["booking", own.bookingId] : ["request", own.requestId!];
    await q(`SELECT 1 FROM app.${table} WHERE id = $1 FOR UPDATE`, [id]);
    revision = Number((await q<{ n: number }>(`SELECT coalesce(max(revision), 0) + 1 AS n FROM app.quote WHERE ${table}_id = $1`, [id]))[0].n);
    if (other) {
      const c = draftFromOther(d, other.quote, other.same ? undefined : other.request.customerName, info);
      const nid = await insertRow(q, "quote", {
        requestId: own.bookingId ? undefined : own.requestId, bookingId: own.bookingId ?? undefined, revision, revName: name, status: "DRAFT", title: c.title || info.ref || undefined,
        startDate: info.start, adults: info.adults, children: info.children, infants: info.infants, childPct: info.childPct, rooms: info.rooms,
        ...c.margins, ...c.money, usdRate: d.settings.usdRate, createdById: user.id, pricingMode: "CATALOG", currency: other.quote.currency ?? "USD",
        priceLines: "[]", introEn: c.introEn, sourceTourProductId: other.quote.sourceTourProductId, singleSupplement: c.singleSupplement,
      });
      await insertMany(q, "quote_day", c.days.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid })));
      await insertMany(q, "quote_line", c.lines.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid, dayNo: x.dayNo ?? null, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null })));
      await insertMany(q, "quote_block", blocksForQuote(c.blocks, d.contentBlocks).map((x) => ({ ...x, quoteId: nid })));
      return nid;
    }
    if (src) {
      const {
        id: _id, createdAt: _c, updatedAt: _u, sentAt: _s, status: _st, revision: _r, shareToken: _t, viewCount: _v, firstViewedAt: _f, lastViewedAt: _l, validUntil: _vu,
        customerConfirmedAt: _cc, customerConfirmName: _cn, customerConfirmNote: _cnn, datesChangedAt: _dc, revName: _rn, ...rest
      } = src;
      // Bản mới chưa gửi → chưa có xác nhận của khách (xác nhận thuộc về bản cũ)
      // Mảng cho cột jsonb phải JSON.stringify
      // Chọn cách tính giá khi tạo RV mới → đổi cách tính, giữ nguyên ngày / dịch vụ / bảng giá đã có
      // Request chép từ bản cũ giá tay / link → bản mới về từ danh mục + soạn trong app (giữ ngày, nội dung; giá cỡ nhóm tính lại)
      const pricingMode = catalogOnly ? "CATALOG" : mode ?? rest.pricingMode ?? "CATALOG";
      const trip = changed ? { startDate: changed.startDate, adults: changed.adults, children: changed.children, infants: changed.infants, foc: changed.foc, rooms: changed.rooms, usdRate: changed.usdRate, singleGuests: changed.singleGuests, singleSupplement: changed.singleSupplement ?? null, ...changed.margins } : {};
      const srcLines = changed?.lines ?? d.quoteLines.filter((x) => x.quoteId === src.id);
      const toCatalog = pricingMode === "CATALOG" && rest.pricingMode === "MANUAL";
      const pax = Math.max(1, (changed?.adults ?? rest.adults) + (changed?.children ?? rest.children));
      const oldLines = changed?.priceLines ?? rest.priceLines;
      const priceLines = oldLines?.length ? oldLines : pricingMode === "MANUAL" ? [{ category: "LAND_VN", label: "", price: 0, per: "PAX", quantity: pax }] : [];
      const paxTiers = toCatalog ? (rest.paxTiers ?? []).map((t) => ({ pax: t.pax, price: 0, auto: true })) : changed?.paxTiers ?? rest.paxTiers ?? [];
      const childPct = copyChildPct(rest, d.settings);
      const itinerary = catalogOnly ? { itinerarySource: "BUILDER", itineraryUrl: null } : {};
      // Giá tay → danh mục: tổng cũ là giá tay, tính lại theo dịch vụ (không thì gửi ngay sẽ gửi khách giá của bản cũ)
      const totals = toCatalog ? quoteTotals({ ...rest, ...trip, childPct, singleSupplement: changed ? changed.singleSupplement : rest.singleSupplement }, srcLines) : undefined;
      const money = totals ? { totalCost: totals.totalCost, totalPrice: totals.totalPrice, pricePerPax: totals.pricePerPax, pricePerPaxUsd: totals.pricePerPaxUsd } : changed?.money ?? {};
      const nid = await insertRow(q, "quote", { ...rest, ...trip, ...itinerary, ...money, childPct, pricingMode, priceLines: JSON.stringify(priceLines), paxTiers: JSON.stringify(paxTiers), coverageSkips: JSON.stringify(rest.coverageSkips ?? []), revision, revName: name, status: "DRAFT", createdById: user.id });
      await insertMany(q, "quote_block", d.quoteBlocks.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid })));
      const srcDays = d.quoteDays.filter((x) => x.quoteId === src.id);
      // Bản link ngoài có thể chưa có ngày nào → tạo ngày trống theo số ngày của chuyến
      if (srcDays.length) await insertMany(q, "quote_day", srcDays.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid })));
      else await insertMany(q, "quote_day", Array.from({ length: Math.min(60, Math.max(1, info.days ?? 1)) }, (_, i) => ({ quoteId: nid, dayNo: i + 1 })));
      await insertMany(q, "quote_line", srcLines.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid, dayNo: x.dayNo ?? null, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null })));
      return nid;
    }
    const pax = info.pax;
    const { rooms } = info;
    // Request đã chọn tour / chương trình mẫu → chép lịch trình, nội dung, dịch vụ (snapshot, giá theo ngày đến + số khách)
    const tour = tourSrc?.tour;
    const draft = tourSrc ? draftFromTour(d, tourSrc, info) : undefined;
    const days = draft ? draft.days.length : Math.min(60, Math.max(1, info.days ?? 1));
    const blank = draftBlank(d, info, days);
    const nid = await insertRow(q, "quote", {
      requestId: own.bookingId ? undefined : own.requestId, bookingId: own.bookingId ?? undefined, revision, revName: name, status: "DRAFT", title: tour?.name || info.ref || undefined,
      startDate: info.start, adults: info.adults, children: info.children, infants: info.infants, childPct: info.childPct, rooms,
      ...defaultMargins(pax, d.settings), usdRate: d.settings.usdRate, createdById: user.id,
      pricingMode: mode === "MANUAL" ? "MANUAL" : "CATALOG", currency: "USD",
      priceLines: JSON.stringify(mode === "MANUAL" ? [{ category: "LAND_VN", label: "", price: 0, per: "PAX", quantity: pax }] : []),
      introEn: tour?.introEn, sourceTourProductId: tour?.id,
      // Phụ thu phòng đơn gợi ý từ các dòng khách sạn của tour
      singleSupplement: draft?.singleSupplement,
      ...(mode !== "MANUAL" ? (draft ?? blank).money : {}),
    });
    if (draft) {
      await insertMany(q, "quote_day", draft.days.map((x) => ({ ...x, quoteId: nid })));
      if (mode !== "MANUAL") await insertMany(q, "quote_line", draft.lines.map((x) => ({ ...x, quoteId: nid, dayNo: x.dayNo ?? null, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null, note: x.note || null })));
    } else {
      await insertMany(q, "quote_day", Array.from({ length: days }, (_, i) => ({ quoteId: nid, dayNo: i + 1 })));
      if (mode !== "MANUAL") await insertMany(q, "quote_line", blank.lines.map((x) => ({ ...x, quoteId: nid })));
    }
    // Từng loại: tour có đoạn loại đó thì dùng của tour, không có thì lấy đoạn mặc định của thư viện
    const blocks = blocksForQuote(draft?.blocks ?? [], d.contentBlocks, mode !== "MANUAL");
    await insertMany(q, "quote_block", blocks.map((b) => ({ ...b, quoteId: nid })));
    return nid;
  });
  await auditOwner(user.id, own, "quote.create", { revision, from: src?.revision, tour: tourSrc?.tour.id, other: other ? { requestId: other.request.id, quoteId: other.quote.id, revision: other.quote.revision } : undefined, manual: (src?.pricingMode ?? mode) === "MANUAL" || undefined });
  touch();
  redirect(quoteHref({ ...own, revision }));
}

const LineSchema = z.object({
  dayNo: z.number().int().min(1).max(60).nullable().optional(),
  sort: z.number().int().min(0).max(10_000),
  productId: z.string().uuid().nullable().optional(),
  category: z.enum(PRODUCT_CATEGORIES),
  name: z.string().trim().min(1).max(300),
  unit: z.enum(UNITS),
  unitCost: z.number().min(0).max(1e12),
  /** Không gửi (kết nối AI): khác giá danh mục = giá sửa tay */
  costManual: z.boolean().optional(),
  quantity: z.number().min(0).max(100_000),
  times: z.number().min(0).max(1_000),
  note: z.string().max(1000).optional(),
  perPax: z.number().int().min(1).max(500).nullable().optional(),
  km: z.number().positive().max(100_000).nullable().optional(),
});
const DaySchema = z.object({
  dayNo: z.number().int().min(1).max(60),
  title: z.string().max(300).optional(),
  meals: z.string().max(50).transform(mealsText).optional(),
  overnight: z.string().max(300).optional(),
  cityId: z.string().uuid().nullable().optional(),
  destCityIds: z.array(z.string().uuid()).max(12).optional(),
  descriptionEn: z.string().max(10_000).optional(),
  imageUrl: z.string().max(4000).optional(),
});
const PriceLineSchema = z.object({
  category: z.enum(PRICE_LINE_CATEGORIES),
  label: z.string().trim().max(300).optional(),
  price: z.number().min(0).max(1e12),
  per: z.enum(PRICE_PER),
  quantity: z.number().min(0).max(10_000),
});
const TierSchema = z.object({ pax: z.number().int().min(1).max(500), price: z.number().min(0).max(1e12), auto: z.boolean().optional() });
const STALE = "Báo giá vừa được người khác lưu. Tải lại trang để xem bản mới nhất.";

const SaveSchema = z.object({
  updatedAt: z.string(),
  title: z.string().max(300).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  adults: z.number().int().min(1).max(500),
  children: z.number().int().min(0).max(500),
  // Không gửi (kết nối AI bản cũ) → giữ số đang có
  infants: z.number().int().min(0).max(100).optional(),
  foc: z.number().int().min(0).max(100).optional(),
  childPct: z.number().min(0).max(100).nullable().optional(),
  marginLand: z.number().min(0).max(MAX_MARKUP),
  marginFlight: z.number().min(0).max(MAX_MARKUP),
  marginOverseas: z.number().min(0).max(MAX_MARKUP),
  usdRate: z.number().min(1).max(1_000_000),
  singleSupplement: z.number().min(0).max(1e10).nullable().optional(),
  singleGuests: z.number().int().min(0).max(500).optional(),
  note: z.string().max(5000).optional(),
  days: z.array(DaySchema).min(1).max(60),
  lines: z.array(LineSchema).max(500),
  introEn: z.string().max(5000).optional(),
  showPrice: z.boolean().optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  blocks: z.array(ProgramBlockSchema).max(100).optional(),
  pricingMode: z.enum(PRICING_MODES).optional(),
  currency: z.enum(QUOTE_CURRENCIES).optional(),
  depositPercent: z.number().min(0).max(100).nullable().optional(),
  priceLines: z.array(PriceLineSchema).max(50).optional(),
  paxTiers: z.array(TierSchema).max(MAX_TIERS + 1).optional(),
  itinerarySource: z.enum(ITINERARY_SOURCES).optional(),
  itineraryUrl: z.string().trim().max(1000).refine((v) => v === "" || /^https?:\/\//i.test(v), "Link itinerary phải bắt đầu bằng http(s)://").optional(),
  coverageSkips: z.array(z.object({ s: z.string().max(20), d: z.number().int().min(1).max(200), note: z.string().trim().max(200).optional(), by: z.string().max(100).optional() })).max(500).optional(),
});
export type SaveQuoteInput = z.input<typeof SaveSchema>;
/** `stale`: người khác vừa lưu — phải tải lại, không thử lưu nữa */
type SaveResult = { error?: string; stale?: boolean; ok?: boolean; updatedAt?: string };

/** Lưu toàn bộ báo giá (nháp). Tổng được tính lại ở server. Chặn lưu đè khi có người sửa trước. */
/** quiet: tự lưu khi đang soạn — không làm mới trang (trình soạn không bị dựng lại giữa lúc gõ) */
export async function saveQuote(id: string, input: SaveQuoteInput, opts?: { quiet?: boolean }): Promise<SaveResult> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, q, r, b);
  if (err) return { error: err };
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: `Dữ liệu không hợp lệ: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}` };
  if (p.data.updatedAt !== q.updatedAt) return { error: STALE, stale: true };
  const v = p.data;
  const dayNos = new Set(v.days.map((x) => x.dayNo));
  if (dayNos.size !== v.days.length) return { error: "Trùng số ngày" };
  const productIds = new Set(d.products.map((x) => x.id));
  const pax = v.adults + v.children;
  const costOf = costerFor(d, { startDate: v.startDate || undefined, usdRate: v.usdRate });
  const lines = v.lines.map((x) => {
    const l = { ...x, dayNo: x.dayNo && dayNos.has(x.dayNo) ? x.dayNo : null, productId: x.productId && productIds.has(x.productId) ? x.productId : null };
    return { ...l, costManual: !!l.productId && (l.costManual ?? ![undefined, l.unitCost].includes(costOf(l, pax))) };
  });
  const mode = v.pricingMode ?? q.pricingMode ?? "CATALOG";
  // Request: không đổi sang giá tay / link ngoài (bản cũ đang là giá tay / link thì giữ được)
  if (!allowedPricingModes(q, q.pricingMode).includes(mode)) return { error: REQUEST_CATALOG_ONLY };
  if (!allowedItinerarySources(q, q.itinerarySource).includes(v.itinerarySource ?? q.itinerarySource ?? "BUILDER")) return { error: REQUEST_CATALOG_ONLY };
  const priceLines = (v.priceLines ?? q.priceLines ?? []).map((l) => ({ ...l, label: l.label || undefined }));
  const currency = v.currency ?? q.currency ?? "USD";
  // Không gửi (MCP bản cũ) → giữ số đang có; không quá số khách
  const singleGuests = Math.min(v.singleGuests ?? q.singleGuests ?? 0, v.adults + v.children);
  const childPct = v.childPct === undefined ? q.childPct : v.childPct ?? undefined, foc = v.foc ?? q.foc ?? 0;
  if (foc >= v.adults) return { error: "Khách miễn phí phải ít hơn số người lớn" };
  const head = { ...v, childPct, childAirPct: q.childAirPct, childFrom: q.childFrom, adultFrom: q.adultFrom, foc, pricingMode: mode, singleSupplement: v.singleSupplement ?? undefined, singleGuests, currency };
  // Tổng lưu vào quote (danh sách, báo cáo): bản giá tay lấy theo bảng giá, không có giá vốn
  const t = mode === "MANUAL" ? { totalCost: 0, ...manualTotals(head, priceLines) } : quoteTotals(head, lines);
  // Giá theo cỡ nhóm: bản từ danh mục tính lại các cỡ nhóm "tự tính" theo danh mục ngay lúc lưu (snapshot); giá tay giữ số sales nhập
  const tierIn = v.paxTiers ?? q.paxTiers ?? [];
  const paxTiers = mode === "MANUAL"
    ? cleanTiers(tierIn, pax).map((x) => ({ pax: x.pax, price: x.price }))
    : tiersOf({ ...d, settings: channelSettings(d.settings, (b ?? r)?.channel) }, { ...head, startDate: v.startDate || undefined }, lines, tierIn);
  const cityById = new Map((await citiesData()).map((c) => [c.id, c]));
  const s = await sql();
  const now = new Date().toISOString();
  const lastDay = Math.max(...dayNos), lateStay = sleepsLastNight(lastDay, lines);
  const saved = await s.tx(async (tx) => {
    // Kiểm lại khi đã khoá dòng: hai người lưu cùng lúc, hoặc vừa gửi khách trong lúc bản nháp đang tự lưu
    const [cur] = await tx<{ u: string; status: string }>(`SELECT status, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.quote WHERE id = $1 FOR UPDATE`, [id]);
    if (cur?.u !== v.updatedAt || cur.status !== q.status) return false;
    await updateRow(tx, "quote", id, {
      title: v.title || null, startDate: v.startDate || null, adults: v.adults, children: v.children, infants: v.infants ?? q.infants ?? 0, foc, childPct: childPct ?? null, rooms: defaultRooms(head),
      marginLand: v.marginLand, marginFlight: v.marginFlight, marginOverseas: v.marginOverseas, usdRate: v.usdRate,
      singleSupplement: v.singleSupplement ?? null, singleGuests, note: v.note || null,
      introEn: v.introEn || null, showPrice: v.showPrice ?? true, validUntil: v.validUntil || null,
      totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd, updatedAt: now,
      pricingMode: mode, currency, priceLines: JSON.stringify(priceLines), paxTiers: JSON.stringify(paxTiers),
      depositPercent: v.depositPercent === undefined ? q.depositPercent ?? null : v.depositPercent,
      itinerarySource: v.itinerarySource ?? q.itinerarySource ?? "BUILDER",
      itineraryUrl: v.itineraryUrl === undefined ? q.itineraryUrl ?? null : v.itineraryUrl || null,
      coverageSkips: JSON.stringify(cleanSkips(v.coverageSkips ?? q.coverageSkips ?? [], v.days.length)),
    });
    await tx("DELETE FROM app.quote_line WHERE quote_id = $1", [id]);
    await tx("DELETE FROM app.quote_day WHERE quote_id = $1", [id]);
    await insertMany(tx, "quote_day", v.days.map((x) => ({
      ...x, quoteId: id, title: x.title || null, meals: x.meals || null, ...dayCity(x, cityById, x.dayNo === lastDay && !lateStay), descriptionEn: x.descriptionEn || null,
      imageUrl: cleanDayImages(x.imageUrl),
    })));
    if (v.blocks) {
      await tx("DELETE FROM app.quote_block WHERE quote_id = $1", [id]);
      await insertMany(tx, "quote_block", v.blocks.map((b, i) => ({ ...blockRow(b, i), quoteId: id })));
    }
    await insertMany(tx, "quote_line", lines.map((x, i) => ({ ...x, sort: i, quoteId: id, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null, note: x.note || null })));
    return true;
  });
  if (!saved) return { error: STALE, stale: true };
  if (!opts?.quiet) touch();
  const fresh = await s.query<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.quote WHERE id = $1`, [id]);
  return { ok: true, updatedAt: fresh[0]?.u };
}

/** Gửi khách: khoá bản. Bản của request: ghi ngày gửi báo giá (Mới / Đã liên hệ / Không chốt → Đã gửi báo giá); bản của booking: báo điều hành */
export async function sendQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, q, r, b);
  if (err) return { error: err };
  const bad = quoteIncomplete(q, d.quoteLines.some((x) => x.quoteId === id))
    ?? validUntilError(q.validUntil, todayISO());
  if (bad) return { error: bad };
  const s = await sql();
  await s.tx(async (tx) => {
    await updateRow(tx, "quote", id, { status: "SENT", sentAt: new Date() });
    if (q.bookingId) {
      if (b && b.status !== "CANCELLED") await notifyOps(tx, b, user, `${user.name} gửi khách chương trình RV${q.revision} — chưa phải revision chính, chờ khách xác nhận`);
      return;
    }
    // Request: ghi ngày gửi + hẹn follow-up (giữ lịch còn hạn). Đã Không chốt mà gửi báo giá mới = mở lại
    const cur = await lockRequest(tx, r!.id);
    if (!cur || cur.state.status === "WON") return;
    const reopen = cur.state.status === "LOST";
    const next = stateAfter(cur.state, "QUOTED", { nextFollowUpAt: followUpAfterQuote(cur.state.nextFollowUpAt, todayISO()) }, todayISO());
    if (cur.state.status === "FOLLOW_UP") next.status = "FOLLOW_UP";
    if (reopen) await saveState(tx, r!.id, cur.state, next, "status", { userId: user.id }, { auto: true });
    else await updateRow(tx, "request", r!.id, { ...next });
  });
  await auditOwner(user.id, q, "quote.send", { revision: q.revision, pricePerPax: q.pricePerPax, pricePerPaxUsd: q.pricePerPaxUsd });
  touch();
  return { ok: true };
}

/** Thiếu gì để gửi khách / đặt làm revision chính */
function quoteIncomplete(q: Quote, hasLines: boolean): string | null {
  if (q.pricingMode === "MANUAL") {
    if (!(q.priceLines ?? []).some((l) => l.price > 0)) return "Bảng giá chưa có dòng nào có giá";
  } else if (!hasLines) return "Chưa có dịch vụ nào";
  else if (!(q.pricePerPax > 0)) return "Giá / khách đang là 0";
  if (!q.startDate) return "Chưa có ngày đến";
  return null;
}

export async function declineQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const e = ownerError(user, q, r, b);
  if (e) return { error: e };
  if (q.status === "ACCEPTED") return { error: "Bản này đã chốt" };
  await updateRow((await sql()).query, "quote", id, { status: "DECLINED" });
  await auditOwner(user.id, q, "quote.decline", { revision: q.revision });
  touch();
  return { ok: true };
}

/** Xoá bản nháp (bản đã gửi khách thì giữ lại làm lịch sử) */
export async function deleteQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, q, r, b);
  if (err) return { error: err };
  await (await sql()).query("DELETE FROM app.quote WHERE id = $1", [id]);
  await auditOwner(user.id, q, "quote.delete", { revision: q.revision });
  touch();
  redirect(q.bookingId ? bookingUrl({ id: q.bookingId }, "quotes") : leadUrl({ id: q.requestId! }, "quotes"));
}

/**
 * "Thay bằng tour mẫu" ở bản nháp của request → ghi tour vào Ref package của request (như chọn lúc tạo request).
 * Bản của booking: không đổi request (request đã chốt là lịch sử).
 */
export async function setRequestTourFromQuote(id: string, tourId: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, q, r, b);
  if (err) return { error: err };
  if (q.bookingId || !r) return { ok: true };
  if (!(await tourDetail(tourId))) return { error: "Không tìm thấy tour" };
  if (r.tourProductId === tourId) return { ok: true };
  await updateRow((await sql()).query, "request", r.id, { tourProductId: tourId });
  await audit(user.id, "request", r.id, "update", { tourProductId: [r.tourProductId ?? null, tourId], via: `quote RV${q.revision}` });
  return { ok: true };
}

/** Bật link chia sẻ chương trình cho khách (mã ngẫu nhiên, không đoán được) */
export async function shareQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  if (ownerError(user, q, r, b)) return { error: "Bạn không có quyền" };
  if (q.shareToken) return { ok: true, token: q.shareToken };
  const token = newShareToken((n) => randomBytes(n));
  await updateRow((await sql()).query, "quote", id, { shareToken: token });
  await auditOwner(user.id, q, "quote.share", { revision: q.revision });
  touch();
  return { ok: true, token };
}

/**
 * Request: đánh dấu / bỏ đánh dấu RV khách đã chốt (chưa tạo booking). Mỗi request 1 bản chốt — chốt bản khác thì bản cũ về "Đã gửi khách".
 * Tạo booking theo báo giá chỉ từ bản đã chốt.
 */
export async function chooseQuote(id: string, on: boolean) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q || !q.requestId || q.bookingId || !r) return { error: "Không tìm thấy báo giá của request" };
  const e = ownerError(user, q, r, b);
  if (e) return { error: e };
  if (r.bookingId) return { error: "Request đã có booking" };
  if (on ? q.status !== "SENT" : q.status !== "ACCEPTED") return { error: on ? "Chỉ chốt được bản đã gửi khách" : "Bản này chưa chốt" };
  const s = await sql();
  let prev: number | undefined;
  await s.tx(async (tx) => {
    if (on) {
      const old = await tx<{ revision: number }>("UPDATE app.quote SET status = 'SENT' WHERE request_id = $1 AND booking_id IS NULL AND id <> $2 AND status = 'ACCEPTED' RETURNING revision", [r.id, q.id]);
      prev = old[0]?.revision;
    }
    await updateRow(tx, "quote", q.id, { status: on ? "ACCEPTED" : "SENT" });
  });
  await auditOwner(user.id, q, on ? "quote.chosen" : "quote.unchosen", { revision: q.revision, from: prev });
  touch();
  return { ok: true };
}

/** Đổi tên revision (kể cả bản đã gửi / đã khoá). Không đổi `updated_at` để màn soạn đang tự lưu không bị báo lưu đè */
export async function renameQuote(id: string, name: string): Promise<{ error?: string; ok?: boolean }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const e = ownerError(user, q, r, b);
  if (e) return { error: e };
  const revName = cleanRevName(name) ?? null;
  if (revName === (q.revName ?? null)) return { ok: true };
  await (await sql()).query("UPDATE app.quote SET rev_name = $2 WHERE id = $1", [q.id, revName]);
  await auditOwner(user.id, q, "quote.rename", { revision: q.revision, name: [q.revName ?? null, revName] });
  touch();
  return { ok: true };
}

/** Tắt link: khách mở link cũ sẽ không xem được nữa */
export async function unshareQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r, b } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  if (ownerError(user, q, r, b)) return { error: "Bạn không có quyền" };
  await updateRow((await sql()).query, "quote", id, { shareToken: null });
  await auditOwner(user.id, q, "quote.unshare", { revision: q.revision });
  touch();
  return { ok: true };
}

type SalePrices = Pick<Booking, "landTourVN" | "landTourIntl" | "airfare">;
const sameSale = (a: SalePrices, b: SalePrices) => a.landTourVN === b.landTourVN && a.landTourIntl === b.landTourIntl && a.airfare === b.airfare;

/** Giá bán booking theo 1 bản báo giá (tiền tệ booking) */
function saleOf(d: DB, b: Booking, q: Quote): SalePrices {
  const p = pricesInBooking(b, quoteForBooking(q, d.quoteDays.filter((x) => x.quoteId === q.id), d.quoteLines.filter((x) => x.quoteId === q.id)));
  return { landTourVN: p.landTourVN, landTourIntl: p.landTourIntl, airfare: p.airfare };
}

/** Ghi giá bán mới: invoice nháp chưa sửa tay tính lại theo, invoice khác thì nhắc — như Sửa booking. Trong transaction, sau `lockTrip` */
async function writeSale(tx: Query, b: Booking, p: SalePrices, main: Quote): Promise<string[]> {
  // Đại lý ăn chia: báo giá là giá bán cho khách, giá booking do DB tính
  if (b.partnerSell) {
    await updateRow(tx, "booking", b.id, { partnerSell: p.landTourVN + p.landTourIntl + p.airfare });
    return [];
  }
  const lines = impactText(await applyTripChange(tx, b, p, { main }));
  await updateRow(tx, "booking", b.id, p);
  return lines.map((x) => x.text);
}

type FormCounts = { added: number; changed: number; removed: number };
const formCountText = (f?: FormCounts) => (f ? [f.added && `${f.added} thêm`, f.changed && `${f.changed} đổi`, f.removed && `${f.removed} bỏ`].filter(Boolean).join(", ") : "");

/** Bản `q` thành bản chính, Booking form theo dịch vụ của nó (`services`). Trong transaction, sau `lockTrip` */
async function makeMain(tx: Query, d: DB, b: Booking, q: Quote, services: ReturnType<typeof opsServicesForQuote> | undefined): Promise<FormCounts | undefined> {
  if (q.status !== "ACCEPTED") await updateRow(tx, "quote", q.id, { status: "ACCEPTED" });
  if (b.acceptedQuoteId !== q.id) await updateRow(tx, "booking", b.id, { acceptedQuoteId: q.id });
  if (!services) return undefined;
  const hasForm = (await tx("SELECT 1 FROM app.booking_form_item WHERE booking_id = $1 LIMIT 1", [b.id])).length > 0;
  // Chưa có gì (booking tạo tay / bản trước tính tay) và chưa gửi điều hành → sinh luôn phiếu điều tour để có giá vốn dự kiến
  if (!hasForm && b.opsStatus === "NOT_SENT" && !d.services.some((x) => x.bookingId === b.id)) {
    await insertServicesWithForm(tx, b.id, services);
    return { added: services.length, changed: 0, removed: 0 };
  }
  return applyQuoteToForm(tx, b.id, services);
}

/**
 * Đặt 1 bản của booking làm chương trình chính (lịch trình cho điều hành, phiếu guide, voucher, checklist bàn giao).
 * Bản nháp / đã gửi bị khoá (ACCEPTED). Không tự đổi giá / dịch vụ — chỉ khi chọn:
 * `price` cập nhật giá bán theo bản này, `services` Booking form theo bản này (như sales sửa tay, vẫn phải Gửi cập nhật).
 */
export async function setMainQuote(id: string, opts: { price?: boolean; services?: boolean } = {}): Promise<{ error?: string; ok?: boolean; notice?: string }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r, b } = await loadQuote(id);
  if (!q || !q.bookingId || !b) return { error: "Không tìm thấy chương trình của booking" };
  const e = ownerError(user, q, r, b) ?? saleLock(b);
  if (e) return { error: e };
  if (b.acceptedQuoteId === q.id) return { ok: true };
  if (q.status === "DECLINED") return { error: "Bản này đã đánh dấu không dùng" };
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id);
  const bad = quoteIncomplete(q, lines.length > 0);
  if (bad) return { error: bad };
  const p = opts.price ? saleOf(d, b, q) : undefined;
  // Bản tính tay không có dịch vụ
  const services = opts.services && q.pricingMode !== "MANUAL" ? opsServicesForQuote(d, q, lines, b.startDate, b.adults + b.children, await citiesData()) : undefined;
  let form: FormCounts | undefined, notice: string[] = [];
  const res = await txOrError(await sql(), async (tx) => {
    await lockTrip(tx, b);
    if (p) notice = await writeSale(tx, b, p, q);
    form = await makeMain(tx, d, b, q, services);
    const f = formCountText(form);
    await notifyOps(tx, b, user, `${user.name} đặt RV${q.revision} làm revision chính${p ? ` · ${saleChange(b, { ...b, ...p })}` : ""}${f ? ` · Booking form: ${f} (chưa gửi)` : ""}`);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "booking", b.id, "quote.main", { revision: q.revision, from: d.quotes.find((x) => x.id === b.acceptedQuoteId)?.revision, price: p ? { currency: b.currency ?? "VND", ...p, before: { landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare } } : undefined, form });
  touch();
  return { ok: true, notice: notice.join(". ") || undefined };
}

/** Form "Dùng làm revision chính" (ActionDialog): ô tick price / services */
export async function setMainQuoteForm(id: string, _: unknown, form: FormData): Promise<{ error?: string; ok?: boolean; notice?: string }> {
  return setMainQuote(id, { price: form.get("price") === "1", services: form.get("services") === "1" });
}

/** Tính giá của booking: thay đổi so với bản Booking form đã gửi điều hành (gọi lại sau mỗi lần tự lưu) */
export async function quoteOpsChanges(id: string): Promise<OpsChanges | null> {
  const { user, d, q, b } = await loadQuote(id);
  if (!q || !q.bookingId || !b || !canViewBookingQuotes(user, b)) return null;
  return opsChangesForQuote(d, q, b, await citiesData());
}

/**
 * "Gửi cập nhật cho điều hành" ở Tính giá của booking: bản đang xem thành revision chính (nếu chưa), Booking form cập nhật
 * theo dịch vụ của bản này, giá bán giữ hoặc theo bản này (sales phụ trách được chọn), rồi gửi bản mới cho điều hành.
 * Một transaction: lỗi ở bước nào thì không bước nào được ghi.
 */
export async function pushQuoteToOps(id: string, opts: { price?: boolean } = {}): Promise<{ error?: string; version?: number; notice?: string }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r, b } = await loadQuote(id);
  if (!q || !q.bookingId || !b) return { error: "Không tìm thấy chương trình của booking" };
  const e = ownerError(user, q, r, b) ?? saleLock(b);
  if (e) return { error: e };
  if (b.opsStatus === "NOT_SENT") return { error: "Booking chưa gửi điều hành — bấm Gửi điều hành ở đầu trang booking" };
  if (q.pricingMode === "MANUAL") return { error: "Bản tính giá tay không có dịch vụ để gửi điều hành" };
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id);
  const newMain = b.acceptedQuoteId !== q.id;
  if (newMain) {
    const bad = q.status === "DECLINED" ? "Bản này đã đánh dấu không dùng" : quoteIncomplete(q, lines.length > 0);
    if (bad) return { error: bad };
  }
  const services = opsServicesForQuote(d, q, lines, b.startDate, b.adults + b.children, await citiesData());
  const p = saleOf(d, b, q);
  const priceOff = !sameSale(p, b);
  let version = 0, notice: string[] = [];
  const res = await txOrError(await sql(), async (tx) => {
    await lockTrip(tx, b);
    if (priceOff && opts.price) notice = await writeSale(tx, b, p, q);
    await makeMain(tx, d, b, q, services);
    const sent = await sendFormVersion(tx, b.id, user.id, new Map(services.map((x) => [x.quoteLineId!, x])));
    version = sent.version;
    await notifyOps(tx, b, user, `${user.name} gửi Booking form v${version}${newMain ? ` theo RV${q.revision}` : ""}: ${sent.summary}${priceOff && opts.price ? ` · ${saleChange(b, { ...b, ...p })}` : ""}`);
  });
  if ("error" in res) return { error: res.error };
  if (newMain) await audit(user.id, "booking", b.id, "quote.main", { revision: q.revision, from: d.quotes.find((x) => x.id === b.acceptedQuoteId)?.revision });
  // Giữ hay đổi giá đều ghi nhật ký: cảnh báo lệch giá (PriceDriftBanner) đọc lại từ đây
  if (priceOff) await auditSale(user.id, b, q, p, !!opts.price);
  await audit(user.id, "booking_form", b.id, "send", { version });
  touch();
  return { version, notice: notice.join(". ") || undefined };
}

const auditSale = (userId: string, b: Booking, q: Quote, p: SalePrices, changed: boolean) =>
  audit(userId, "booking", b.id, changed ? "price.from_quote" : "price.keep", {
    quoteId: q.id, revision: q.revision, currency: b.currency ?? "VND", before: { landTourVN: b.landTourVN, landTourIntl: b.landTourIntl, airfare: b.airfare },
    after: changed ? p : undefined, quoteTotal: p.landTourVN + p.landTourIntl + p.airfare,
  });

// ---------------- Popup Tạo báo giá ----------------

type Owner = { requestId: string } | { bookingId: string };
const UUID = /^[0-9a-f-]{36}$/i;

/** Báo giá của request khác mà người này xem được (sales: request của mình), có chương trình soạn trong app */
async function otherQuotes(d: CoreDB, user: User, own: QuoteOwnerRef, quoteId?: string) {
  // Booking: request gốc là cùng khách (`same`) — xem được booking thì xem được lịch sử chào giá của nó
  const booking = own.bookingId ? d.bookings.find((x) => x.id === own.bookingId) : undefined;
  const requests = new Map(d.requests.map((r) => [r.id, r]));
  // Tiêu đề từng ngày của các bản đã có nội dung — đọc thẳng DB (cả bảng quote_day không nằm trong db())
  const rows = await (await sql()).query<{ id: string; titles: string[] }>(
    `SELECT d.quote_id AS id, array_agg(coalesce(d.title, '') ORDER BY d.day_no) AS titles FROM app.quote_day d JOIN app.quote q ON q.id = d.quote_id
      WHERE q.request_id IS NOT NULL ${quoteId ? "AND q.id = $1" : ""} GROUP BY 1 HAVING bool_or(d.title <> '' OR d.description_en <> '')`,
    quoteId ? [quoteId] : [],
  );
  const programs = new Map(rows.map((x) => [x.id, x.titles]));
  return d.quotes.flatMap((quote) => {
    const request = quote.requestId && !quote.bookingId ? requests.get(quote.requestId) : undefined;
    if (!request || request.id === own.requestId || quote.itinerarySource === "LINK" || !programs.has(quote.id)) return [];
    const same = !!booking && booking.requestId === request.id;
    return canViewQuotes(user, request, same ? booking : undefined) ? [{ quote, request, same, titles: programs.get(quote.id)! }] : [];
  });
}
const findOther = async (d: CoreDB, user: User, own: QuoteOwnerRef, id: string) => (UUID.test(id) ? (await otherQuotes(d, user, own, id)).find((x) => x.quote.id === id) : undefined);

async function sourceContext(owner: Owner) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  const all = await dbWithCatalog();
  const own: QuoteOwnerRef = owner;
  const { r, b } = quoteTrip(all, own);
  const d = { ...all, settings: channelSettings(all.settings, (b ?? r)?.channel) };
  const error = ownerError(user, own, r, b);
  return error ? { error } : { user, d, own, r, b, info: newQuoteInfo(own, d.settings, r, b) };
}

const shortDate = (iso: string) => iso.split("-").reverse().join("/");
const usdText = (n: number) => (n > 0 ? `USD ${n.toLocaleString("en-US")}` : "");
/** "USD 243 / người lớn" khi đoàn có giá trẻ em, còn lại "/ khách" */
const eachText = (n: number, q: PayingQuote) => (n > 0 ? `${usdText(n)} / ${priceUnit(q)}` : "");
const revState = (q: Quote) => (q.status === "DRAFT" ? "nháp" : q.sentAt ? `gửi ${shortDate(vnDay(q.sentAt))}` : QUOTE_STATUS_LABEL[q.status].toLowerCase());

/** Danh sách để chọn: bản cũ của chuyến này + tour mẫu đang dùng */
export async function loadQuoteSources(owner: Owner): Promise<{ error: string } | QuoteSources> {
  const c = await sourceContext(owner);
  if (c.error !== undefined) return { error: c.error };
  const { d, user, own, r, b, info } = c;
  const revs = quotesOfOwner(d.quotes, own);
  const fromRequest = (await otherQuotes(d, user, own)).filter((x) => x.same).map((x) => x.quote).sort((x, y) => y.revision - x.revision);
  const { quoteDays } = await quoteParts([...revs, ...fromRequest].map((x) => x.id));
  const revItem = (x: Quote, request?: boolean): SourceItem => ({
    id: x.id, name: [request ? "Request" : "", `RV${x.revision}`, x.revName, revState(x)].filter(Boolean).join(" · "), days: nDays(x.id), fromRequest: request,
    sub: [x.title, partyBrief(x), usdText(x.pricePerPaxUsd)].filter(Boolean).join(" · "),
  });
  const nDays = (id: string) => quoteDays.filter((x) => x.quoteId === id).length;
  const { tours } = await toursData();
  // Tour gần số ngày của chuyến đứng trước (bỏ lọc số ngày thì không chọn sẵn tour 1 ngày cho chuyến 6 ngày)
  const gap = (n: number) => (info.days ? Math.abs(n - info.days) : 0);
  const channel = (b ?? r)?.channel ?? "B2C";
  return {
    customer: b?.customerName ?? r?.customerName ?? "", pax: info.pax, days: info.days, start: info.start, tourId: info.tourId,
    nextRevision: Math.max(0, ...revs.map((x) => x.revision)) + 1,
    revs: [...[...revs].reverse().map((x) => revItem(x)), ...fromRequest.map((x) => revItem(x, true))],
    tours: tours
      .filter((t) => t.active || t.id === info.tourId)
      .map((t) => ({ id: t.id, name: t.name, sub: [durationLabel(t.durationDays), t.regions?.length ? regionsLabel(t.regions) : "", t.id === info.tourId ? "tour ghi ở request" : "", t.channels?.includes(channel) === false ? t.channels.join(" / ") : ""].filter(Boolean).join(" · "), days: tourDayCount(t.durationDays), search: `${t.code ?? ""} ${t.tags ?? ""}`, off: t.channels?.includes(channel) === false }))
      .sort((x, y) => Number(y.id === info.tourId) - Number(x.id === info.tourId) || gap(x.days) - gap(y.days) || Number(x.off) - Number(y.off) || x.name.localeCompare(y.name, "vi"))
      .map(({ off: _off, ...t }) => t),
  };
}

const OTHER_LIMIT = 30;

/** Tìm báo giá của request khác (tên khách, tiêu đề, nội dung ngày), mới nhất trước */
export async function findOtherQuotes(owner: Owner, search: { q?: string; days?: number }): Promise<{ error: string } | { items: SourceItem[]; more: boolean }> {
  const c = await sourceContext(owner);
  if (c.error !== undefined) return { error: c.error };
  const { d, user, own } = c;
  const words = foldText(String(search?.q ?? "").slice(0, 100)).split(" ").filter(Boolean);
  const all = (await otherQuotes(d, user, own))
    .filter(({ quote, request, same, titles: days }) => {
      if (same) return false; // đã có ở Revision trước
      if (search?.days && days.length !== search.days) return false;
      const text = foldText(`${request.customerName} ${request.refPackage ?? ""} ${quote.revName ?? ""} ${quote.title ?? ""} ${days.join(" ")}`);
      return words.every((w) => text.includes(w));
    })
    .sort((x, y) => (y.quote.sentAt ?? y.quote.createdAt).localeCompare(x.quote.sentAt ?? x.quote.createdAt));
  return {
    more: all.length > OTHER_LIMIT,
    items: all.slice(0, OTHER_LIMIT).map(({ quote, request, titles }) => {
      const days = titles.length;
      return { id: quote.id, name: [request.customerName, `RV${quote.revision}`, quote.revName].filter(Boolean).join(" · "), sub: [quote.title, `${days} ngày`, partyBrief(quote), revState(quote)].filter(Boolean).join(" · "), days };
    }),
  };
}

/** Xem trước bản sẽ tạo: các ngày + giá cho chuyến này — cùng cách dựng với lúc tạo */
export async function previewQuoteSource(owner: Owner, source: QuoteSource): Promise<{ error: string } | SourcePreview> {
  const c = await sourceContext(owner);
  if (c.error !== undefined) return { error: c.error };
  const { user, own, info } = c;
  const d = await withQuotes(c.d, [source.kind === "rev" || source.kind === "other" ? source.id : undefined]);
  const titles = (xs: { dayNo: number; title?: string }[]) => [...xs].sort((x, y) => x.dayNo - y.dayNo).map((x) => ({ dayNo: x.dayNo, title: x.title ?? "" }));
  if (source.kind === "rev") {
    const q = quotesOfOwner(d.quotes, own).find((x) => x.id === source.id);
    if (!q) return { error: "Không tìm thấy bản này" };
    const x = draftFromRev(d, q, tripNow(own, c.r, c.b));
    return {
      title: q.title || `RV${q.revision}`, days: titles(d.quoteDays.filter((x) => x.quoteId === q.id)), services: d.quoteLines.filter((x) => x.quoteId === q.id).length,
      price: eachText(q.pricePerPaxUsd, q), kept: x?.kept.map((l) => l.name) ?? [], nameDays: [],
      trip: x && {
        now: tripLabel({ startDate: x.startDate, pax: x.adults + x.children }), nowPrice: eachText(x.money.pricePerPaxUsd, { ...x, childPct: copyChildPct(q, d.settings), childAirPct: q.childAirPct, pricingMode: q.pricingMode }),
        old: tripLabel({ startDate: q.startDate, pax: q.adults + q.children }), oldPrice: eachText(q.pricePerPaxUsd, q),
      },
    };
  }
  if (source.kind === "tour") {
    const t = await tourDetail(source.id);
    if (!t) return { error: "Không tìm thấy tour" };
    const x = draftFromTour(d, t, info);
    return { title: t.tour.name, days: titles(x.days), services: x.lines.length, price: eachText(x.money.pricePerPaxUsd, info), kept: [], nameDays: [] };
  }
  if (source.kind === "other") {
    const o = await findOther(d, user, own, source.id);
    if (!o) return { error: "Không tìm thấy báo giá này" };
    const x = draftFromOther(d, o.quote, o.same ? undefined : o.request.customerName, info);
    return { title: `${o.same ? "Request" : o.request.customerName} · RV${o.quote.revision}`, days: titles(x.days), services: x.lines.length, price: eachText(x.money.pricePerPaxUsd, info), quoted: eachText(o.quote.pricePerPaxUsd, o.quote), kept: x.kept.map((l) => l.name), nameDays: x.nameDays, nameBlocks: x.nameBlocks };
  }
  return { error: "Nguồn không hợp lệ" };
}

/** Tạo bản mới theo nguồn đã chọn ở popup. Thành công thì chuyển sang màn soạn */
export async function createQuoteFrom(owner: Owner, source: QuoteSource, revName?: string) {
  if (source.kind === "rev") {
    const c = await sourceContext(owner);
    if (c.error !== undefined) return { error: c.error };
    if (!quotesOfOwner(c.d.quotes, c.own).some((x) => x.id === source.id)) return { error: "Không tìm thấy bản này" };
    return createQuote(owner, source.id, undefined, undefined, undefined, revName, source.keepTrip);
  }
  // Request: ghi tour vào Ref package như "Dùng cho request…" ở tour mẫu
  if (source.kind === "tour") return "requestId" in owner ? useTourForRequest(source.id, owner.requestId, revName) : createQuote(owner, undefined, "CATALOG", source.id, undefined, revName);
  return createQuote(owner, undefined, "CATALOG", undefined, source.kind === "blank" ? "blank" : { otherId: source.id }, revName);
}

/** "Dùng cho request…" ở tour mẫu: ghi tour vào Ref package của request + tạo bản báo giá mới dựng từ tour (mở bản đó) */
export async function useTourForRequest(tourId: string, requestId: string, revName?: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  const d = await dbWithCatalog();
  const r = d.requests.find((x) => x.id === requestId);
  if (!r) return { error: "Không tìm thấy request" };
  if (!canEditQuotes(user, r) || r.bookingId) return { error: "Bạn không sửa được báo giá của request này" };
  if (!(await tourDetail(tourId))) return { error: "Không tìm thấy tour" };
  if (r.tourProductId !== tourId) {
    await updateRow((await sql()).query, "request", r.id, { tourProductId: tourId });
    await audit(user.id, "request", r.id, "update", { tourProductId: [r.tourProductId ?? null, tourId], via: "tour mẫu · Dùng cho request" });
  }
  return createQuote({ requestId }, undefined, undefined, tourId, undefined, revName);
}

/** Cảnh báo "Giá bán khác RV chính": cập nhật giá bán theo RV chính (`price`) hoặc giữ (ghi nhật ký, ẩn cảnh báo tới khi số đổi) */
export async function resolvePriceDrift(bookingId: string, price: boolean): Promise<{ error?: string; ok?: boolean; notice?: string }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  const d = await dbWithCatalog();
  const b = d.bookings.find((x) => x.id === bookingId);
  if (!b) return { error: "Không tìm thấy booking" };
  if (!canEditBookingQuotes(user, b) && !can(user, "booking.edit_any")) return { error: "Bạn không có quyền" };
  const lock = saleLock(b);
  if (lock) return { error: lock };
  const q = b.acceptedQuoteId ? d.quotes.find((x) => x.id === b.acceptedQuoteId) : undefined;
  if (!q) return { error: "Booking chưa có RV chính" };
  const p = saleOf(await withQuotes(d, [q.id]), b, q);
  let notice: string[] = [];
  if (price) {
    const res = await txOrError(await sql(), async (tx) => {
      await lockTrip(tx, b);
      notice = await writeSale(tx, b, p, q);
      await notifyOps(tx, b, user, `${user.name} cập nhật giá bán theo RV${q.revision}: ${saleChange(b, { ...b, ...p })}`);
    });
    if ("error" in res) return { error: res.error };
  }
  await auditSale(user.id, b, q, p, price);
  touch();
  return { ok: true, notice: notice.join(". ") || undefined };
}
