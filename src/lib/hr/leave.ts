/**
 * Phép năm (hàm thuần). Mỗi tháng làm việc chính thức được cộng phép, dùng được phép đã cộng tới ngày nghỉ (không ứng trước);
 * cuối năm phần chưa dùng tự chuyển sang năm sau và hết hạn sau tháng quy định. Mọi con số suy ra từ hồ sơ + đơn + điều chỉnh, không ghi bút toán.
 */
import { vnDay } from "../domain/dates";
import { expiryOf, lastDayOf, leaveSessions, leaveStartOf, monthRange, ruleAt, shiftDay, type Session, type WorkCalendar } from "./calendar";
import type { Employee, ISODate, Leave, LeaveAdjustment, LeaveRange, LeaveType } from "./domain";

/** Phần dữ liệu cần để tính phép của một người — cũng là dữ liệu gửi xuống form xin nghỉ */
export interface LeaveBook {
  employee: Pick<Employee, "id" | "startDate" | "endDate" | "probationEnd">;
  /** Đơn còn hiệu lực (chờ duyệt, đã duyệt) */
  leaves: (LeaveRange & Pick<Leave, "id" | "type" | "status">)[];
  adjustments: Pick<LeaveAdjustment, "year" | "days" | "createdAt">[];
}

export const bookOf = (e: Employee, leaves: Leave[], adjustments: LeaveAdjustment[]): LeaveBook => ({
  employee: { id: e.id, startDate: e.startDate, endDate: e.endDate, probationEnd: e.probationEnd },
  leaves: leaves.filter((l) => l.employeeId === e.id && (l.status === "PENDING" || l.status === "APPROVED"))
    .map((l) => ({ id: l.id, type: l.type, status: l.status, startDate: l.startDate, endDate: l.endDate, startHalf: l.startHalf, endHalf: l.endHalf })),
  adjustments: adjustments.filter((a) => a.employeeId === e.id).map((a) => ({ year: a.year, days: a.days, createdAt: a.createdAt })),
});

const round = (n: number) => Math.round(n * 100) / 100;
const EPS = 1e-6;

/** Số năm làm việc trọn vẹn tới hết ngày `d` */
const fullYears = (start: ISODate, d: ISODate) => (d < start ? 0 : Number(d.slice(0, 4)) - Number(start.slice(0, 4)) - (d.slice(5) < start.slice(5) ? 1 : 0));
/** Phép thâm niên: cứ đủ `every` năm làm việc cộng 1 ngày / năm (Điều 114 Bộ luật Lao động) */
export const seniorityDays = (start: ISODate | undefined, asOf: ISODate, every = 5) => (start && every > 0 ? Math.floor(fullYears(start, asOf) / every) : 0);

type Event = { d: ISODate; at: 0 | 1 | 2; kind: "earned" | "adjust" | "expire" | "newYear" | "used"; n: number };

/** Ngày bắt đầu được cộng phép: hết thử việc (hoặc ngày vào làm khi công ty cộng cả lúc thử việc) */
function officialDay(cal: WorkCalendar, e: LeaveBook["employee"], month: string): ISODate {
  if (e.probationEnd && !ruleAt(cal.settings, month).probationLeave) return shiftDay(e.probationEnd, 1);
  return e.startDate ?? "";
}

