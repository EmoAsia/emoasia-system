/**
 * Lịch làm việc: ngày lễ, thứ 7 phải làm, công định mức. Quy định nằm ở Thông số kinh doanh › Nhân sự, ghi theo tháng áp dụng
 * nên đổi quy định không làm đổi số của tháng cũ. Hàm thuần — dùng chung cho server và form.
 */
import { lunarToSolar } from "../domain/lunar";
import type { Employee, ISODate, LeaveRange } from "./domain";

/* ---------------- Ngày tháng ---------------- */

const utc = (d: ISODate) => new Date(`${d}T00:00:00Z`);
export const shiftDay = (d: ISODate, n: number): ISODate => new Date(utc(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const lastDayOf = (month: string): ISODate => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const shiftMonth = (month: string, n: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const dow = (d: ISODate) => utc(d).getUTCDay();
export const isSaturday = (d: ISODate) => dow(d) === 6;
export const isSunday = (d: ISODate) => dow(d) === 0;
export function* eachDay(from: ISODate, to: ISODate) {
  for (let d = from; d <= to; d = shiftDay(d, 1)) yield d;
}

export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to && out.length < 600; k = shiftMonth(k, 1)) out.push(k);
  return out;
}

/* ---------------- Quy định ---------------- */

export interface HrRule {
  /** Số thứ 7 công ty nghỉ mỗi tháng; các thứ 7 còn lại (không trùng lễ) đi làm */
  satOff: number;
  /** Công của 1 thứ 7: 1 (cả ngày) hoặc 0,5 (buổi sáng) */
  satWork: number;
  /** Hạn đăng ký thứ 7: ngày này của tháng trước */
  satDeadline: number;
  leavePerMonth: number;
  /** Lên chính thức tới hết ngày này của tháng thì tháng đó được cộng phép, sau đó thì từ tháng kế */
  leaveCutoff: number;
  /** Phép năm cũ dùng được tới hết tháng này */
  leaveExpiryMonth: number;
  /** Cứ đủ bấy nhiêu năm làm việc thì thêm 1 ngày phép / năm; 0 = không cộng thâm niên */
  seniorityYears: number;
  /** Cộng phép cả trong thời gian thử việc */
  probationLeave: boolean;
  /** Làm ngày lễ trả thêm % lương ngày, ngoài lương ngày lễ */
  holidayPct: number;
  /** Trả lương vào ngày này của tháng sau */
  payDay: number;
  /** Tới ngày này của tháng sau mà bảng lương chưa chốt thì nhắc Quản lý */
  closeDay: number;
  /** Hồ sơ mới: số ngày thử việc, % lương trong lúc thử việc (từng người sửa được) */
  probationDays: number;
  probationPct: number;
  /** Tour về sau ngày nghỉ việc: trả bao nhiêu % hoa hồng (theo quy định của tháng nghỉ việc) */
  leaverPct: number;
}
/** Giá trị ban đầu khi chưa ai sửa ở Thông số kinh doanh */
export const DEFAULT_RULE: HrRule = {
  satOff: 2, satWork: 1, satDeadline: 25, leavePerMonth: 1, leaveCutoff: 15, leaveExpiryMonth: 3, seniorityYears: 5, probationLeave: false, holidayPct: 300,
  payDay: 10, closeDay: 8, probationDays: 60, probationPct: 85, leaverPct: 100,
};
export interface HrSettings {
  /** Tháng bắt đầu tính phép trong app; phép còn từ trước nhập bằng ± Phép */
  leaveStart?: string;
  /** Quy định theo tháng áp dụng */
  rules?: (Partial<HrRule> & { from: string })[];
}
export const DEFAULT_LEAVE_START = "2027-01";
export const leaveStartOf = (s: HrSettings) => s.leaveStart ?? DEFAULT_LEAVE_START;

export function ruleAt(s: HrSettings, month: string): HrRule {
  let at: (Partial<HrRule> & { from: string }) | undefined;
  for (const r of s.rules ?? []) if (r.from <= month && (!at || r.from > at.from)) at = r;
  return at ? { ...DEFAULT_RULE, ...at } : DEFAULT_RULE;
}

/** Sửa quy định: áp dụng từ `from`, bỏ các lần sửa về sau nó */
export const withRule = (s: HrSettings, from: string, rule: HrRule): HrSettings => ({ ...s, rules: [...(s.rules ?? []).filter((r) => r.from < from), { ...rule, from }] });

/** Ngày cuối dùng được phép năm cũ trong năm `year`. Xét từng tháng: kéo dài hạn sau khi phép đã hết hạn thì phép đó không sống lại */
export function expiryOf(s: HrSettings, year: number): ISODate {
  const month = (i: number) => `${year}-${String(i).padStart(2, "0")}`;
  let i = 1;
  while (i < 12 && ruleAt(s, month(i + 1)).leaveExpiryMonth > i) i++;
  return lastDayOf(month(i));
}

/* ---------------- Ngày lễ ---------------- */

/** Giá xe dịp này: TET → giá mùa Tết, PEAK → giá cao điểm */
export const SURCHARGES = ["PEAK", "TET"] as const;
export type Surcharge = (typeof SURCHARGES)[number];
/** Lịch lễ dùng chung: nghỉ có lương, đếm phép, giá xe */
export interface Holiday { id: string; name: string; dateFrom: ISODate; dateTo: ISODate; paid: boolean; surcharge?: Surcharge }
/** Các ngày nghỉ lễ hưởng lương */
export type Holidays = ReadonlySet<ISODate>;
export const paidDates = (hs: Pick<Holiday, "dateFrom" | "dateTo" | "paid">[]): Holidays => new Set(hs.filter((h) => h.paid).flatMap((h) => [...eachDay(h.dateFrom, h.dateTo)]));

/**
 * Lịch lễ nhà nước của một năm (Điều 112 BLLĐ, thêm 24/11 từ 2026, 27/7 từ 2027) + nghỉ bù khi lễ rơi vào Chủ nhật.
 * Tết và Quốc khánh nhà nước chốt từng năm: đây là phương án thường gặp, người lưu kiểm lại theo thông báo.
 */
export function stateHolidays(year: number): Omit<Holiday, "id">[] {
  const day = (md: string) => `${year}-${md}`;
  const tet = lunarToSolar(1, 1, year), gio = lunarToSolar(10, 3, year), nd = dow(day("09-02"));
  // Mùng 1 rơi thứ Sáu → Chủ nhật thì nghỉ 2 ngày trước Tết, ngày khác nghỉ 1 ngày trước
  const eve = [5, 6, 0].includes(dow(tet)) ? 2 : 1;
  const nd2 = [0, 1, 4].includes(nd);
  const base: Omit<Holiday, "id">[] = [
    { name: "Tết Dương lịch", dateFrom: day("01-01"), dateTo: day("01-01"), paid: true, surcharge: "PEAK" },
    { name: "Tết Nguyên đán", dateFrom: shiftDay(tet, -eve), dateTo: shiftDay(tet, 4 - eve), paid: true, surcharge: "TET" },
    { name: "Giỗ Tổ Hùng Vương", dateFrom: gio, dateTo: gio, paid: true, surcharge: "PEAK" },
    { name: "30/4 – 1/5", dateFrom: day("04-30"), dateTo: day("05-01"), paid: true, surcharge: "PEAK" },
    ...(year >= 2027 ? [{ name: "Ngày Thương binh – Liệt sĩ", dateFrom: day("07-27"), dateTo: day("07-27"), paid: true }] : []),
    { name: "Quốc khánh", dateFrom: day(nd2 ? "09-02" : "09-01"), dateTo: day(nd2 ? "09-03" : "09-02"), paid: true, surcharge: "PEAK" },
    ...(year >= 2026 ? [{ name: "Ngày Văn hoá Việt Nam", dateFrom: day("11-24"), dateTo: day("11-24"), paid: true }] : []),
  ];
  const taken = new Set(paidDates(base));
  const extra = base.flatMap((h) => {
    const makeup = makeupDays(h, taken);
    makeup.forEach((d) => taken.add(d));
    return makeup.map((d) => ({ name: `Nghỉ bù ${h.name}`, dateFrom: d, dateTo: d, paid: true, ...(h.surcharge === "TET" ? { surcharge: "TET" as const } : {}) }));
  });
  // Xe vẫn tính giá Tết tới hết mùng 5
  const tetEnd = [...base, ...extra].filter((h) => h.surcharge === "TET").map((h) => h.dateTo).sort().at(-1)!, five = shiftDay(tet, 4);
  if (five > tetEnd) extra.push({ name: "Tết Nguyên đán (xe)", dateFrom: shiftDay(tetEnd, 1), dateTo: five, paid: false, surcharge: "TET" });
  return [...base, ...extra].sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
}

/** Ngày nghỉ bù cho các Chủ nhật trong đợt lễ: ngày làm việc liền sau, chưa trùng lễ khác */
export function makeupDays(h: Pick<Holiday, "dateFrom" | "dateTo">, holidays: Holidays): ISODate[] {
  const out: ISODate[] = [];
  let d = h.dateTo;
  for (const x of eachDay(h.dateFrom, h.dateTo)) if (isSunday(x)) {
    do d = shiftDay(d, 1); while (isSunday(d) || holidays.has(d));
    out.push(d);
  }
  return out;
}

/* ---------------- Ngày phải làm của từng người ---------------- */

export interface WorkCalendar {
  holidays: Holidays;
  settings: HrSettings;
  /** Thứ 7 đi làm đã đăng ký, khoá `<employeeId>|<YYYY-MM>` */
  saturdays: Readonly<Record<string, readonly ISODate[]>>;
}
export type Worker = Pick<Employee, "id" | "startDate" | "endDate">;
export const satKey = (employeeId: string, month: string) => `${employeeId}|${month}`;

const saturdaysIn = (month: string, holidays: Holidays) => [...eachDay(`${month}-01`, lastDayOf(month))].filter((d) => isSaturday(d) && !holidays.has(d));

/**
 * Thứ 7 của một người trong tháng: `dates` = thứ 7 chọn được (không trùng lễ, trong thời gian làm), `need` = số phải làm,
 * chia tỷ lệ khi vào / nghỉ giữa tháng. `picked` trống = chưa đăng ký đủ số (hoặc lịch lễ đổi làm số cũ không còn khớp).
 */
export function saturdayPlan(cal: WorkCalendar, e: Worker, month: string): { dates: ISODate[]; need: number; picked?: ISODate[] } {
  const all = saturdaysIn(month, cal.holidays);
  const dates = all.filter((d) => (!e.startDate || d >= e.startDate) && (!e.endDate || d <= e.endDate));
  const need = all.length ? Math.round((Math.max(0, all.length - ruleAt(cal.settings, month).satOff) * dates.length) / all.length) : 0;
  if (need >= dates.length || need === 0) return { dates, need, picked: need ? dates : [] };
  const picked = (cal.saturdays[satKey(e.id, month)] ?? []).filter((d) => dates.includes(d));
  return { dates, need, picked: picked.length === need ? picked : undefined };
}

/** Phải tự chọn (số phải làm ít hơn số thứ 7 của tháng) */
export const hasChoice = (p: { dates: ISODate[]; need: number }) => p.need > 0 && p.need < p.dates.length;

/** Số công của một ngày: T2–T6 không lễ = 1, thứ 7 đã đăng ký = công thứ 7, còn lại 0 (thứ 7 chưa đăng ký tính khi đăng ký xong) */
export function dayWork(cal: WorkCalendar, e: Worker, d: ISODate): number {
  if (isSunday(d) || cal.holidays.has(d)) return 0;
  if (!isSaturday(d)) return 1;
  const month = d.slice(0, 7);
  return saturdayPlan(cal, e, month).picked?.includes(d) ? ruleAt(cal.settings, month).satWork : 0;
}

/** Một buổi phải làm: sáng / chiều. Thứ 7 nửa công chỉ có buổi sáng */
export interface Session { d: ISODate; part: "AM" | "PM"; w: number }

/** Các buổi phải làm nằm trong khoảng nghỉ — số ngày nghỉ là tổng của chúng */
export function leaveSessions(cal: WorkCalendar, e: Worker, r: LeaveRange): Session[] {
  const out: Session[] = [];
  const oneDay = r.startDate === r.endDate;
  for (const d of eachDay(r.startDate, r.endDate)) {
    const w = dayWork(cal, e, d), am = Math.min(w, 0.5);
    if (am > 0 && !(d === r.startDate && r.startHalf)) out.push({ d, part: "AM", w: am });
    // Một ngày tick cả hai ô = nghỉ chiều
    if (w > am && !(d === r.endDate && r.endHalf && !(oneDay && r.startHalf))) out.push({ d, part: "PM", w: w - am });
  }
  return out;
}

const total = (xs: Session[]) => xs.reduce((t, x) => t + x.w, 0);
export const leaveDays = (cal: WorkCalendar, e: Worker, r: LeaveRange) => (r.endDate < r.startDate ? 0 : total(leaveSessions(cal, e, r)));

/** Phần ngày nghỉ rơi vào [first, last] (đơn vắt qua tháng / năm) */
export const leaveDaysBetween = (cal: WorkCalendar, e: Worker, l: LeaveRange, first: ISODate, last: ISODate) =>
  l.startDate > last || l.endDate < first ? 0 : total(leaveSessions(cal, e, l).filter((s) => s.d >= first && s.d <= last));
export const leaveDaysInMonth = (cal: WorkCalendar, e: Worker, l: LeaveRange, month: string) => leaveDaysBetween(cal, e, l, `${month}-01`, lastDayOf(month));

/* ---------------- Công định mức ---------------- */

/** Số ngày T2–T6 trong khoảng, gồm cả ngày lễ vì hưởng lương */
const weekdays = (from: ISODate, to: ISODate) => [...eachDay(from, to)].filter((d) => !isSaturday(d) && !isSunday(d)).length;

/** Công định mức của tháng = ngày T2–T6 (gồm lễ) + số thứ 7 phải làm × công thứ 7 */
export function normDays(cal: WorkCalendar, month: string): number {
  const { satOff, satWork } = ruleAt(cal.settings, month);
  return weekdays(`${month}-01`, lastDayOf(month)) + Math.max(0, saturdaysIn(month, cal.holidays).length - satOff) * satWork;
}

/** Công trong thời gian làm việc tới hết ngày `until` của tháng (chưa trừ ngày nghỉ). Chưa đăng ký thứ 7 thì tạm lấy các thứ 7 đầu tháng */
export function employedDays(cal: WorkCalendar, e: Worker, month: string, until: ISODate = lastDayOf(month)): number {
  const first = `${month}-01`, from = e.startDate && e.startDate > first ? e.startDate : first;
  const to = [until, lastDayOf(month), e.endDate ?? until].sort()[0];
  if (from > to) return 0;
  const p = saturdayPlan(cal, e, month);
  return weekdays(from, to) + (p.picked ?? p.dates.slice(0, p.need)).filter((d) => d <= to).length * ruleAt(cal.settings, month).satWork;
}

/* ---------------- Đăng ký thứ 7 ---------------- */

export const satDeadline = (s: HrSettings, month: string): ISODate => {
  const prev = shiftMonth(month, -1), end = lastDayOf(prev), d = `${prev}-${String(ruleAt(s, month).satDeadline).padStart(2, "0")}`;
  return d < end ? d : end;
};

/** Nhân viên tự đăng ký cho tháng tới: đổi được tới hết hạn; quá hạn mà chưa đăng ký thì vẫn chọn được tới hết tháng này */
export const canPickSaturdays = (s: HrSettings, month: string, today: ISODate, registered: boolean) =>
  month === shiftMonth(today.slice(0, 7), 1) && (today <= satDeadline(s, month) || !registered);

/**
 * App tự xếp cho người chưa đăng ký: giữ các thứ 7 đã chọn (đã qua trước), thêm thứ 7 ít người cùng phòng trực nhất, tránh ngày đang nghỉ phép.
 * `count` = số người trực mỗi thứ 7, được cộng dần khi xếp nhiều người.
 */
export function arrangeSaturdays(p: { dates: ISODate[]; need: number }, o: { keep?: readonly ISODate[]; count: Map<ISODate, number>; away?: (d: ISODate) => boolean; today: ISODate }): ISODate[] {
  const rank = (d: ISODate) => (o.keep?.includes(d) ? (d <= o.today ? 0 : 1) : o.away?.(d) ? 3 : 2);
  const picked = [...p.dates].sort((a, b) => rank(a) - rank(b) || (o.count.get(a) ?? 0) - (o.count.get(b) ?? 0) || a.localeCompare(b)).slice(0, p.need).sort();
  for (const d of picked) o.count.set(d, (o.count.get(d) ?? 0) + 1);
  return picked;
}

/** Ngày lễ mà quản lý ghi người này đi làm */
export interface HolidayWork { id: string; employeeId: string; date: ISODate; days: number; note?: string }

/** Ngày lễ rơi vào T2–T6 trong thời gian làm: nằm sẵn trong công định mức, hưởng nguyên lương */
export const holidayDaysOf = (cal: WorkCalendar, e: Worker, month: string) =>
  [...eachDay(`${month}-01`, lastDayOf(month))].filter((d) => cal.holidays.has(d) && !isSaturday(d) && !isSunday(d) && (!e.startDate || d >= e.startDate) && (!e.endDate || d <= e.endDate)).length;

/* ---------------- Lịch trả lương ---------------- */

/** Ngày cuối thử việc: đủ `days` ngày tính cả ngày vào làm */
export const probationEndOf = (startDate: ISODate, days: number): ISODate | undefined => (days > 0 ? shiftDay(startDate, days - 1) : undefined);

/** Lịch trả lương tháng `month`: ngày 1 tháng sau lập nháp, rà soát tới hạn chốt, trả lương. Rơi vào ngày nghỉ thì lùi về ngày làm việc liền trước; `saturday` = thứ 7 đó có người trả lương được không */
export function paySchedule(cal: WorkCalendar, month: string, saturday: (d: ISODate) => boolean): { from: ISODate; close: ISODate; pay: ISODate } {
  const next = shiftMonth(month, 1), { payDay, closeDay } = ruleAt(cal.settings, next);
  const workday = (day: number) => {
    let d: ISODate = `${next}-${String(day).padStart(2, "0")}`;
    while (isSunday(d) || cal.holidays.has(d) || (isSaturday(d) && !saturday(d))) d = shiftDay(d, -1);
    return d;
  };
  const pay = workday(payDay), close = workday(closeDay);
  return { from: `${next}-01`, close: close < pay ? close : pay, pay };
}

/** Thứ 7 trả được lương: có người phòng Kế toán đi làm hôm đó */
export const accountingSaturday = (cal: WorkCalendar, employees: Pick<Employee, "id" | "startDate" | "endDate" | "department">[]) => (d: ISODate) =>
  employees.some((e) => e.department === "ACCOUNTING" && (!e.startDate || e.startDate <= d) && (!e.endDate || e.endDate >= d) && dayWork(cal, e, d) > 0);
