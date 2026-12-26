import { addDays, diffDays, fmtDate } from "./dates";
import { isWon } from "./request-list";
import type { FollowUp, FollowUpChannel, ISODate, RequestStatus } from "./types";

/** Tình trạng lịch follow-up của một request (bộ lọc ở Requests) */
export type FollowUpState = "OVERDUE" | "TODAY" | "SCHEDULED" | "UNSCHEDULED" | "NEW" | "CLOSED";

export const FOLLOW_UP_STATE_LABEL: Record<Exclude<FollowUpState, "NEW" | "CLOSED">, string> = {
  OVERDUE: "Quá hạn",
  TODAY: "Hôm nay",
  SCHEDULED: "Đã hẹn",
  UNSCHEDULED: "Chưa hẹn",
};

/**
 * Đã chốt / mất → CLOSED. Chưa có hẹn: request mới (chưa liên hệ, đã có việc "Lead mới" ở Hôm nay) → NEW,
 * còn lại → UNSCHEDULED (đã làm việc / báo giá mà không hẹn follow-up tiếp).
 */
export function followUpState(r: { status: RequestStatus; nextFollowUpAt?: ISODate | "" }, today: ISODate): FollowUpState {
  if (r.status === "WON" || r.status === "LOST") return "CLOSED";
  if (!r.nextFollowUpAt) return r.status === "NEW" ? "NEW" : "UNSCHEDULED";
  if (r.nextFollowUpAt < today) return "OVERDUE";
  return r.nextFollowUpAt === today ? "TODAY" : "SCHEDULED";
}

/** Phải liên hệ ngay: quá hạn, hẹn hôm nay, hoặc đang làm dở mà chưa hẹn (không hẹn thì không ai nhắc) */
export const followUpDue = (r: Parameters<typeof followUpState>[0], today: ISODate): boolean => ["OVERDUE", "TODAY", "UNSCHEDULED"].includes(followUpState(r, today));

// ---------------- Follow-up theo sales (Tổng quan) ----------------

export interface FollowUpSalesRow {
  salesId: string;
  /** Hiện tại: request đang mở (chưa chốt / mất) */
  open: number;
  overdue: number;
  unscheduled: number;
  /** Đang mở, đã qua bước mới mà chưa ghi follow-up lần nào */
  neverFollowed: number;
  /** Trung bình số lần FL của request đang mở (null khi không có) */
  avgOpen: number | null;
  /** Request nhận trong tháng đã có kết quả */
  won: number;
  avgWon: number | null;
  lost: number;
  avgLost: number | null;
  /** Mất mà chưa follow-up lần nào */
  lostNoFollowUp: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : null);

/**
 * Phần "hiện tại" tính trên mọi request đang mở; phần chốt / mất tính trên request nhận trong `month`
 * (request chưa có ngày mất, nên dùng ngày nhận để cố định nhóm).
 */
export function followUpBySales(
  salesIds: string[],
  requests: { id: string; salesId?: string; status: RequestStatus; nextFollowUpAt?: ISODate; receivedAt: ISODate; bookingCancelled?: boolean }[],
  followUps: { requestId: string }[],
  today: ISODate,
  month: string,
): FollowUpSalesRow[] {
  const count = new Map<string, number>();
  for (const f of followUps) count.set(f.requestId, (count.get(f.requestId) ?? 0) + 1);
  return salesIds.map((id) => {
    const mine = requests.filter((r) => r.salesId === id);
    const n = (r: { id: string }) => count.get(r.id) ?? 0;
    const open = mine.filter((r) => followUpState(r, today) !== "CLOSED");
    const states = open.map((r) => followUpState(r, today));
    const inMonth = mine.filter((r) => r.receivedAt.startsWith(month));
    const won = inMonth.filter(isWon);
    const lost = inMonth.filter((r) => r.status === "LOST");
    return {
      salesId: id,
      open: open.length,
      overdue: states.filter((s) => s === "OVERDUE").length,
      unscheduled: states.filter((s) => s === "UNSCHEDULED").length,
      neverFollowed: open.filter((r) => r.status !== "NEW" && n(r) === 0).length,
      avgOpen: avg(open.map(n)),
      won: won.length,
      avgWon: avg(won.map(n)),
      lost: lost.length,
      avgLost: avg(lost.map(n)),
      lostNoFollowUp: lost.filter((r) => n(r) === 0).length,
    };
  });
}

