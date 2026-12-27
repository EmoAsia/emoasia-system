import { PRODUCT_CATEGORY_LABEL, type ProductCategory, type Unit } from "./catalog";
import { isNightly, runs, tripNights } from "./tick-grid";

/**
 * Nút "Dùng AI" ở tab Tính giá: AI đọc chương trình đang có và chọn dịch vụ trong danh mục (đã lọc theo thành phố) cho từng ngày.
 * Không đụng chương trình. AI chỉ trả mã dịch vụ + ngày; lý do / mục thiếu chỉ hiện trong hộp duyệt, không lưu vào báo giá.
 * Số lượng, giá: màn soạn tính như khi sales tự tick. Hàm thuần, test ở tests/service-suggest.test.ts.
 */

export interface SuggestDay { dayNo: number; title?: string; city?: string; dest?: string[]; meals?: string; content?: string }
export interface SuggestProduct { id: string; category: ProductCategory; name: string; cities?: string[] }

/** Bản AI trả về (chưa kiểm) */
export interface RawServicePlan {
  services: { product: string; days: number[]; reason: string | null }[];
  missing: { day: number | null; item: string }[];
}

export interface ServicePick { productId: string; days: number[]; reason?: string }
export interface MissingItem { day?: number; item: string }

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Chữ gửi AI: chương trình từng ngày, dịch vụ đã chọn, danh mục rút gọn (mã ngắn P1, P2… theo thứ tự ưu tiên của sheet) */
export function serviceAiInput(o: {
  adults: number;
  children: number;
  days: SuggestDay[];
  current: { dayNo: number | null; name: string }[];
  catalog: SuggestProduct[];
}): { text: string; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const catalog = o.catalog.map((p, i) => {
    refs.set(`P${i + 1}`, p.id);
    return `P${i + 1} | ${PRODUCT_CATEGORY_LABEL[p.category] ?? p.category} | ${clip(p.name, 120)}${p.cities?.length ? ` | ${p.cities.join(", ")}` : ""}`;
  });
  const days = o.days.map((d) => [
    `Day ${d.dayNo}: ${clip(d.title, 160) || "(no title)"}`,
    d.city ? `  Overnight: ${d.city}` : "  Overnight: (none — last day or not set)",
    d.dest?.length ? `  Visits: ${d.dest.join(", ")}` : "",
    d.meals ? `  Meals: ${d.meals}` : "",
    d.content ? `  Content: ${clip(d.content, 700)}` : "",
  ].filter(Boolean).join("\n"));
  const current = o.current.map((l) => `${l.dayNo ? `Day ${l.dayNo}` : "Whole trip"}: ${clip(l.name, 120)}`);
  const text = [
    `Travellers: ${o.adults} adults, ${o.children} children`,
    "",
    "<program>",
    days.join("\n"),
    "</program>",
    "",
    "<already_selected>",
    current.join("\n") || "(none)",
    "</already_selected>",
    "",
    "<catalog>",
    catalog.join("\n") || "(empty)",
    "</catalog>",
  ].join("\n");
  return { text, refs };
}

/** Kế hoạch AI → mã thật, ngày hợp lệ (trống = cả tour), gộp dịch vụ lặp, bỏ mục thiếu rỗng */
export function readServicePlan(raw: RawServicePlan, refs: Map<string, string>, nDays: number): { picks: ServicePick[]; missing: MissingItem[] } {
  const by = new Map<string, ServicePick>();
  for (const s of raw.services ?? []) {
    const id = refs.get(s.product?.trim());
    if (!id) continue;
    const days = [...new Set((s.days ?? []).filter((d) => Number.isInteger(d) && d >= 1 && d <= nDays))].sort((a, b) => a - b);
    if ((s.days ?? []).length && !days.length) continue; // chỉ toàn ngày sai
    const cur = by.get(id);
    if (cur) {
      cur.days = cur.days.length && days.length ? [...new Set([...cur.days, ...days])].sort((a, b) => a - b) : [];
      continue;
    }
    const reason = clip(s.reason ?? undefined, 160);
    by.set(id, { productId: id, days, ...(reason ? { reason } : {}) });
  }
  const missing = (raw.missing ?? [])
    .map((m) => ({ day: m.day && m.day >= 1 && m.day <= nDays ? m.day : undefined, item: clip(m.item, 160) }))
    .filter((m) => m.item)
    .slice(0, 30)
    .map((m) => (m.day ? m : { item: m.item }));
  return { picks: [...by.values()], missing };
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
