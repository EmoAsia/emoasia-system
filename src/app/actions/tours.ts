"use server";

import { CHANNELS } from "@/lib/domain/channel";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { cleanDayImages } from "@/lib/domain/program";
import { audit, dbWithCatalog, quoteParts } from "@/lib/data/repo";
import { quoteTrip } from "@/lib/domain/quote-owner";
import { QUOTES_DISABLED, quotesOn } from "@/lib/data/features";
import { insertMany, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { citiesData, dayCity } from "@/lib/data/cities";
import { toursData } from "@/lib/data/tours";
import { PRODUCT_CATEGORIES, REGIONS, UNITS } from "@/lib/domain/catalog";
import { BLOCK_KIND_LABEL, blockRow, blocksForQuote, sleepsLastNight } from "@/lib/domain/program";
import { mentionsName, stripGreeting } from "@/lib/domain/quote-source";
import { ProgramBlockSchema } from "@/lib/domain/program-input";
import { autoCtx } from "@/lib/domain/quote-auto";
import { mealsText } from "@/lib/domain/tick-grid";
import { NEW_TOUR_NAME, normRegions, regionsOfLines, tourLinesFromQuote, tourMissing } from "@/lib/domain/tour";
import { canEditBookingQuotes, canEditQuotes, canManageTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

const STALE = "Tour vừa được người khác lưu. Tải lại trang để xem bản mới nhất.";
const touch = () => revalidatePath("/", "layout");

const LineSchema = z.object({
  dayNo: z.number().int().min(1).max(60).nullable().optional(),
  sort: z.number().int().min(0).max(10_000),
  productId: z.string().uuid().nullable().optional(),
  category: z.enum(PRODUCT_CATEGORIES),
  name: z.string().trim().min(1, "Dịch vụ chưa có tên").max(300),
  unit: z.enum(UNITS),
  unitCost: z.number().min(0).max(1e12),
  quantity: z.number().min(0).max(100_000).nullable().optional(),
  times: z.number().min(0).max(1_000).nullable().optional(),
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
const SaveSchema = z.object({
  updatedAt: z.string(),
  code: z.string().trim().max(50).optional(),
  /** Trống (đang xoá để gõ lại) → giữ tên cũ */
  name: z.string().trim().max(300),
  durationDays: z.number().min(0.5).max(60).refine((v) => Number.isInteger(v * 2), "Số ngày là số nguyên hoặc ½"),
  regions: z.array(z.enum(REGIONS)).max(REGIONS.length).optional(),
  introEn: z.string().max(5000).optional(),
  note: z.string().max(5000).optional(),
  active: z.boolean(),
  seasonNote: z.string().trim().max(300).optional(),
  tags: z.string().trim().max(500).optional(),
  channels: z.array(z.enum(CHANNELS)).min(1, "Chọn ít nhất 1 kênh bán").optional(),
  /** Vừa bấm "Cập nhật giá" → ghi ngày kiểm giá */
  pricesChecked: z.boolean().optional(),
  days: z.array(DaySchema).min(1).max(60),
  lines: z.array(LineSchema).max(500),
  blocks: z.array(ProgramBlockSchema).max(100),
});
export type SaveTourInput = z.input<typeof SaveSchema>;

async function guard() {
  if (!(await quotesOn())) return { error: QUOTES_DISABLED };
  const user = await requireUser();
  if (!canManageTours(user)) return { error: "Bạn không có quyền sửa tour / chương trình mẫu" };
  return { user };
}

/** Tạo tour trống rồi mở trang sửa; chưa hiện cho sales tới khi bấm Đưa vào dùng */
export async function createTour() {
  const g = await guard();
  if ("error" in g) return g;
  const d = await dbWithCatalog();
  const s = await sql();
  const id = await s.tx(async (q) => {
    const nid = await insertRow(q, "tour_product", { name: NEW_TOUR_NAME, durationDays: 1, active: false, createdById: g.user.id });
    await insertRow(q, "tour_product_day", { tourProductId: nid, dayNo: 1 });
    // Chép sẵn các đoạn mặc định của thư viện (Không bao gồm / Chuẩn bị / Chính sách) như báo giá mới; Bao gồm tự suy từ dịch vụ
    await insertMany(q, "tour_product_block", blocksForQuote([], d.contentBlocks).map((b) => ({ ...b, tourProductId: nid })));
    return nid;
  });
  await audit(g.user.id, "tour_product", id, "create", {});
  touch();
  redirect(`/tours/${id}`);
}

/** Lưu toàn bộ tour. Chặn lưu đè khi người khác vừa lưu. */
/** quiet: tự lưu khi đang soạn — không làm mới trang */
export async function saveTour(id: string, input: SaveTourInput, opts?: { quiet?: boolean }): Promise<{ error?: string; stale?: boolean; ok?: boolean; updatedAt?: string }> {
  const g = await guard();
  if ("error" in g) return g;
  const p = SaveSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const t = (await toursData()).tours.find((x) => x.id === id);
  if (!t) return { error: "Không tìm thấy tour" };
  if (p.data.updatedAt !== t.updatedAt) return { error: STALE, stale: true };
  const v = { ...p.data, name: p.data.name || t.name };
  const missing = v.active && !t.active ? tourMissing(v) : [];
  if (missing.length) return { error: `Chưa đưa vào dùng được, còn thiếu: ${missing.join(", ")}` };
  const code = v.code || null;
  if (code && (await toursData()).tours.some((x) => x.id !== id && x.code?.toLowerCase() === code.toLowerCase())) return { error: `Mã "${code}" đã dùng cho tour khác` };
  const dayNos = new Set(v.days.map((x) => x.dayNo));
  if (dayNos.size !== v.days.length) return { error: "Trùng số ngày" };
  const d = await dbWithCatalog();
  const productIds = new Set(d.products.map((x) => x.id));
  const cityById = new Map((await citiesData()).map((c) => [c.id, c]));
  const s = await sql();
  const now = new Date().toISOString();
  const lastDay = Math.max(...dayNos), lateStay = sleepsLastNight(lastDay, v.lines.map((l) => ({ ...l, times: l.times ?? 1 })));
  const saved = await s.tx(async (q) => {
    // Kiểm lại mốc khi đã khoá dòng: hai người lưu cùng lúc thì cả hai đều qua được lần kiểm ở trên
    const [cur] = await q<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.tour_product WHERE id = $1 FOR UPDATE`, [id]);
    if (cur?.u !== v.updatedAt) return false;
    await updateRow(q, "tour_product", id, {
      code, name: v.name, durationDays: v.durationDays, regions: normRegions(v.regions), introEn: v.introEn || null,
      note: v.note || null, active: v.active, updatedAt: now,
      seasonNote: v.seasonNote === undefined ? undefined : v.seasonNote || null, tags: v.tags === undefined ? undefined : v.tags || null, channels: v.channels && CHANNELS.filter((c) => v.channels!.includes(c)),
      ...(v.pricesChecked ? { priceCheckedAt: now } : {}),
    });
    await q("DELETE FROM app.tour_product_day WHERE tour_product_id = $1", [id]);
    await q("DELETE FROM app.tour_product_line WHERE tour_product_id = $1", [id]);
    await q("DELETE FROM app.tour_product_block WHERE tour_product_id = $1", [id]);
    await insertMany(q, "tour_product_day", v.days.map((x) => ({
      ...x, tourProductId: id, title: x.title || null, meals: x.meals || null, ...dayCity(x, cityById, x.dayNo === lastDay && !lateStay),
      descriptionEn: x.descriptionEn || null, imageUrl: cleanDayImages(x.imageUrl),
    })));
    await insertMany(q, "tour_product_line", v.lines.map((x, i) => ({
      ...x, sort: i, tourProductId: id, dayNo: x.dayNo && dayNos.has(x.dayNo) ? x.dayNo : null,
      productId: x.productId && productIds.has(x.productId) ? x.productId : null, quantity: x.quantity ?? null, times: x.times ?? null, perPax: x.perPax ?? null, km: x.km ?? null, note: x.note || null,
    })));
    await insertMany(q, "tour_product_block", v.blocks.map((b, i) => ({ ...blockRow(b, i), tourProductId: id })));
    return true;
  });
  if (!saved) return { error: STALE, stale: true };
  await audit(g.user.id, "tour_product", id, "update", { name: v.name, active: v.active });
  if (!opts?.quiet) touch();
  const fresh = await s.query<{ u: string }>(`SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS u FROM app.tour_product WHERE id = $1`, [id]);
  return { ok: true, updatedAt: fresh[0]?.u };
}

/** Xoá hẳn tour chưa request / báo giá nào dùng (tour đã dùng thì chỉ ngưng dùng, để còn tra lại nguồn) */
export async function deleteTour(id: string): Promise<{ error: string }> {
  const g = await guard();
  if ("error" in g) return { error: g.error! };
  const res = await (await sql()).tx(async (q) => {
    const [t] = await q<{ name: string }>("SELECT name FROM app.tour_product WHERE id = $1 FOR UPDATE", [id]);
    if (!t) return { error: "Không tìm thấy tour" };
    const [u] = await q<{ r: number; q: number }>("SELECT (SELECT count(*)::int FROM app.request WHERE tour_product_id = $1) AS r, (SELECT count(*)::int FROM app.quote WHERE source_tour_product_id = $1) AS q", [id]);
    if (Number(u.r) + Number(u.q) > 0) return { error: `Tour đang được ${u.r} request, ${u.q} báo giá dùng — chỉ ngưng dùng được` };
    await q("DELETE FROM app.tour_product WHERE id = $1", [id]);
    return { name: t.name };
  });
  if ("error" in res) return { error: res.error! };
  await audit(g.user.id, "tour_product", id, "delete", { name: res.name });
  touch();
  redirect("/tours");
}

/** Chép tour (để làm biến thể) */
export async function duplicateTour(id: string) {
  const g = await guard();
  if ("error" in g) return g;
  const all = await toursData();
  const t = all.tours.find((x) => x.id === id);
  if (!t) return { error: "Không tìm thấy tour" };
  const s = await sql();
  const nid = await s.tx(async (q) => {
    const { id: _i, createdAt: _c, updatedAt: _u, code: _code, createdById: _b, ...rest } = t;
    const n = await insertRow(q, "tour_product", { ...rest, name: `${t.name} (bản sao)`, active: false, createdById: g.user.id });
    await insertMany(q, "tour_product_day", all.days.filter((x) => x.tourProductId === id).map(({ id: _x, tourProductId: _t, ...x }) => ({ ...x, tourProductId: n })));
    await insertMany(q, "tour_product_line", all.lines.filter((x) => x.tourProductId === id).map(({ id: _x, tourProductId: _t, ...x }) => ({ ...x, tourProductId: n, dayNo: x.dayNo ?? null, productId: x.productId ?? null, quantity: x.quantity ?? null, times: x.times ?? null, perPax: x.perPax ?? null, km: x.km ?? null })));
    await insertMany(q, "tour_product_block", all.blocks.filter((x) => x.tourProductId === id).map(({ id: _x, tourProductId: _t, ...x }) => ({ ...x, tourProductId: n })));
    return n;
  });
  await audit(g.user.id, "tour_product", nid, "create", { from: id });
  touch();
  redirect(`/tours/${nid}`);
}

/**
 * Lưu báo giá thành tour mới: lịch trình, nội dung, dịch vụ (số lượng đúng số tự tính → để tự tính lại khi dùng).
 * Người soạn được báo giá (và có quyền sửa tour) mới làm được.
 */
export async function saveQuoteAsTour(quoteId: string, name: string) {
  const g = await guard();
  if ("error" in g) return g;
  const d = await dbWithCatalog();
  const qt = d.quotes.find((x) => x.id === quoteId);
  if (!qt) return { error: "Không tìm thấy báo giá" };
  const { r, b } = quoteTrip(d, qt);
  if (qt.bookingId ? !b || !canEditBookingQuotes(g.user, b) : !r || !canEditQuotes(g.user, r)) return { error: "Bạn không có quyền với báo giá này" };
  // Tour mẫu dùng cho mọi khách sau: không mang tên khách của báo giá này
  const customer = b?.customerName ?? r?.customerName;
  const clean = (s?: string) => (mentionsName(s, customer) ? undefined : s);
  const title = name.trim().slice(0, 300) || clean(qt.title) || NEW_TOUR_NAME;
  const { quoteDays: days, quoteLines: lines, quoteBlocks: blocks } = await quoteParts([qt.id]);
  const named = [
    ...days.filter((x) => mentionsName(`${x.title ?? ""} ${x.descriptionEn ?? ""}`, customer)).map((x) => `ngày ${x.dayNo}`),
    ...blocks.filter((x) => mentionsName(`${x.title} ${x.bodyEn}`, customer)).map((x) => `“${x.title || BLOCK_KIND_LABEL[x.kind]}”`),
  ];
  const ctx = autoCtx(qt, days.length, lines, d.settings.vehicleRules);
  // Các miền mà dịch vụ danh mục đi qua
  const regions = regionsOfLines(lines, (pid) => d.products.find((p) => p.id === pid)?.region);
  const s = await sql();
  const nid = await s.tx(async (q) => {
    const n = await insertRow(q, "tour_product", {
      name: title, durationDays: Math.max(1, days.length), regions, introEn: clean(stripGreeting(qt.introEn)) || null,
      note: named.length ? `Còn nhắc tên khách cũ ở ${named.join(", ")} — sửa trước khi đưa vào dùng` : undefined,
      channels: [(b ?? r)?.channel ?? "B2C"], active: false, createdById: g.user.id,
    });
    // Bản itinerary link ngoài có thể chưa có ngày nào
    if (days.length) await insertMany(q, "tour_product_day", days.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, tourProductId: n })));
    else await insertRow(q, "tour_product_day", { tourProductId: n, dayNo: 1 });
    await insertMany(q, "tour_product_line", tourLinesFromQuote(lines, ctx).map((x) => ({ ...x, tourProductId: n, note: x.note || null })));
    await insertMany(q, "tour_product_block", blocks.map(({ id: _i, quoteId: _q, ...x }) => ({ ...x, tourProductId: n })));
    return n;
  });
  await audit(g.user.id, "tour_product", nid, "create", { fromQuote: quoteId });
  touch();
  redirect(`/tours/${nid}`);
}
