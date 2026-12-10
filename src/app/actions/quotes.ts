"use server";

import { revalidatePath } from "next/cache";
import { quoteUrl, requestUrl } from "@/lib/trip-nav";
import { QUOTES_DISABLED, quotesOn } from "@/lib/data/features";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, db, getRequest } from "@/lib/data/repo";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { citiesData, dayCity } from "@/lib/data/cities";
import { PRODUCT_CATEGORIES, UNITS } from "@/lib/domain/catalog";
import { BLOCK_KINDS, blocksForQuote, newShareToken } from "@/lib/domain/program";
import { randomBytes } from "node:crypto";
import { followUpAfterQuote, todayISO } from "@/lib/domain/dates";
import { QUOTE_ROUNDINGS, dayDate, defaultMargins, quoteTotals, type Quote } from "@/lib/domain/quote";
import { catalogTier, cleanTiers, MAX_TIERS } from "@/lib/domain/quote-tiers";
import { priceFor, type ProductPrice } from "@/lib/domain/catalog";
import { groupProducts, kmCost } from "@/lib/domain/quote-auto";
import { quoteFromTour, singleSupplementCost, singleSupplementSell } from "@/lib/domain/tour";
import { tourDetail } from "@/lib/data/tours";
import { addDays } from "@/lib/domain/dates";
import { minMarginFor } from "@/lib/domain/finance";
import { PRICE_LINE_CATEGORIES, PRICE_PER, PRICING_MODES, QUOTE_CURRENCIES, manualTotals, type PricingMode } from "@/lib/domain/quote-price";
import type { Lead, User } from "@/lib/domain/types";
import { canEditQuotes } from "@/lib/rbac";
import { notifyOps } from "@/lib/data/trip-notify";
import { requireUser } from "@/lib/session";

const touch = () => revalidatePath("/", "layout");

async function loadQuote(id: string) {
  const user = await requireUser();
  const d = await db();
  const q = d.quotes.find((x) => x.id === id);
  const r = q ? d.requests.find((x) => x.id === q.requestId) : undefined;
  return { user, d, q, r };
}

function guard(user: User, r: Lead | undefined, q?: Quote): string | null {
  if (!r) return "Không tìm thấy request";
  if (!canEditQuotes(user, r)) return "Bạn không có quyền sửa báo giá của request này";
  if (q && q.status !== "DRAFT") return "Báo giá đã gửi khách nên đã khoá — tạo bản RV mới để sửa";
  return null;
}

/**
 * Tạo báo giá mới cho request: bản đầu (RV1) lấy thông tin từ request;
 * các bản sau chép toàn bộ ngày + dịch vụ + bảng giá tay từ bản `fromId` (hoặc bản mới nhất).
 * `mode` (khi tạo mới, không chép): cách tính giá — từ danh mục hoặc giá tay.
 */
