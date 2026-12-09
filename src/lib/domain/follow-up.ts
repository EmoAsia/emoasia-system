import type { ISODate, RequestStatus } from "./types";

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
  requests: { id: string; salesId?: string; status: RequestStatus; nextFollowUpAt?: ISODate; receivedAt: ISODate }[],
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
    const won = inMonth.filter((r) => r.status === "WON");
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
