/**
 * Kiểm tra báo giá trước khi gửi khách + so tên tour với số ngày.
 * Lỗi chặn (errors) phải sửa mới gửi được — giống điều kiện ở sendQuote (actions/quotes.ts).
 */

/** Số ngày ghi trong tên tour: "7D Northern…", "7D6N …", "7 Days …", "7-day …", "6N5Đ …" → 7 / 7 / 7 / 7 / 6 */
export function titleDays(title: string | undefined): number | null {
  const t = (title ?? "").trim();
  if (!t) return null;
  const m =
    t.match(/\b(\d{1,2})\s*D\s*\d{1,2}\s*N\b/i) ??
    t.match(/(?:^|[^\p{L}\d])(\d{1,2})\s*N\s*\d{1,2}\s*Đ/iu) ??
    t.match(/\b(\d{1,2})[\s-]*(?:days?|D)\b/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 60 ? n : null;
}

/** Sửa số ngày trong tên tour cho khớp (đêm = ngày − 1 nếu tên có ghi đêm) */
export function fixTitleDays(title: string, days: number): string {
  const nights = Math.max(0, days - 1);
  if (/\b\d{1,2}\s*D\s*\d{1,2}\s*N\b/i.test(title)) return title.replace(/\b(\d{1,2})(\s*D\s*)(\d{1,2})(\s*N)\b/i, `${days}$2${nights}$4`);
  if (/(?:^|[^\p{L}\d])\d{1,2}\s*N\s*\d{1,2}\s*Đ/iu.test(title)) return title.replace(/(\d{1,2})(\s*N\s*)(\d{1,2})(\s*Đ)/iu, `${days}$2${nights}$4`);
  return title.replace(/\b(\d{1,2})([\s-]*(?:days?|D)\b)/i, (_, _n: string, rest: string) => {
    // "1 Day" ↔ "7 Days": giữ đúng số nhiều; "5-day tour" là tính từ nên giữ số ít
    const r = /^\s*days?$/i.test(rest) ? rest.replace(/days?$/i, (w) => (days === 1 ? w.replace(/s$/i, "") : /s$/i.test(w) ? w : `${w}s`)) : rest;
    return `${days}${r}`;
  });
}

/** Tên tour ghi số ngày khác số ngày của lịch trình → câu cảnh báo */
export function titleDaysWarning(title: string | undefined, days: number): string | null {
  const n = titleDays(title);
  return n !== null && n !== days ? `Tên tour ghi ${n} ngày nhưng lịch trình có ${days} ngày` : null;
}

export interface SendCheckInput {
  manual: boolean;
  /** Số dòng dịch vụ (từ danh mục) */
  lineCount: number;
  /** Số dòng giá tay có giá > 0 */
  pricedLines: number;
  startDate?: string;
  /** Giá / khách đang tính (VND) — 0 = chưa có giá */
  pricePerPax: number;
  /** Itinerary là link ngoài nhưng chưa nhập link */
  missingItineraryLink?: boolean;
}

/** Lỗi chặn gửi khách */
export function sendErrors(i: SendCheckInput): string[] {
  const e: string[] = [];
  if (i.manual) {
    if (i.pricedLines === 0) e.push("Bảng giá chưa có dòng nào có giá");
  } else if (i.lineCount === 0) e.push("Chưa có dịch vụ nào");
  else if (!(i.pricePerPax > 0)) e.push("Giá / khách đang là 0");
  if (!i.startDate) e.push("Chưa có ngày đến");
  if (i.missingItineraryLink) e.push("Chưa có link itinerary");
  return e;
}