export async function createQuote(requestId: string, fromId?: string, mode?: PricingMode) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  const r = await getRequest(requestId);
  const err = guard(user, r);
  if (err) return { error: err };
  const d = await db();
  const existing = d.quotes.filter((x) => x.requestId === requestId);
  const src = fromId ? existing.find((x) => x.id === fromId) : existing.at(-1);
  const revision = Math.max(0, ...existing.map((x) => x.revision)) + 1;
  const tourSrc = !src && r!.tourProductId ? await tourDetail(r!.tourProductId) : undefined;
  const groupIndex = new Map(groupProducts(d.products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const s = await sql();
  await s.tx(async (q) => {
    if (src) {
      const {
        id: _id, createdAt: _c, updatedAt: _u, sentAt: _s, status: _st, revision: _r, shareToken: _t, viewCount: _v, firstViewedAt: _f, lastViewedAt: _l, validUntil: _vu,
        customerConfirmedAt: _cc, customerConfirmName: _cn, customerConfirmNote: _cnn, ...rest
      } = src;
      // Bản mới chưa gửi → chưa có xác nhận của khách (xác nhận thuộc về bản cũ)
      // Mảng cho cột jsonb phải JSON.stringify
      // Chọn cách tính giá khi tạo RV mới → đổi cách tính, giữ nguyên ngày / dịch vụ / bảng giá đã có
      const pricingMode = mode ?? rest.pricingMode ?? "CATALOG";
      const pax = Math.max(1, rest.adults + rest.children);
      const priceLines = rest.priceLines?.length ? rest.priceLines : pricingMode === "MANUAL" ? [{ category: "LAND_VN", label: "", price: 0, per: "PAX", quantity: pax }] : [];
      const nid = await insertRow(q, "quote", { ...rest, pricingMode, priceLines: JSON.stringify(priceLines), paxTiers: JSON.stringify(rest.paxTiers ?? []), revision, status: "DRAFT", createdById: user.id });
      await insertMany(q, "quote_block", d.quoteBlocks.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid })));
      await insertMany(q, "quote_day", d.quoteDays.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid })));
      await insertMany(q, "quote_line", d.quoteLines.filter((x) => x.quoteId === src.id).map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, quoteId: nid, dayNo: x.dayNo ?? null, perPax: x.perPax ?? null, km: x.km ?? null })));
      return nid;
    }
    const pax = Math.max(1, r!.pax ?? 2);
    const rooms = Math.max(1, Math.ceil(pax / 2));
    // Request đã chọn tour / chương trình mẫu → chép lịch trình, nội dung, dịch vụ (snapshot, giá theo ngày đến + số khách)
    const tour = tourSrc?.tour;
    const draft = tourSrc
      ? quoteFromTour(tourSrc.tour, tourSrc.days, tourSrc.lines, tourSrc.blocks, {
          pax, rooms,
          priceOf: (pid, unit, dayNo) => {
            const date = r!.travelStart ? (dayNo ? addDays(r!.travelStart, dayNo - 1) : r!.travelStart) : undefined;
            return date ? priceFor(d.productPrices.filter((x) => x.productId === pid), unit, date, pax)?.cost : undefined;
          },
          groupOf: (pid) => groupIndex.get(pid),
          vehicleRules: d.settings.vehicleRules,
        })
      : undefined;
    const days = draft ? draft.days.length : Math.min(60, Math.max(1, r!.days ?? 1));
    const nid = await insertRow(q, "quote", {
      requestId, revision, status: "DRAFT", title: tour?.name || r!.refPackage || undefined,
      startDate: r!.travelStart, adults: pax, children: 0, rooms,
      ...defaultMargins(pax, d.settings), usdRate: d.settings.usdRate, createdById: user.id, rounding: d.settings.quoteRounding ?? "UP",
      pricingMode: mode === "MANUAL" ? "MANUAL" : "CATALOG", currency: "USD",
      priceLines: JSON.stringify(mode === "MANUAL" ? [{ category: "LAND_VN", label: "", price: 0, per: "PAX", quantity: pax }] : []),
      introEn: tour?.introEn, coverImageUrl: tour?.coverImageUrl, sourceTourProductId: tour?.id,
      // Phụ thu phòng đơn gợi ý từ các dòng khách sạn của tour
      singleSupplement: draft ? singleSupplementSell(singleSupplementCost(draft.lines), defaultMargins(pax, d.settings).marginLand, d.settings.quoteRounding) || undefined : undefined,
    });
    if (draft) {
      await insertMany(q, "quote_day", draft.days.map((x) => ({ ...x, quoteId: nid })));
      if (mode !== "MANUAL") await insertMany(q, "quote_line", draft.lines.map((x) => ({ ...x, quoteId: nid, dayNo: x.dayNo ?? null, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null, note: x.note || null })));
    } else await insertMany(q, "quote_day", Array.from({ length: days }, (_, i) => ({ quoteId: nid, dayNo: i + 1 })));
    // Từng loại: tour có đoạn loại đó thì dùng của tour, không có thì lấy đoạn mặc định của thư viện
    const blocks = blocksForQuote(draft?.blocks ?? [], d.contentBlocks);
    await insertMany(q, "quote_block", blocks.map((b) => ({ ...b, quoteId: nid })));
    return nid;
  });
  await audit(user.id, "request", requestId, "quote.create", { revision, from: src?.revision, tour: tourSrc?.tour.id, manual: (src?.pricingMode ?? mode) === "MANUAL" || undefined });
  touch();
  redirect(quoteUrl(r!, revision));
}

