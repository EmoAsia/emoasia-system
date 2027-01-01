import { effectivePrice } from "@/lib/domain/catalog";
import { cityNorm, type City } from "../domain/city";
import { ROLE_LABEL, TEAM_LABEL } from "../domain/labels";
import { blockRow } from "../domain/program";
import type { TourBlock, TourDay, TourLine, TourProduct } from "../domain/tour";
import { canManageTours, canViewBookingQuotes, canViewCatalog, canViewQuotes, canViewRequests, canViewSuppliers, canViewTours } from "../rbac";
import { quoteHref } from "../trip-nav";
import { quoteTrip } from "../domain/quote-owner";
import { quoteParts } from "../data/repo";
import { ToolError, type ToolCtx } from "./tools";

/**
 * Tool đọc phục vụ ghi (docs/MCP.md "Cầu nối action"): dữ liệu đúng dạng save_quote / save_tour nhận,
 * tìm dịch vụ trong danh mục (id + giá), danh sách id (người dùng, tour, thành phố, NCC, guide…). Kiểm quyền như trang tương ứng.
 */

const link = (c: ToolCtx, path: string) => c.baseUrl.replace(/\/$/, "") + path;
const bySort = <T extends { sort?: number }>(a: T, b: T) => (a.sort ?? 0) - (b.sort ?? 0);

/** Báo giá ở dạng save_quote nhận (giống trình soạn báo giá gửi lên) */
export async function quoteForEdit(c: ToolCtx, quoteId: string) {
  const q = c.d.quotes.find((x) => x.id === quoteId.trim());
  const { r, b } = q ? quoteTrip(c.d, q) : {};
  if (!q || (q.bookingId ? !b || !canViewBookingQuotes(c.user, b) : !r || !canViewQuotes(c.user, r, b))) throw new ToolError(`Không tìm thấy báo giá "${quoteId}" (hoặc bạn không có quyền xem)`);
  const { quoteDays: days, quoteLines, quoteBlocks } = await quoteParts([q.id]);
  const lines = [...quoteLines].sort(bySort), blocks = [...quoteBlocks].sort(bySort);
  return {
    quoteId: q.id,
    revision: q.revision,
    status: q.status,
    editable: q.status === "DRAFT",
    url: link(c, quoteHref(q)),
    hint: "Chỉ thêm / bỏ dịch vụ thì dùng set_quote_services. Sửa phần khác: sửa trong input rồi gọi run_action save_quote { quoteId, input }, gửi lại đủ mọi phần (mảng rỗng = xoá, bỏ hẳn blocks = giữ điều khoản đang có). Mục Bao gồm khách thấy tự suy từ dịch vụ: blocks INCLUDED chỉ cần cho mục khác dịch vụ. unitCost = giá vốn 1 đơn vị (VND) — lấy từ search_catalog; costManual true = giá sửa tay, không đổi theo danh mục; productId null = dòng tự nhập. adults từ 10 tuổi (gồm foc khách miễn phí: tính vốn, không trả tiền), children 4–9 tuổi trả childPct % giá land người lớn, infants dưới 4 tuổi không tính. Tổng / giá bán server tự tính.",
    input: {
      updatedAt: q.updatedAt,
      title: q.title ?? "", startDate: q.startDate ?? "", adults: q.adults, children: q.children, infants: q.infants ?? 0, foc: q.foc ?? 0, childPct: q.childPct ?? null,
      marginLand: q.marginLand, marginFlight: q.marginFlight, marginOverseas: q.marginOverseas, usdRate: q.usdRate,
      singleSupplement: q.singleSupplement ?? null, singleGuests: q.singleGuests ?? 0, note: q.note ?? "",
      introEn: q.introEn ?? "", showPrice: q.showPrice ?? true, validUntil: q.validUntil ?? "",
      pricingMode: q.pricingMode ?? "CATALOG", currency: q.currency ?? "USD",
      depositPercent: q.depositPercent ?? null,
      days: days.map((x) => ({
        dayNo: x.dayNo, title: x.title ?? "", meals: x.meals ?? "", overnight: x.overnight ?? "", cityId: x.cityId ?? null, destCityIds: x.destCityIds ?? [],
        descriptionEn: x.descriptionEn ?? "", imageUrl: x.imageUrl ?? "",
      })),
      lines: lines.map((l, i) => ({
        dayNo: l.dayNo ?? null, sort: i, productId: l.productId ?? null, category: l.category, name: l.name, unit: l.unit,
        unitCost: l.unitCost, costManual: !!l.costManual, quantity: l.quantity, times: l.times, perPax: l.perPax ?? null, km: l.km ?? null, note: l.note ?? "",
      })),
      blocks: blocks.map((x, i) => blockRow(x, i)),
      priceLines: (q.priceLines ?? []).map((l) => ({ ...l, label: l.label ?? "" })),
      paxTiers: (q.paxTiers ?? []).map((t) => ({ pax: t.pax, price: t.price, auto: !!t.auto })),
    },
  };
}

