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

/** Số dòng theo hôm nay / 7 ngày qua / tháng này — cho hàng đếm nhanh */
export function periodCounts<T>(rows: T[], date: (r: T) => string | null | undefined, today: string, dir: PeriodDir = "past") {
  const count = (k: PeriodKey) => {
    const r = periodRange(k, today, dir);
    return rows.filter((x) => inPeriod(date(x), r)).length;
  };
  return { today: count("today"), week: count("7d"), month: count("month") };
}

/** Tháng "YYYY-MM" dời n tháng */
export function shiftMonth(month: string, n: number): string {
  return monthStart(`${month}-01`, n).slice(0, 7);
}
/** Khoảng tuỳ chọn trọn một tháng — để link sang danh sách lọc sẵn */
export function monthPeriodKey(month: string): PeriodKey {
  return `custom:${month}-01:${monthEnd(`${month}-01`)}`;
}
