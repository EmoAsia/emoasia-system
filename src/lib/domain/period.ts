import { addDays } from "./dates";

/** Khoảng thời gian nhanh cho bộ lọc danh sách. "custom:2026-12-01:2026-12-31" = tuỳ chọn */
export type PeriodKey = "today" | "7d" | "month" | "prevMonth" | "nextMonth" | `custom:${string}`;
/** past: ngày đã qua (ngày nhận, ngày chốt) · future: ngày sắp tới (ngày đến) */
export type PeriodDir = "past" | "future";

export function periodOptions(dir: PeriodDir): { value: PeriodKey; label: string }[] {
  return [
    { value: "today", label: "Hôm nay" },
    { value: "7d", label: dir === "future" ? "7 ngày tới" : "7 ngày qua" },
    { value: "month", label: "Tháng này" },
    dir === "future" ? { value: "nextMonth", label: "Tháng sau" } : { value: "prevMonth", label: "Tháng trước" },
  ];
}

const monthStart = (d: string, shift = 0) => {
  const [y, m] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + shift, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-01`;
};
const monthEnd = (d: string, shift = 0) => addDays(monthStart(d, shift + 1), -1);

/** Khoảng [từ, đến] (gồm 2 đầu) của một khoảng nhanh; undefined = không lọc */
export function periodRange(key: PeriodKey | undefined, today: string, dir: PeriodDir = "past"): [string, string] | undefined {
  if (!key) return undefined;
  if (key.startsWith("custom:")) {
    const [, from = "", to = ""] = key.split(":");
    if (!from && !to) return undefined;
    return [from || "0000-01-01", to || "9999-12-31"];
  }
  switch (key) {
    case "today":
      return [today, today];
    case "7d":
      return dir === "future" ? [today, addDays(today, 6)] : [addDays(today, -6), today];
    case "month":
      return [monthStart(today), monthEnd(today)];
    case "prevMonth":
      return [monthStart(today, -1), monthEnd(today, -1)];
    case "nextMonth":
      return [monthStart(today, 1), monthEnd(today, 1)];
  }
  return undefined;
}

/** Ngày (ISO, có thể kèm giờ) nằm trong khoảng */
export function inPeriod(date: string | null | undefined, range: [string, string] | undefined): boolean {
  if (!range) return true;
  if (!date) return false;
  const d = date.slice(0, 10);
  return d >= range[0] && d <= range[1];
}

/** Tháng "YYYY-MM" dời n tháng */
export function shiftMonth(month: string, n: number): string {
  return monthStart(`${month}-01`, n).slice(0, 7);
}
/** Ngày đầu và ngày cuối của tháng "YYYY-MM" */
export const monthRange = (month: string): [string, string] => [`${month}-01`, monthEnd(`${month}-01`)];
/** Khoảng tuỳ chọn trọn một tháng — để link sang danh sách lọc sẵn */
export function monthPeriodKey(month: string): PeriodKey {
  return `custom:${monthRange(month).join(":")}`;
}

/** Tháng trên địa chỉ (?m=YYYY-MM); gõ sai dạng hoặc tháng 13 thì lấy `fallback` */
export const parseMonth = (m: unknown, fallback: string): string => (typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : fallback);

/**
 * Kỳ trước để so số của một tháng: tháng đang chạy chỉ so tới cùng ngày của tháng trước (không thì đầu tháng nào cũng −90%),
 * tháng đã qua so trọn tháng, tháng tương lai không so (null).
 */
export function prevPeriod(month: string, today: string): { range: [string, string]; label: string } | null {
  const current = today.slice(0, 7);
  if (month > current) return null;
  const from = monthStart(`${month}-01`, -1), last = monthEnd(`${month}-01`, -1);
  const sameDay = `${from.slice(0, 8)}${today.slice(8, 10)}`;
  const to = month === current && sameDay < last ? sameDay : last;
  return { range: [from, to], label: to === last ? `T${Number(from.slice(5, 7))}` : `1–${Number(to.slice(8))}/${Number(to.slice(5, 7))}` };
}