/** Nội dung báo giá ở dạng save_quote nhận */
export type QuoteEditInput = Awaited<ReturnType<typeof quoteForEdit>>["input"];

/** Tour mẫu ở dạng save_tour nhận */
export function tourForEdit(c: ToolCtx, t: { tour: TourProduct; days: TourDay[]; lines: TourLine[]; blocks: TourBlock[] } | undefined, tourId: string) {
  if (!canViewTours(c.user) || !t) throw new ToolError(`Không tìm thấy tour "${tourId}" (hoặc bạn không có quyền xem)`);
  return {
    tourId: t.tour.id,
    editable: canManageTours(c.user),
    url: link(c, `/tours/${t.tour.id}`),
    hint: "Sửa trong input rồi gọi run_action save_tour { tourId, input }. quantity / times null = app tự tính theo số khách khi tạo báo giá.",
    input: {
      updatedAt: t.tour.updatedAt ?? "",
      code: t.tour.code ?? "", name: t.tour.name, durationDays: t.tour.durationDays, regions: t.tour.regions ?? [],
      introEn: t.tour.introEn ?? "", note: t.tour.note ?? "", active: t.tour.active,
      days: [...t.days].sort((a, z) => a.dayNo - z.dayNo).map((x) => ({
        dayNo: x.dayNo, title: x.title ?? "", meals: x.meals ?? "", overnight: x.overnight ?? "", cityId: x.cityId ?? null, destCityIds: x.destCityIds ?? [],
        descriptionEn: x.descriptionEn ?? "", imageUrl: x.imageUrl ?? "",
      })),
      lines: [...t.lines].sort(bySort).map((l, i) => ({
        dayNo: l.dayNo ?? null, sort: i, productId: l.productId ?? null, category: l.category, name: l.name, unit: l.unit,
        unitCost: l.unitCost, quantity: l.quantity ?? null, times: l.times ?? null, perPax: l.perPax ?? null, km: l.km ?? null, note: l.note ?? "",
      })),
      blocks: [...t.blocks].sort(bySort).map((x, i) => blockRow(x, i)),
    },
  };
}

const words = (s: string) => cityNorm(s).split(" ").filter(Boolean);
/** Đủ mọi từ, không cần đúng thứ tự, không phân biệt dấu */
export const matchesAll = (query: string, ...texts: (string | null | undefined)[]) => {
  const hay = cityNorm(texts.filter(Boolean).join(" "));
  const ws = words(query);
  return ws.length > 0 && ws.every((w) => hay.includes(w));
};

export interface SearchCatalogArgs {
  query?: string;
  category?: string;
  cityCode?: string;
  limit?: number;
}

