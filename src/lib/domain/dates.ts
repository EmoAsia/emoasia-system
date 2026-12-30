import type { ISODate } from "./types";

/** "2026-12-08" → "08/12/2026" */
export function fmtDate(d?: ISODate | null): string {
  if (!d) return "";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

/** "2026-12" (khoá tháng) từ ngày ISO */
export function monthOf(d?: ISODate | null): string | undefined {
  return d ? d.slice(0, 7) : undefined;
}

/** "2026-12" → "12/2026" */
export function fmtMonth(m?: string | null): string {
  if (!m) return "";
  const [y, mm] = m.split("-");
  return `${mm}/${y}`;
}

export function toISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Hôm nay theo giờ Việt Nam (UTC+7, không đổi giờ mùa) — server chạy giờ UTC nên không dùng giờ máy: 0h–7h sáng sẽ ra hôm qua */
export function todayISO(now: Date = new Date()): ISODate {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  const [y, m, day] = d.split("-").map(Number);
  return toISODate(new Date(y, m - 1, day + n));
}

/** Số ngày từ a đến b (b - a) */
export function diffDays(a: ISODate, b: ISODate): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function inMonth(d: ISODate | undefined, month: string): boolean {
  return !!d && d.startsWith(month);
}

/** Số ngày mặc định hẹn follow-up sau khi gửi báo giá. Chat Pancake 12/2026: khách im lặng được nhắn lại hôm sau trả lời nhiều hơn hẳn để lâu hoặc không nhắn */
export const FOLLOW_UP_AFTER_QUOTE_DAYS = 1;

/** Lịch follow-up sau khi gửi báo giá: giữ lịch đã hẹn từ hôm nay trở đi, nếu không thì hôm sau */
export function followUpAfterQuote(current: string | undefined | null, today: string): string {
  return current && current >= today ? current : addDays(today, FOLLOW_UP_AFTER_QUOTE_DAYS);
}

/** Ngày (giờ Việt Nam) của mốc thời gian UTC; chuỗi chỉ có ngày thì giữ nguyên. Không cắt 10 ký tự đầu của mốc UTC: việc làm 0h–7h sáng ra hôm trước */
export const vnDay = (ts: string): ISODate => (ts.length > 10 ? todayISO(new Date(ts)) : ts);

const vnParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Thời điểm theo giờ Việt Nam, một kiểu cho mọi màn: "14/12 16:00", khác năm nay thì kèm năm "14/12/2025 16:00" */
export function fmtDateTime(ts: string | Date): string {
  const [day, time] = vnParts.format(new Date(ts)).split(", ");
  return `${day.endsWith(todayISO().slice(0, 4)) ? day.slice(0, 5) : day} ${time}`;
}