/* ---------- Ghi follow-up: kênh, mẫu feedback, gợi ý hẹn ---------- */


export const FOLLOW_UP_CHANNEL_LABEL: Record<FollowUpChannel, string> = {
  CALL: "Gọi",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
  CHAT: "Chat",
  OTHER: "Khác",
};

/** Phản hồi hay gặp (lấy từ sổ follow-up của sales) — bấm để ghi nhanh; hai câu đầu là khách im lặng */
export const FEEDBACK_TEMPLATES = [
  "Không trả lời", "Đã xem, không trả lời", "Đang cân nhắc", "Đang so sánh giá", "Xin giảm giá", "Xin đổi lịch trình", "Dời ngày", "Hẹn trả lời sau", "Đợi bàn với người đi cùng",
] as const;
export const isNoReplyTemplate = (t: string) => t === FEEDBACK_TEMPLATES[0] || t === FEEDBACK_TEMPLATES[1];

/** Hẹn nhanh: số ngày kể từ hôm nay */
export const NEXT_PRESETS = [
  { days: 1, label: "Mai" },
  { days: 3, label: "3 ngày" },
  { days: 5, label: "5 ngày" },
  { days: 7, label: "1 tuần" },
  { days: 10, label: "10 ngày" },
  { days: 14, label: "2 tuần" },
] as const;

/** Khách im lặng lần này: đánh dấu không trả lời, hoặc sales chỉ ghi ngày (có phản hồi thì đã ghi lại) */
const silent = (f: { noReply?: boolean; feedback?: string }) => !!f.noReply || (f.feedback !== undefined && !f.feedback.trim());

