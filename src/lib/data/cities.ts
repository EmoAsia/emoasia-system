import "server-only";
import { cache } from "react";
import type { City } from "../domain/city";
import { fromRow } from "./rows";
import { sql } from "./sql";

/** Danh sách thành phố (điểm đến) — cache theo request */
export const citiesData = cache(async (): Promise<City[]> => {
  const s = await sql();
  return (await s.query("SELECT * FROM app.city ORDER BY sort, name_en")).map((x) => { const c = fromRow<City>(x); return { ...c, aliases: c.aliases ?? [] }; });
});

/**
 * Lưu 1 ngày: có điểm đến → nơi nghỉ đêm = tên tiếng Anh của thành phố; chưa chọn → giữ chữ nơi nghỉ cũ. Thành phố không còn → bỏ.
 * `leaving`: ngày cuối không ngủ lại — giữ thành phố (nơi kết thúc), bỏ chữ nơi nghỉ đêm khách thấy.
 */
export function dayCity(x: { cityId?: string | null; overnight?: string; destCityIds?: string[] }, cityById: Map<string, City>, leaving = false) {
  const c = x.cityId ? cityById.get(x.cityId) : undefined;
  // Destinations: chỉ thành phố có thật, không lặp, bỏ Overnight (đã tính sẵn)
  const destCityIds = [...new Set(x.destCityIds ?? [])].filter((id) => cityById.has(id) && id !== c?.id);
  return { cityId: c?.id ?? null, overnight: leaving ? null : c?.nameEn ?? (x.overnight || null), destCityIds };
}