/** Phép được cộng, điều chỉnh, hết hạn từ lúc bắt đầu tính tới hết ngày `to` */
function creditEvents(cal: WorkCalendar, b: LeaveBook, to: ISODate): Event[] {
  const { employee: e } = b, s = cal.settings;
  const start = leaveStartOf(s), startYear = Number(start.slice(0, 4)), first = `${start}-01`;
  const end = e.endDate && e.endDate < to ? e.endDate : to;
  const out: Event[] = [];
  const add = (d: ISODate, kind: "earned" | "adjust", n: number) => { if (n && d <= end) out.push({ d, at: 1, kind, n }); };
  for (const m of monthRange(start, end.slice(0, 7))) {
    const rule = ruleAt(s, m), day1 = `${m}-01`, from = officialDay(cal, e, m);
    if (from <= day1) add(day1, "earned", rule.leavePerMonth);
    else if (from.slice(0, 7) === m && Number(from.slice(8)) <= rule.leaveCutoff) add(from, "earned", rule.leavePerMonth);
    // Thâm niên: đầu năm cộng cả phần đã đạt, đủ mốc giữa năm thì cộng thêm từ ngày đủ
    if (!e.startDate) continue;
    if (m === start || m.endsWith("-01")) add(day1, "earned", seniorityDays(e.startDate, day1, rule.seniorityYears));
    if (e.startDate.slice(5, 7) === m.slice(5)) {
      const day = [`${m}-${e.startDate.slice(8)}`, lastDayOf(m)].sort()[0];
      if (day > day1) add(day, "earned", seniorityDays(e.startDate, day, rule.seniorityYears) - seniorityDays(e.startDate, day1, rule.seniorityYears));
    }
  }
  for (let y = startYear; y <= Number(end.slice(0, 4)); y++) {
    if (y > startYear) out.push({ d: `${y}-01-01`, at: 0, kind: "newYear", n: 0 });
    const gone = shiftDay(expiryOf(s, y), 1);
    if (gone <= end) out.push({ d: gone, at: 0, kind: "expire", n: 0 });
  }
  for (const a of b.adjustments) {
    if (a.year < startYear) continue;
    const made = a.createdAt ? vnDay(a.createdAt).slice(0, 7) : "", m = [`${a.year}-01`, made, start].sort().at(-1)!;
    add(`${m > `${a.year}-12` ? `${a.year}-12` : m}-01`, "adjust", a.days);
  }
  // Phép tồn nhập cho năm liền trước năm bắt đầu tính
  const opening = b.adjustments.filter((a) => a.year === startYear - 1).reduce((t, a) => t + a.days, 0);
  if (opening && first <= end) out.push({ d: first, at: 0, kind: "newYear", n: opening });
  return out;
}

export interface LeaveMonth { month: string; earned: number; adjust: number; used: number; expired: number; /** Còn lại cuối tháng */ left: number }
interface Run { old: number; cur: number; short: number; opening: number; months: Map<string, LeaveMonth> }

/** Chạy lần lượt theo ngày: trừ phép năm cũ trước, hết hạn thì mất. `short` = số ngày nghỉ không đủ phép để trừ */
function run(cal: WorkCalendar, credits: Event[], uses: Pick<Session, "d" | "w">[], year?: number): Run {
  const first = `${leaveStartOf(cal.settings)}-01`;
  const events = [...credits, ...uses.filter((u) => u.d >= first).map((u): Event => ({ d: u.d, at: 2, kind: "used", n: u.w }))]
    .sort((a, b) => a.d.localeCompare(b.d) || a.at - b.at || Number(b.kind === "expire") - Number(a.kind === "expire"));
  const r: Run = { old: 0, cur: 0, short: 0, opening: 0, months: new Map() };
  for (const x of events) {
    const m = x.d.slice(0, 7);
    const row = year !== undefined && m.startsWith(String(year)) ? (r.months.get(m) ?? { month: m, earned: 0, adjust: 0, used: 0, expired: 0, left: 0 }) : undefined;
    if (x.kind === "newYear") {
      const carried = r.cur + x.n;
      r.old = Math.max(0, carried);
      r.cur = Math.min(0, carried);
      if (row) r.opening = round(carried);
    } else if (x.kind === "expire") {
      if (row) row.expired += r.old;
      r.old = 0;
    } else if (x.kind === "used") {
      const old = Math.min(r.old, x.n), rest = x.n - old;
      r.old -= old;
      r.short += Math.max(0, rest - Math.max(0, r.cur));
      r.cur -= rest;
      if (row) row.used += x.n;
    } else {
      r.cur += x.n;
      if (row) row[x.kind] += x.n;
    }
    if (row) {
      row.left = round(r.old + r.cur);
      r.months.set(m, row);
    }
  }
  return r;
}

const annual = (cal: WorkCalendar, b: LeaveBook, status: Leave["status"][], except?: string) =>
  b.leaves.filter((l) => l.type === "ANNUAL" && status.includes(l.status) && l.id !== except).flatMap((l) => leaveSessions(cal, b.employee, l));
const latest = (days: ISODate[]) => days.reduce((a, d) => (d > a ? d : a), "");

