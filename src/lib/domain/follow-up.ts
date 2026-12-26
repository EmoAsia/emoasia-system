import { isWon } from "./request-list";
import type { FollowUp, FollowUpChannel, ISODate, RequestStatus } from "./types";

/** Tình trạng lịch follow-up của một request (bộ lọc ở Requests) */
export type FollowUpState = "OVERDUE" | "TODAY" | "SCHEDULED" | "UNSCHEDULED" | "NEW" | "CLOSED";

export const FOLLOW_UP_STATE_LABEL: Record<Exclude<FollowUpState, "NEW" | "CLOSED">, string> = {
  OVERDUE: "Quá hạn",
  TODAY: "Hôm nay",
  SCHEDULED: "Đã hẹn",
  UNSCHEDULED: "Chưa đặt lịch",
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

/** Nhóm số lần follow-up đã ghi */
export type FollowUpCountBucket = "0" | "1-2" | "3+";

export const FOLLOW_UP_COUNT_LABEL: Record<FollowUpCountBucket, string> = { "0": "Chưa FL lần nào", "1-2": "1–2 lần", "3+": "Từ 3 lần" };

export const followUpCountBucket = (n: number): FollowUpCountBucket => (n <= 0 ? "0" : n <= 2 ? "1-2" : "3+");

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

/** Câu feedback hay gặp — bấm để điền nhanh; "Không trả lời" đánh dấu noReply */
export const FEEDBACK_TEMPLATES = ["Không trả lời", "Đang cân nhắc", "Đang so sánh giá", "Hẹn trả lời sau", "Đợi bàn với gia đình / bạn đi cùng"] as const;
export const NO_REPLY_TEMPLATE = FEEDBACK_TEMPLATES[0];

/** Hẹn nhanh: số ngày kể từ hôm nay */
export const NEXT_PRESETS = [
  { days: 1, label: "Mai" },
  { days: 3, label: "3 ngày" },
  { days: 7, label: "1 tuần" },
  { days: 14, label: "2 tuần" },
] as const;

/** Số lần follow-up gần nhất liên tiếp khách không trả lời (danh sách theo ngày tăng dần) */
export function noReplyStreak(fus: Pick<FollowUp, "noReply">[]): number {
  let n = 0;
  for (let i = fus.length - 1; i >= 0 && fus[i].noReply; i--) n++;
  return n;
}

/** Ngưỡng gợi ý đóng request khi khách im lặng */
export const SILENT_CLOSE_AFTER = 3;

/** Gợi ý số ngày hẹn lần sau: khách im lặng từ 2 lần → giãn ra 1 tuần */
export function suggestNextDays(streak: number): number {
  return streak >= 2 ? 7 : 3;
}

/** Sửa / xoá lần follow-up: người ghi, trong 24 giờ */
export const FOLLOW_UP_EDIT_HOURS = 24;
export function canEditFollowUpEntry(f: Pick<FollowUp, "byId" | "createdAt">, userId: string, now: Date = new Date()): boolean {
  if (!f.byId || f.byId !== userId || !f.createdAt) return false;
  const t = Date.parse(f.createdAt);
  return Number.isFinite(t) && now.getTime() - t <= FOLLOW_UP_EDIT_HOURS * 3600_000;
}

/** Ngữ cảnh ngắn cho việc follow-up ở Hôm nay: lần thứ mấy · feedback gần nhất · báo giá */
export function followUpContext(
  fus: Pick<FollowUp, "feedback" | "noReply">[],
  quote: { revision: number; viewCount?: number; sentDays?: number } | null,
): string {
  const parts: string[] = [];
  if (fus.length) {
    const last = fus[fus.length - 1];
    const fb = last.feedback.length > 60 ? `${last.feedback.slice(0, 57)}…` : last.feedback;
    parts.push(`Lần ${fus.length + 1} · “${fb}”`);
    const streak = noReplyStreak(fus);
    if (streak >= 2) parts.push(`${streak} lần không trả lời`);
  } else parts.push("Lần đầu");
  if (quote) {
    const v = quote.viewCount ?? 0;
    parts.push(`RV${quote.revision} ${v > 0 ? `khách xem ${v} lần` : "khách chưa mở"}${quote.sentDays !== undefined ? ` · gửi ${quote.sentDays} ngày trước` : ""}`);
  }
  return parts.join(" · ");
}