const LineSchema = z.object({
  dayNo: z.number().int().min(1).max(60).nullable().optional(),
  sort: z.number().int().min(0).max(10_000),
  productId: z.string().uuid().nullable().optional(),
  category: z.enum(PRODUCT_CATEGORIES),
  name: z.string().trim().min(1).max(300),
  unit: z.enum(UNITS),
  unitCost: z.number().min(0).max(1e12),
  quantity: z.number().min(0).max(100_000),
  times: z.number().min(0).max(1_000),
  note: z.string().max(1000).optional(),
  perPax: z.number().int().min(1).max(500).nullable().optional(),
  km: z.number().positive().max(100_000).nullable().optional(),
});
const DaySchema = z.object({
  dayNo: z.number().int().min(1).max(60),
  title: z.string().max(300).optional(),
  meals: z.string().max(50).optional(),
  overnight: z.string().max(300).optional(),
  cityId: z.string().uuid().nullable().optional(),
  descriptionEn: z.string().max(10_000).optional(),
  route: z.string().max(300).optional(),
  imageUrl: z.string().max(1000).optional(),
});
const BlockSchema = z.object({
  kind: z.enum(BLOCK_KINDS),
  title: z.string().trim().min(1).max(200),
  bodyEn: z.string().trim().min(1).max(10_000),
  sort: z.number().int().min(0).max(10_000),
});
const PriceLineSchema = z.object({
  category: z.enum(PRICE_LINE_CATEGORIES),
  label: z.string().trim().max(300).optional(),
  price: z.number().min(0).max(1e12),
  per: z.enum(PRICE_PER),
  quantity: z.number().min(0).max(10_000),
});
const TierSchema = z.object({ pax: z.number().int().min(1).max(500), price: z.number().min(0).max(1e12), auto: z.boolean().optional() });
const httpUrl = z.string().trim().max(1000).refine((v) => v === "" || /^https:\/\//i.test(v), "Link ảnh phải bắt đầu bằng https://");
const SaveSchema = z.object({
  updatedAt: z.string(),
  title: z.string().max(300).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  adults: z.number().int().min(1).max(500),
  children: z.number().int().min(0).max(500),
  rooms: z.number().int().min(0).max(500),
  marginLand: z.number().min(0).max(90),
  marginFlight: z.number().min(0).max(90),
  marginOverseas: z.number().min(0).max(90),
  usdRate: z.number().min(1).max(1_000_000),
  singleSupplement: z.number().min(0).max(1e10).nullable().optional(),
  note: z.string().max(5000).optional(),
  days: z.array(DaySchema).min(1).max(60),
  lines: z.array(LineSchema).max(500),
  introEn: z.string().max(5000).optional(),
  coverImageUrl: httpUrl.optional(),
  showPrice: z.boolean().optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  blocks: z.array(BlockSchema).max(100).optional(),
  pricingMode: z.enum(PRICING_MODES).optional(),
  currency: z.enum(QUOTE_CURRENCIES).optional(),
  rounding: z.enum(QUOTE_ROUNDINGS).optional(),
  depositPercent: z.number().min(0).max(100).nullable().optional(),
  fxRate: z.number().min(0).max(1_000_000).nullable().optional(),
  priceLines: z.array(PriceLineSchema).max(50).optional(),
  paxTiers: z.array(TierSchema).max(MAX_TIERS + 1).optional(),
});
export type SaveQuoteInput = z.input<typeof SaveSchema>;

/** Lưu toàn bộ báo giá (nháp). Tổng được tính lại ở server. Chặn lưu đè khi có người sửa trước. */
/** quiet: tự lưu khi đang soạn — không làm mới trang (trình soạn không bị dựng lại giữa lúc gõ) */
export async function saveQuote(id: string, input: SaveQuoteInput, opts?: { quiet?: boolean }): Promise<{ error?: string; ok?: boolean; updatedAt?: string }> {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, r, q);
  if (err) return { error: err };
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: `Dữ liệu không hợp lệ: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}` };
  if (p.data.updatedAt !== q.updatedAt) return { error: "Báo giá vừa được người khác lưu. Tải lại trang để xem bản mới nhất." };
  const v = p.data;
  const dayNos = new Set(v.days.map((x) => x.dayNo));
  if (dayNos.size !== v.days.length) return { error: "Trùng số ngày" };
  const lines = v.lines.map((l) => ({ ...l, dayNo: l.dayNo && dayNos.has(l.dayNo) ? l.dayNo : null }));
  const productIds = new Set(d.products.map((x) => x.id));
  for (const l of lines) if (l.productId && !productIds.has(l.productId)) l.productId = null;
  const mode = v.pricingMode ?? q.pricingMode ?? "CATALOG";
  const priceLines = (v.priceLines ?? q.priceLines ?? []).map((l) => ({ ...l, label: l.label || undefined }));
  const currency = v.currency ?? q.currency ?? "USD";
  const rounding = v.rounding ?? q.rounding ?? "UP";
  const fxRate = currency === "USD" || currency === "VND" ? null : v.fxRate === undefined ? q.fxRate ?? null : v.fxRate || null;
  if (mode === "MANUAL" && fxRate === null && currency !== "USD" && currency !== "VND") return { error: `Nhập tỉ giá ${currency} (VND / 1 ${currency})` };
  // Tổng lưu vào quote (danh sách, báo cáo): bản giá tay lấy theo bảng giá, không có giá vốn
  const t = mode === "MANUAL" ? { totalCost: 0, ...manualTotals({ ...v, currency, fxRate }, priceLines) } : quoteTotals({ ...v, rounding }, lines as never);
  // Giá theo cỡ nhóm: bản từ danh mục tính lại các cỡ nhóm "tự tính" theo danh mục ngay lúc lưu (snapshot); giá tay giữ số sales nhập
  const pricesBy = new Map<string, ProductPrice[]>();
  for (const x of d.productPrices) pricesBy.set(x.productId, [...(pricesBy.get(x.productId) ?? []), x]);
  const groupIndex = new Map(groupProducts(d.products).flatMap((g) => g.options.map((o) => [o.product.id, g] as const)));
  const productById = new Map(d.products.map((x) => [x.id, x]));
  const paxTiers = cleanTiers(v.paxTiers ?? q.paxTiers ?? [], v.adults + v.children).map((tier) => {
    if (mode === "MANUAL" || !tier.auto) return { pax: tier.pax, price: tier.price };
    const r = catalogTier({ ...v, rounding }, lines as never, tier.pax, {
      repick: (l, n) => {
        const date = l.dayNo ? dayDate(v.startDate || undefined, l.dayNo) : v.startDate || undefined;
        return date ? kmCost(priceFor(pricesBy.get(l.productId!) ?? [], l.unit, date, n)?.cost, productById.get(l.productId!)?.km, l.km) : undefined;
      },
      minMargin: (n) => minMarginFor(n, d.settings),
      groupOf: (pid) => groupIndex.get(pid),
      vehicleRules: d.settings.vehicleRules,
    });
    return { pax: tier.pax, price: r.landPerPaxUsd, auto: true };
  });
  const cityById = new Map((await citiesData()).map((c) => [c.id, c]));
  const lastDay = Math.max(...v.days.map((x) => x.dayNo));
  const s = await sql();
  const now = new Date().toISOString();
  await s.tx(async (tx) => {
    await updateRow(tx, "quote", id, {
      title: v.title || null, startDate: v.startDate || null, adults: v.adults, children: v.children, rooms: v.rooms,
      marginLand: v.marginLand, marginFlight: v.marginFlight, marginOverseas: v.marginOverseas, usdRate: v.usdRate,
      singleSupplement: v.singleSupplement ?? null, note: v.note || null,
      introEn: v.introEn || null, coverImageUrl: v.coverImageUrl || null, showPrice: v.showPrice ?? true, validUntil: v.validUntil || null,
      totalCost: t.totalCost, totalPrice: t.totalPrice, pricePerPax: t.pricePerPax, pricePerPaxUsd: t.pricePerPaxUsd, updatedAt: now,
      pricingMode: mode, currency, priceLines: JSON.stringify(priceLines), paxTiers: JSON.stringify(paxTiers),
      rounding, fxRate,
      depositPercent: v.depositPercent === undefined ? q.depositPercent ?? null : v.depositPercent,
    });
    await tx("DELETE FROM app.quote_line WHERE quote_id = $1", [id]);
    await tx("DELETE FROM app.quote_day WHERE quote_id = $1", [id]);
    await insertMany(tx, "quote_day", v.days.map((x) => ({
      ...x, quoteId: id, title: x.title || null, meals: x.meals || null, ...dayCity(x, lastDay, cityById), descriptionEn: x.descriptionEn || null,
      route: x.route || null, imageUrl: x.imageUrl && /^https:\/\//i.test(x.imageUrl) ? x.imageUrl : null,
    })));
    if (v.blocks) {
      await tx("DELETE FROM app.quote_block WHERE quote_id = $1", [id]);
      await insertMany(tx, "quote_block", v.blocks.map((b, i) => ({ ...b, sort: i, quoteId: id })));
    }
    await insertMany(tx, "quote_line", lines.map((x, i) => ({ ...x, sort: i, quoteId: id, productId: x.productId ?? null, perPax: x.perPax ?? null, km: x.km ?? null, note: x.note || null })));
  });
  if (!opts?.quiet) touch();
  const fresh = await s.query<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.quote WHERE id = $1`, [id]);
  return { ok: true, updatedAt: fresh[0]?.u };
}

/** Gửi khách: khoá báo giá, ghi ngày gửi báo giá vào request (Mới / Đã liên hệ → Đã gửi báo giá) */
export async function sendQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, d, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, r, q);
  if (err) return { error: err };
  if (q.pricingMode === "MANUAL") {
    if (!(q.priceLines ?? []).some((l) => l.price > 0)) return { error: "Bảng giá chưa có dòng nào có giá" };
  } else if (!d.quoteLines.some((x) => x.quoteId === id)) return { error: "Báo giá chưa có dịch vụ nào" };
  else if (!(q.pricePerPax > 0)) return { error: "Giá / khách đang là 0" };
  if (!q.startDate) return { error: "Chưa có ngày đến" };
  const s = await sql();
  await s.tx(async (tx) => {
    await updateRow(tx, "quote", id, { status: "SENT", sentAt: new Date() });
    const patch: Record<string, unknown> = {};
    if (!r!.quoteSentAt) patch.quoteSentAt = todayISO();
    if (r!.status === "NEW" || r!.status === "CONTACTED") patch.status = "QUOTED";
    // Tự hẹn follow-up sau khi gửi báo giá (giữ lịch đã hẹn nếu còn hạn)
    if (r!.status !== "WON" && r!.status !== "LOST") {
      const next = followUpAfterQuote(r!.nextFollowUpAt, todayISO());
      if (next !== r!.nextFollowUpAt) patch.nextFollowUpAt = next;
    }
    if (Object.keys(patch).length) await updateRow(tx, "request", r!.id, patch);
  });
  await audit(user.id, "request", r!.id, "quote.send", { revision: q.revision, pricePerPax: q.pricePerPax, pricePerPaxUsd: q.pricePerPaxUsd });
  // Đã chốt booking và gửi điều hành mà khách đổi chương trình → điều hành cần đối chiếu lại dịch vụ
  const bk = r!.bookingId ? d.bookings.find((x) => x.id === r!.bookingId) : undefined;
  if (bk && bk.status !== "CANCELLED") await notifyOps(s.query, bk, user, `${user.name} gửi khách chương trình mới RV${q.revision} (sau khi đã chốt) — chưa áp vào phiếu điều tour, chờ khách xác nhận`);
  touch();
  return { ok: true };
}

export async function declineQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  if (!r || !canEditQuotes(user, r)) return { error: "Bạn không có quyền" };
  if (q.status === "ACCEPTED") return { error: "Báo giá đã được khách chốt" };
  await updateRow((await sql()).query, "quote", id, { status: "DECLINED" });
  await audit(user.id, "request", r.id, "quote.decline", { revision: q.revision });
  touch();
  return { ok: true };
}

/** Xoá bản nháp (bản đã gửi khách thì giữ lại làm lịch sử) */
export async function deleteQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  const err = guard(user, r, q);
  if (err) return { error: err };
  await (await sql()).query("DELETE FROM app.quote WHERE id = $1", [id]);
  await audit(user.id, "request", r!.id, "quote.delete", { revision: q.revision });
  touch();
  redirect(requestUrl(r!, "quotes"));
}

/** Bật link chia sẻ chương trình cho khách (mã ngẫu nhiên, không đoán được) */
export async function shareQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  if (!r || !canEditQuotes(user, r)) return { error: "Bạn không có quyền" };
  if (q.shareToken) return { ok: true, token: q.shareToken };
  const token = newShareToken((n) => randomBytes(n));
  await updateRow((await sql()).query, "quote", id, { shareToken: token });
  await audit(user.id, "request", r.id, "quote.share", { revision: q.revision });
  touch();
  return { ok: true, token };
}

/** Tắt link: khách mở link cũ sẽ không xem được nữa */
export async function unshareQuote(id: string) {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const { user, q, r } = await loadQuote(id);
  if (!q) return { error: "Không tìm thấy báo giá" };
  if (!r || !canEditQuotes(user, r)) return { error: "Bạn không có quyền" };
  await updateRow((await sql()).query, "quote", id, { shareToken: null });
  await audit(user.id, "request", r.id, "quote.unshare", { revision: q.revision });
  touch();
  return { ok: true };
}
