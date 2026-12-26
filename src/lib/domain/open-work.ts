import { addDays } from "./dates";
import { isOpenRequest } from "./request-list";
import type { Booking, ISODate, Lead } from "./types";

export interface OpenWork { requests: number; sales: number; ops: number }

/** Việc còn dở của một người: request đang mở, booking chưa kết thúc mình là sales chính, tour chưa hoàn tất mình điều hành */
export function openWork(userId: string, d: { requests: Lead[]; bookings: Booking[] }, today: ISODate): OpenWork {
  const live = d.bookings.filter((b) => b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED");
  return {
    requests: d.requests.filter((r) => r.salesId === userId && isOpenRequest(r)).length,
    sales: live.filter((b) => b.salesId === userId && b.endDate >= today).length,
    ops: live.filter((b) => b.opsOwnerId === userId).length,
  };
}

export const openWorkText = (w: OpenWork): string =>
  [w.requests && `${w.requests} request đang mở`, w.sales && `${w.sales} booking đang phụ trách bán`, w.ops && `${w.ops} tour đang điều hành`].filter(Boolean).join(", ");

/** Việc của một người rơi vào khoảng nghỉ — người xin nghỉ biết cần bàn giao gì, người duyệt biết ai làm thay */
export interface LeaveWork {
  /** Tour mình điều hành đang đi hoặc khởi hành trong khoảng nghỉ, kể cả 3 ngày sau khi đi làm lại (chuẩn bị không kịp) */
  ops: Booking[];
  /** Tour mình là sales chính, khách đến trong khoảng nghỉ */
  sales: Booking[];
  /** Request hẹn follow-up trong khoảng nghỉ */
  followUps: Lead[];
}
export const OPS_LEAD_DAYS = 3;

export function workDuringLeave(userId: string, d: { requests: Lead[]; bookings: Booking[] }, start: ISODate, end: ISODate): LeaveWork {
  const live = d.bookings.filter((b) => b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED");
  const byStart = (a: Booking, b: Booking) => a.startDate.localeCompare(b.startDate);
  return {
    ops: live.filter((b) => b.opsOwnerId === userId && b.startDate <= addDays(end, OPS_LEAD_DAYS) && b.endDate >= start).sort(byStart),
    sales: live.filter((b) => b.salesId === userId && b.startDate >= start && b.startDate <= end).sort(byStart),
    followUps: d.requests.filter((r) => r.salesId === userId && isOpenRequest(r) && !!r.nextFollowUpAt && r.nextFollowUpAt >= start && r.nextFollowUpAt <= end),
  };
}

export const leaveWorkText = (w: { ops: number; sales: number; followUps: number }): string =>
  [w.ops && `${w.ops} tour đang điều hành`, w.sales && `${w.sales} khách đến`, w.followUps && `${w.followUps} follow-up`].filter(Boolean).join(" · ");
