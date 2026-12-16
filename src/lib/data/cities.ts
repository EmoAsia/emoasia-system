import "server-only";
import { cache } from "react";
import { overnightOf, type City } from "../domain/city";
import { fromRow } from "./rows";
import { sql } from "./sql";

/** Danh sách thành phố (điểm đến) — cache theo request */
export const citiesData = cache(async (): Promise<City[]> => {
  const s = await sql();
  return (await s.query("SELECT * FROM app.city ORDER BY sort, name_en")).map((x) => { const c = fromRow<City>(x); return { ...c, aliases: c.aliases ?? [] }; });
});

/**
 * Lưu 1 ngày: có điểm đến → nơi nghỉ đêm = tên tiếng Anh của thành phố (ngày cuối không nghỉ đêm);
 * chưa chọn → giữ chữ nơi nghỉ cũ. Thành phố không còn → bỏ.
 */
export function dayCity(x: { dayNo: number; cityId?: string | null; overnight?: string; destCityIds?: string[] }, lastDay: number, cityById: Map<string, City>) {
  const c = x.cityId ? cityById.get(x.cityId) : undefined;
  // Destinations: chỉ thành phố có thật, không lặp, bỏ Overnight (đã tính sẵn)
  // Ngày cuối không có Overnight: thành phố của ô đó thành Destinations
  if (c && x.dayNo >= lastDay) {
    return { cityId: null, overnight: null, destCityIds: [...new Set([...(x.destCityIds ?? []), c.id])].filter((id) => cityById.has(id)) };
  }
  const destCityIds = [...new Set(x.destCityIds ?? [])].filter((id) => cityById.has(id) && id !== c?.id);
  if (c) return { cityId: c.id, overnight: overnightOf(c, x.dayNo, lastDay) ?? null, destCityIds };
  return { cityId: null, overnight: x.overnight || null, destCityIds };
}