/** Phép còn lại hết ngày `d`: đã cộng − đã nghỉ tới ngày đó (không tính đơn của các ngày sau) */
export function leaveLeft(cal: WorkCalendar, b: LeaveBook, d: ISODate): { left: number; old: number } {
  const r = run(cal, creditEvents(cal, b, d), annual(cal, b, ["APPROVED"]).filter((s) => s.d <= d));
  return { left: round(r.old + r.cur), old: round(r.old) };
}

/** Số ngày phép xin thêm được cho ngày `d` mà không lấn phần của đơn chờ duyệt / đã duyệt khác */
export function leaveUsable(cal: WorkCalendar, b: LeaveBook, d: ISODate, except?: string): number {
  const uses = annual(cal, b, ["PENDING", "APPROVED"], except), credits = creditEvents(cal, b, latest([d, ...uses.map((u) => u.d)]));
  const base = run(cal, credits, uses).short;
  let n = 0;
  while (n < 100 && run(cal, credits, [...uses, { d, w: n + 0.5 }]).short <= base + EPS) n += 0.5;
  return n;
}

/** Bảng phép theo tháng của một năm; tháng sau hôm nay là dự kiến theo đơn đã duyệt */
export function leaveYear(cal: WorkCalendar, b: LeaveBook, year: number): { opening: number; months: LeaveMonth[] } {
  const end = `${year}-12-31`, start = leaveStartOf(cal.settings);
  const r = run(cal, creditEvents(cal, b, end), annual(cal, b, ["APPROVED"]).filter((s) => s.d <= end), year);
  let left = r.opening;
  const months = monthRange([`${year}-01`, start].sort()[1], `${year}-12`).filter((m) => m.startsWith(String(year)) && (!b.employee.startDate || m >= b.employee.startDate.slice(0, 7)) && (!b.employee.endDate || m <= b.employee.endDate.slice(0, 7)))
    .map((month) => { const x = r.months.get(month) ?? { month, earned: 0, adjust: 0, used: 0, expired: 0, left }; left = x.left; return x; });
  return { opening: r.opening, months };
}

/* ---------------- Tách đơn xin quá số phép ---------------- */

export interface LeavePart extends LeaveRange { type: LeaveType; days: number }

const sum = (xs: Session[]) => xs.reduce((t, x) => t + x.w, 0);

/** Đơn phép năm: buổi nào còn phép thì trừ phép, phần còn lại không lương. Loại khác giữ nguyên một phần */
export function planLeave(cal: WorkCalendar, b: LeaveBook, r: LeaveRange & { type: LeaveType }, except?: string): LeavePart[] {
  const range: LeaveRange = { startDate: r.startDate, endDate: r.endDate, startHalf: r.startHalf, endHalf: r.endHalf };
  const sessions = leaveSessions(cal, b.employee, range), days = sum(sessions);
  if (!days) return [];
  if (r.type !== "ANNUAL") return [{ ...range, type: r.type, days }];
  const uses = annual(cal, b, ["PENDING", "APPROVED"], except), credits = creditEvents(cal, b, latest([r.endDate, ...uses.map((u) => u.d)]));
  const base = run(cal, credits, uses).short;
  const pick = (order: Session[]) => {
    const paid: Session[] = [];
    for (const s of order) if (run(cal, credits, [...uses, ...paid, s]).short <= base + EPS) paid.push(s);
    // Gom các buổi liền nhau cùng loại thành một phần
    const parts: { type: LeaveType; sessions: Session[] }[] = [];
    for (const s of sessions) {
      const type = paid.includes(s) ? "ANNUAL" : "UNPAID";
      if (parts.at(-1)?.type === type) parts.at(-1)!.sessions.push(s);
      else parts.push({ type, sessions: [s] });
    }
    return parts;
  };
  // Hai cách xếp cho cùng số ngày có lương: chọn cách ít phần hơn (vd. phép tháng mới được cộng giữa đơn)
  const a = pick(sessions), z = a.length > 2 ? pick([...sessions].reverse()) : a;
  const best = z.length < a.length ? z : a;
  if (best.length === 1) return [{ ...range, type: best[0].type, days }];
  return best.map((p) => {
    const s = p.sessions[0], e = p.sessions.at(-1)!;
    return { type: p.type, startDate: s.d, endDate: e.d, startHalf: s.part === "PM", endHalf: e.part === "AM", days: sum(p.sessions) };
  });
}

export const partDays = (parts: LeavePart[], type: LeaveType) => parts.filter((p) => p.type === type).reduce((t, p) => t + p.days, 0);