/** Dịch vụ trong danh mục + giá chuẩn còn hiệu lực (để soạn báo giá / tour) */
export function searchCatalog(c: ToolCtx, cities: City[], a: SearchCatalogArgs) {
  if (!canViewCatalog(c.user)) throw new ToolError("Bạn không có quyền xem danh mục");
  const k = a.query?.trim().toLowerCase();
  const city = a.cityCode ? cities.find((x) => x.code.toLowerCase() === a.cityCode!.trim().toLowerCase()) : undefined;
  if (a.cityCode && !city) throw new ToolError(`Không có thành phố mã "${a.cityCode}" — xem list_items kind=cities`);
  const rows = c.d.products.filter(
    (p) =>
      p.active &&
      (!a.category || p.category === a.category) &&
      (!city || (p.cityIds ?? []).includes(city.id)) &&
      (!k || matchesAll(k, p.name, p.nameEn, p.code, p.serviceCode, p.optionLabel)),
  );
  const n = Math.min(Math.max(a.limit ?? 30, 1), 100);
  const supplierName = (id?: string) => (id ? c.d.suppliers.find((s) => s.id === id)?.name ?? null : null);
  const cityCode = new Map(cities.map((x) => [x.id, x.code]));
  return {
    total: rows.length,
    shown: Math.min(n, rows.length),
    results: rows.slice(0, n).map((p) => ({
      productId: p.id, code: p.code ?? null, name: p.name, option: p.optionLabel ?? null, category: p.category, unit: p.unit,
      // Giá 1 đơn vị dùng cho mấy khách (cabin, thuyền): số lượng = khách ÷ perPax làm tròn lên, gửi kèm perPax ở dòng báo giá
      perPax: p.perPax ?? null, ...(p.perPaxUnclear ? { perPaxUnclear: true } : {}),
      region: p.region ?? null, cities: (p.cityIds ?? []).map((id) => cityCode.get(id)).filter(Boolean), supplier: supplierName(p.supplierId),
      km: p.km ?? null, vehicleSeats: p.vehicleSeats ?? null,
      // Hết giá: giá cũ mà màn báo giá đang dùng
      ...(() => {
        const own = c.d.productPrices.filter((x) => x.productId === p.id && !x.supplierId);
        const old = own.some((x) => x.validTo >= c.today) ? undefined : effectivePrice(own, p.unit, c.today, undefined, { oldPct: c.d.settings.oldPricePct });
        return old ? { oldPrice: { fromYear: old.oldYear, cost: old.cost, currency: old.currency ?? "VND", season: old.season } } : {};
      })(),
      prices: c.d.productPrices
        .filter((x) => x.productId === p.id && !x.supplierId && x.validTo >= c.today)
        .map((x) => ({ priceId: x.id, season: x.season, validFrom: x.validFrom, validTo: x.validTo, dayType: x.dayType, minPax: x.minPax ?? null, maxPax: x.maxPax ?? null, cost: x.cost, currency: x.currency ?? "VND" })),
    })),
  };
}

export const LIST_KINDS = ["staff", "tours", "cities", "suppliers", "resources", "content_blocks", "templates"] as const;
export type ListKind = (typeof LIST_KINDS)[number];

/** Danh sách id để điền tham số action (người phụ trách, tour, thành phố, NCC, guide / tài xế, đoạn nội dung, mẫu tin) */
export function listItems(c: ToolCtx, x: { tours: TourProduct[]; cities: City[] }, kind: ListKind, query?: string) {
  const k = query?.trim().toLowerCase();
  const hit = (...xs: (string | undefined)[]) => !k || xs.some((v) => v?.toLowerCase().includes(k));
  const no = () => {
    throw new ToolError("Bạn không có quyền xem danh sách này");
  };
  switch (kind) {
    case "staff":
      return c.d.users.filter((u) => u.active && hit(u.name, u.nickname)).map((u) => ({ id: u.id, name: u.name, nickname: u.nickname ?? null, role: ROLE_LABEL[u.role], teams: (u.teams ?? []).map((t) => TEAM_LABEL[t]) }));
    case "tours":
      if (!canViewTours(c.user)) no();
      return x.tours.filter((t) => hit(t.name, t.code)).map((t) => ({ id: t.id, code: t.code ?? null, name: t.name, days: t.durationDays, active: t.active }));
    case "cities":
      return x.cities.filter((t) => hit(t.code, t.nameEn, t.nameVi, ...t.aliases)).map((t) => ({ id: t.id, code: t.code, nameEn: t.nameEn, nameVi: t.nameVi, region: t.region ?? null, active: t.active }));
    case "suppliers":
      if (!canViewSuppliers(c.user)) no();
      return c.d.suppliers.filter((s) => hit(s.name, s.code)).map((s) => ({ id: s.id, code: s.code, name: s.name, types: s.types ?? [], status: s.status ?? null }));
    case "resources":
      if (!canViewCatalog(c.user)) no();
      return c.d.resources.filter((r) => hit(r.name)).map((r) => ({ id: r.id, kind: r.kind, name: r.name, region: r.region ?? null, languages: r.languages ?? null, active: r.active }));
    case "content_blocks":
      if (!canViewCatalog(c.user)) no();
      return c.d.contentBlocks.filter((b) => hit(b.title)).map((b) => ({ id: b.id, kind: b.kind, title: b.title, isDefault: !!b.isDefault, active: b.active }));
    case "templates":
      if (!canViewRequests(c.user)) no();
      return c.d.messageTemplates.filter((t) => hit(t.name)).map((t) => ({ id: t.id, name: t.name, stage: t.stage ?? null, active: t.active, body: t.body }));
  }
}
