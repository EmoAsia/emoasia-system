import { addDays, fmtDate, todayISO } from "./dates";
import type { ISODate } from "./types";

const valid = (y: number, m: number, d: number): ISODate | undefined => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/**
 * Chữ người dùng gõ → ngày ISO, luôn hiểu theo thứ tự ngày / tháng / năm (không phụ thuộc ngôn ngữ trình duyệt).
 * Nhận 11/3/2027, 11-3-27, 11.3, 11032027, 110327, 2027-03-11. Không ghi năm: lấy lần gần nhất tính từ 60 ngày trước hôm nay
 * (gõ "5/1" vào tháng 12 là tháng 1 năm sau, "28/12" vào đầu tháng 1 là tháng 12 vừa rồi), có `min` / `max` thì chọn năm nằm trong khoảng.
 */
export function parseDateText(text: string, o: { today?: ISODate; min?: string; max?: string } = {}): ISODate | undefined {
  const s = text.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:T.*)?$/.exec(s);
  if (iso) return valid(+iso[1], +iso[2], +iso[3]);
  const m = /^(\d{1,2})[\s/.-]+(\d{1,2})(?:[\s/.-]+(\d{4}|\d{2}))?[\s/.-]*$/.exec(s) ?? /^(\d{2})(\d{2})(\d{4}|\d{2})?$/.exec(s);
  if (!m) return undefined;
  const [d, mo] = [+m[1], +m[2]];
  if (m[3]) return valid(m[3].length === 4 ? +m[3] : +m[3] < 50 ? 2000 + +m[3] : 1900 + +m[3], mo, d);
  const today = o.today ?? todayISO(), y = +today.slice(0, 4);
  const xs = [y - 1, y, y + 1, y + 2].flatMap((n) => valid(n, mo, d) ?? []);
  const inRange = xs.filter((x) => (!o.min || x >= o.min) && (!o.max || x <= o.max));
  return inRange.find((x) => x >= addDays(today, -60)) ?? inRange.at(-1) ?? xs.find((x) => x >= addDays(today, -60)) ?? xs.at(-1);
}

/** Chữ hiện trong ô ngày: 11/03/2027 */
export const dateText = (d?: string | null): string => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : "");
