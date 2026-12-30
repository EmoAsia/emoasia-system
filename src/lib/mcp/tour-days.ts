import { cityNorm, type City } from "../domain/city";
import type { Product } from "../domain/catalog";
import { daySights } from "../domain/quote-ai";
import { tourDayCount, type TourDay, type TourLine, type TourProduct } from "../domain/tour";
import { canViewTours } from "../rbac";
import { ToolError, type ToolCtx } from "./tools";

/**
 * Tìm và lấy một ngày của tour mẫu (tool MCP `find_tour_days`, `set_quote_services` days[].fromTour).
 * Không có thì AI phải mở trọn từng tour rồi chép tay nội dung — đo 12/2026: 5–8 tour mỗi báo giá.
 */

export interface TourDayData { tours: TourProduct[]; days: TourDay[]; lines: TourLine[] }

const refOfDay = (tourId: string, dayNo: number) => `${tourId.slice(0, 8)}:${dayNo}`;
const MAX = 25;
const same = (d: TourDay) => `${cityNorm(d.title ?? "")}|${cityNorm(d.descriptionEn ?? "")}`;

export function findTourDays(c: ToolCtx, data: TourDayData, cities: City[], a: { query?: string; cityCode?: string; read?: string[] }) {
  if (!canViewTours(c.user)) throw new ToolError("Bạn không có quyền xem tour mẫu");
  // Đọc nguyên văn trước khi chép: tiêu đề có khi không khớp nội dung, tour ghép phải sửa câu chữ cho khách đi riêng
  if (a.read?.length) return { days: a.read.map((ref) => { const d = tourDayByRef(c, data, ref); return { ref, title: d.title ?? "", meals: d.meals ?? "", content: d.descriptionEn ?? "" }; }) };
  const words = [...new Set(cityNorm(a.query ?? "").split(" ").filter((w) => w.length > 1))];
  const city = a.cityCode ? cities.find((x) => x.code.toLowerCase() === a.cityCode!.trim().toLowerCase()) : undefined;
  if (a.cityCode && !city) throw new ToolError(`Không có thành phố mã "${a.cityCode}" — xem list_items kind=cities`);
  if (!words.length && !city) throw new ToolError("Ghi query (điểm tham quan, tuyến) hoặc cityCode");
  const tours = new Map(data.tours.filter((t) => t.active).map((t) => [t.id, t])), cityName = new Map(cities.map((x) => [x.id, x.nameEn]));
  const products = new Map<string, Product>(c.d.products.map((p) => [p.id, p]));
  const key = words.filter((w) => w.length > 3);
  const has = (text: string) => {
    const t = ` ${text} `, solid = text.replace(/ /g, ""), hit = (w: string) => t.includes(` ${w} `) || (w.length > 4 && solid.includes(w));
    // "ha giang" chỉ trùng chữ "ha" với Hạ Long thì không tính
    const n = words.filter(hit).length;
    return key.length && n < 2 && !key.some(hit) ? 0 : n;
  };
  const hits = data.days.flatMap((d) => {
    const t = tours.get(d.tourProductId ?? "");
    if (!t || d.dayNo > tourDayCount(t.durationDays) || (city && d.cityId !== city.id && !d.destCityIds?.includes(city.id))) return [];
    const title = has(cityNorm(d.title ?? "")), all = has(cityNorm(`${d.title ?? ""} ${d.descriptionEn ?? ""}`));
    return words.length && !all ? [] : [{ d, t, title, all }];
  });
  // Ngày có đủ mọi chữ mới là khớp; không ngày nào đủ thì trả ngày khớp nhiều chữ nhất và nói rõ
  const best = Math.max(0, ...hits.map((x) => x.all)), found = hits.filter((x) => x.all === best).sort((x, y) => y.title - x.title || x.t.name.localeCompare(y.t.name) || x.d.dayNo - y.d.dayNo)
    // Cùng một ngày được chép qua nhiều tour mẫu: chỉ trả một
    .filter((x, i, all) => all.findIndex((y) => same(y.d) === same(x.d)) === i);
  return {
    total: found.length,
    columns: "mã ngày | tiêu đề | nơi nghỉ | bữa | tour mẫu | điểm khác trong ngày | dịch vụ của ngày (mã + tên)",
    days: found.slice(0, best < words.length ? 5 : MAX).map(({ d, t }) => [
      refOfDay(t.id, d.dayNo), d.title ?? "", d.cityId ? cityName.get(d.cityId) ?? "" : "không nghỉ đêm", d.meals ?? "", `${t.name} (ngày ${d.dayNo}/${tourDayCount(t.durationDays)})`, daySights(d.title, d.descriptionEn).join("; "),
      data.lines.filter((l) => l.tourProductId === t.id && l.dayNo === d.dayNo).map((l) => (l.productId && products.get(l.productId)?.active ? `${l.productId.slice(0, 8)} ${l.name}` : l.name)).join("; "),
    ].join(" | ")),
    note: !found.length ? "KHÔNG tour mẫu nào có. Tự soạn ngày này rồi báo người dùng đọc lại"
      : best < words.length ? "Không ngày nào có đủ mọi chữ, đây là các ngày gần nhất: kiểm lại trước khi dùng"
      : "Đưa vào báo giá: set_quote_services days [{ dayNo, fromTour: mã ngày }]. Dịch vụ không tự thêm: thêm bằng mã ở cột cuối hoặc price_sheet. Tour ghép dùng cho khách đi riêng thì sửa câu chữ và đổi dịch vụ",
  };
}

/** Mã ngày → ngày của tour mẫu */
export function tourDayByRef(c: ToolCtx, data: TourDayData, ref: string): TourDay {
  if (!canViewTours(c.user)) throw new ToolError("Bạn không có quyền xem tour mẫu");
  const [id, no] = ref.trim().toLowerCase().split(":");
  const d = id?.length === 8 ? data.days.find((x) => x.tourProductId?.startsWith(id) && x.dayNo === Number(no)) : undefined;
  if (!d) throw new ToolError(`Không có ngày tour mẫu mã "${ref}" — lấy mã ở find_tour_days`);
  return d;
}