/** Số lần follow-up gần nhất liên tiếp chưa có phản hồi (danh sách theo ngày tăng dần) */
export function noReplyStreak(fus: { noReply?: boolean; feedback?: string }[]): number {
  let n = 0;
  for (let i = fus.length - 1; i >= 0 && silent(fus[i]); i--) n++;
  return n;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g;
/**
 * Ngày đến ước chừng để giãn lịch follow-up: ngày đến đã chọn, không có thì lấy tháng trong "Khoảng thời gian" khách ghi
 * ("mid-May", "March next year", "tháng 3") — ngày 1 của tháng đó, lần gần nhất chưa qua.
 */
export function approxTravel(r: { travelStart?: ISODate | ""; travelDateText?: string }, today: ISODate): ISODate | undefined {
  if (r.travelStart) return r.travelStart;
  const t = (r.travelDateText ?? "").toLowerCase();
  const en = [...t.matchAll(MONTH_RE)].map((x) => x[1].slice(0, 3));
  const vi = /(?:tháng|thg|\bt)\s*(1[0-2]|0?[1-9])\b/.exec(t);
  // "may" còn là động từ ("we may come in June") → có tháng khác thì lấy tháng khác
  const m = en.length ? MONTHS.indexOf(en.find((x) => x !== "may") ?? "may") + 1 : vi ? Number(vi[1]) : 0;
  if (!m) return undefined;
  const year = Number(/\b(20\d\d)\b/.exec(t)?.[1]) || Number(today.slice(0, 4)) + (m < Number(today.slice(5, 7)) ? 1 : 0);
  return `${year}-${String(m).padStart(2, "0")}-01`;
}

/**
 * Số ngày nên hẹn lần sau. Chưa báo giá: mai (việc còn lại là của mình, không phải chờ khách). Đã báo giá: theo ngày đến —
 * khách đi gần thì sát (mai / 3 ngày), đi xa trên 2 tháng thì 10–14 ngày. Khách im lặng từ 2 lần thì giãn thêm.
 */
export function suggestNextDays(o: { quoted: boolean; streak: number; travel?: ISODate; today: ISODate }): number {
  const quiet = o.streak >= 2;
  if (!o.quoted && !quiet) return 1;
  const left = o.travel ? diffDays(o.today, o.travel) : undefined;
  if (left === undefined || left < 0) return quiet ? 7 : 3;
  if (left <= 14) return quiet ? 3 : 1;
  if (left <= 60) return quiet ? 5 : 3;
  return quiet ? 14 : 10;
}
export const suggestNextDate = (o: Parameters<typeof suggestNextDays>[0]): ISODate => addDays(o.today, suggestNextDays(o));

/** Gợi ý đóng request: sau 3 lần chưa phản hồi; khách đi xa trên 2 tháng thì 6 lần (còn sớm, nhịp hẹn cũng thưa hơn) */
export const silentCloseAfter = (travel: ISODate | undefined, today: ISODate): number => (travel && diffDays(today, travel) > 60 ? 6 : 3);

/** Vì sao nên đóng request (null = chưa cần): đã qua ngày đến, hoặc im lặng quá ngưỡng */
export function closeHint(o: { streak: number; travelStart?: ISODate | ""; travel?: ISODate; today: ISODate }): string | null {
  if (o.travelStart && o.travelStart < o.today) return `Đã qua ngày đến ${fmtDate(o.travelStart)}.`;
  return o.streak >= silentCloseAfter(o.travel, o.today) ? `Khách chưa phản hồi ${o.streak} lần liên tiếp.` : null;
}

/** Request nguội: không ai đụng tới quá 60 ngày (lần follow-up gần nhất, không có thì ngày nhận) */
export const COLD_DAYS = 60;
export const isCold = (r: { lastFollowUpAt?: string; quoteSentAt?: string; receivedAt: ISODate; nextFollowUpAt?: string }, today: ISODate): boolean => {
  const last = [r.lastFollowUpAt, r.quoteSentAt, r.receivedAt].reduce<string>((m, x) => (x && x > m ? x : m), "");
  return (!r.nextFollowUpAt || r.nextFollowUpAt < today) && diffDays(last, today) > COLD_DAYS;
};

/** Sửa / xoá lần follow-up: người ghi, trong 24 giờ */
export const FOLLOW_UP_EDIT_HOURS = 24;
export function canEditFollowUpEntry(f: Pick<FollowUp, "byId" | "createdAt">, userId: string, now: Date = new Date()): boolean {
  if (!f.byId || f.byId !== userId || !f.createdAt) return false;
  const t = Date.parse(f.createdAt);
  return Number.isFinite(t) && now.getTime() - t <= FOLLOW_UP_EDIT_HOURS * 3600_000;
}

/** Phản hồi gần nhất có chữ (bỏ các lần chỉ ghi ngày) */
export const lastFeedback = (fus: Pick<FollowUp, "feedback">[]): string | undefined => fus.findLast((f) => f.feedback.trim())?.feedback;

/** Ngữ cảnh ngắn cho việc follow-up ở Hôm nay: lần thứ mấy · feedback gần nhất · báo giá */
export function followUpContext(
  fus: Pick<FollowUp, "feedback" | "noReply">[],
  quote: { revision: number; viewCount?: number; sentDays?: number } | null,
): string {
  const parts: string[] = [];
  if (fus.length) {
    parts.push(`Lần ${fus.length + 1}`);
    const fb = lastFeedback(fus);
    if (fb) parts.push(`“${fb.length > 60 ? `${fb.slice(0, 57)}…` : fb}”`);
    const streak = noReplyStreak(fus);
    if (streak >= 2) parts.push(`${streak} lần chưa phản hồi`);
  } else parts.push("Lần đầu");
  if (quote) {
    const v = quote.viewCount ?? 0;
    parts.push(`RV${quote.revision} ${v > 0 ? `khách xem ${v} lần` : "khách chưa mở"}${quote.sentDays !== undefined ? ` · gửi ${quote.sentDays} ngày trước` : ""}`);
  }
  return parts.join(" · ");
}
