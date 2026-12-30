import type { ProductCategory, Unit } from "./catalog";
import type { QuoteLine } from "./quote";
import { isNightly, lineDays, runs, tripNights } from "./tick-grid";

/**
 * Nút "AI tính giá" ở tab Tính giá: chữ gửi AI + gom kết quả thành danh sách duyệt. AI chọn dịch vụ bằng công cụ trên bản nháp tạm
 * (src/lib/ai/quote-services.ts), không đụng chương trình; sales bấm Thêm mới vào báo giá. Hàm thuần, test ở tests/service-suggest.test.ts.
 */

export interface SuggestDay { dayNo: number; title?: string; city?: string; dest?: string[]; meals?: string; content?: string }

/** Dòng AI thêm, đủ để đưa thẳng vào báo giá */
export type SuggestLine = Pick<QuoteLine, "category" | "name" | "unit" | "unitCost" | "quantity" | "times"> & { productId: string | null; dayNo: number | null; perPax: number | null; km: number | null };
/** Một mục trong hộp duyệt: cùng dịch vụ ở nhiều ngày gộp 1 mục */
export interface ServicePick { key: string; name: string; category: ProductCategory; days: number[]; lines: SuggestLine[]; cost: number; noPrice?: boolean }

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Chữ gửi AI: chương trình từng ngày, yêu cầu của khách, dịch vụ sales đã chọn, bảng giá (kết quả `priceSheet`) */
export function serviceAiInput(o: {
  adults: number; children: number; infants: number; startDate?: string;
  days: SuggestDay[]; request?: string;
  current: { dayNo?: number | null; name: string }[];
  sheet: unknown;
}): string {
  const days = o.days.map((d, i) => [
    `Day ${d.dayNo}: ${clip(d.title, 160) || "(no title)"}`,
    d.city && i < o.days.length - 1 ? `Overnight: ${d.city}` : "",
    d.dest?.length ? `Visits: ${d.dest.join(", ")}` : "",
    d.meals ? `Meals: ${d.meals}` : "",
    // 9/10 ngày của tour mẫu dưới 1.900 ký tự; cắt ngắn hơn là mất các điểm tham quan buổi chiều
    d.content ? clip(d.content, 2000) : "",
  ].filter(Boolean).join("\n"));
  const byLine = new Map<string, (number | null)[]>();
  for (const l of o.current) byLine.set(clip(l.name, 120), [...(byLine.get(clip(l.name, 120)) ?? []), l.dayNo ?? null]);
  const current = [...byLine].map(([name, ds]) => `${name}: ${ds.includes(null) ? "whole trip" : `day ${ds.join(", ")}`}`);
  return [
    `<price_sheet>\n${JSON.stringify(o.sheet)}\n</price_sheet>`,
    `<program travellers="${o.adults} adults, ${o.children} children, ${o.infants} infants" arrival="${o.startDate || "not set"}">\n${days.join("\n")}\n</program>`,
    ...(o.request?.trim() ? [`<customer_request>\n${o.request.trim()}\n</customer_request>`] : []),
    `<already_selected>\n${current.join("\n") || "(none)"}\n</already_selected>`,
  ].join("\n");
}

const keyOf = (l: { productId?: string | null; name: string }) => l.productId || `~${l.name}`;

/** Dòng AI thêm so với lúc bấm nút, gom theo dịch vụ, xếp theo ngày. Dòng sales đã có thì bỏ qua, kể cả khi số lượng tự tính đổi theo */
export function pickNewLines(before: { productId?: string | null; name: string; dayNo?: number | null }[], after: SuggestLine[], nDays: number): ServicePick[] {
  const had = new Set(before.map((l) => `${keyOf(l)}|${l.dayNo ?? ""}`)), by = new Map<string, ServicePick>();
  for (const l of after) {
    const key = keyOf(l);
    if (had.has(`${key}|${l.dayNo ?? ""}`)) continue;
    const p = by.get(key) ?? { key, name: l.name, category: l.category, days: [], lines: [], cost: 0 };
    p.lines.push(l);
    p.days = [...new Set([...p.days, ...(l.dayNo ? lineDays(l as Parameters<typeof lineDays>[0], nDays) : [])])].sort((x, y) => x - y);
    p.cost += Math.round(l.quantity * l.times * l.unitCost);
    if (!(l.unitCost > 0)) p.noPrice = true;
    by.set(key, p);
  }
  return [...by.values()].sort((x, y) => (x.days[0] ?? 999) - (y.days[0] ?? 999));
}

/**
 * Dòng cần tạo cho 1 dịch vụ ở các ngày đã chọn — cùng quy tắc với bảng tick (`setRowDays`):
 * khách sạn / tàu theo đêm: mỗi chuỗi đêm liền nhau 1 dòng (times = số đêm); tàu trọn chuyến tính 1 lần ở ngày lên tàu;
 * không chọn ngày = 1 dòng cả tour. `nDays`: số ngày của chương trình — đêm của ngày cuối bị bỏ.
 */
export function linesForDays(p: { category: ProductCategory; unit: Unit; name?: string }, days: number[], nDays?: number): { dayNo: number | null; times?: number }[] {
  const want = [...new Set(days)].sort((a, b) => a - b);
  if (!want.length) return [{ dayNo: null }];
  if (isNightly(p)) {
    // Ngày cuối không có đêm nghỉ: bỏ đêm từ ngày cuối trở đi
    const nights = nDays ? want.filter((d) => d < nDays) : want;
    return runs(nights).map(([a, b]) => ({ dayNo: a, times: b - a + 1 }));
  }
  const trip = tripNights(p);
  const starts = trip ? want.reduce<number[]>((s, d) => (s.length && d <= s[s.length - 1] + trip ? s : [...s, d]), []) : want;
  return starts.map((d) => ({ dayNo: d }));
}
