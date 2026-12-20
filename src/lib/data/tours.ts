import "server-only";
import { cache } from "react";
import { type TourBlock, type TourDay, type TourLine, type TourProduct } from "../domain/tour";
import { quotesOn } from "./features";
import { fromRow } from "./rows";
import { sql } from "./sql";

export interface ToursData {
  tours: TourProduct[];
  days: TourDay[];
  lines: TourLine[];
  blocks: TourBlock[];
}

const ts = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${c}`;

/** Tour / chương trình mẫu (cache theo request) — tách khỏi db() vì chỉ vài màn hình dùng */
export const toursData = cache(async (): Promise<ToursData> => {
  const s = await sql();
  const [tours, days, lines, blocks] = await Promise.all([
    s.query(`SELECT *, ${ts("created_at")}, ${ts("updated_at")}, ${ts("price_checked_at")} FROM app.tour_product ORDER BY duration_days DESC, name`).then((r) => r.map((x) => fromRow<TourProduct>(x))),
    s.query("SELECT * FROM app.tour_product_day ORDER BY tour_product_id, day_no").then((r) => r.map((x) => fromRow<TourDay>(x))),
    s.query("SELECT * FROM app.tour_product_line ORDER BY tour_product_id, day_no NULLS LAST, sort").then((r) => r.map((x) => fromRow<TourLine>(x))),
    s.query("SELECT * FROM app.tour_product_block ORDER BY tour_product_id, kind, sort").then((r) => r.map((x) => fromRow<TourBlock>(x))),
  ]);
  return { tours, days, lines, blocks };
});

/** 1 tour kèm ngày / dịch vụ / nội dung */
export async function tourDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const d = await toursData();
  const tour = d.tours.find((t) => t.id === id);
  if (!tour) return undefined;
  return {
    tour,
    days: d.days.filter((x) => x.tourProductId === id),
    lines: d.lines.filter((x) => x.tourProductId === id),
    blocks: d.blocks.filter((x) => x.tourProductId === id),
  };
}

/** Danh sách tour cho ô Ref package; undefined khi báo giá đang tắt (form giữ ô chữ như cũ) */
export async function tourOptions() {
  if (!(await quotesOn())) return undefined;
  return (await toursData()).tours.map((t) => ({ id: t.id, name: t.name, code: t.code, durationDays: t.durationDays, active: t.active }));
}

/** Tour mẫu đang dùng (kèm ngày + dịch vụ) — để chèn ngày vào báo giá / tour khác */
export async function tourBlocksData() {
  const d = await toursData();
  return d.tours
    .filter((t) => t.active)
    .map((tour) => ({ tour, days: d.days.filter((x) => x.tourProductId === tour.id), lines: d.lines.filter((x) => x.tourProductId === tour.id), blocks: d.blocks.filter((x) => x.tourProductId === tour.id) }));
}

/** Số tour mẫu đang dùng (màn soạn chỉ cần biết có hay không — nội dung tải sau bằng `loadDayTours`) */
export async function activeTourCount(): Promise<number> {
  const s = await sql();
  const [r] = await s.query<{ n: number }>("SELECT count(*)::int AS n FROM app.tour_product WHERE active");
  return Number(r?.n ?? 0);
}
