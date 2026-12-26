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

/** Việc của một người rơi vào khoảng nghỉ — người duyệt đơn nghỉ biết cần ai làm thay */
export function workDuringLeave(userId: string, d: { requests: Lead[]; bookings: Booking[] }, start: ISODate, end: ISODate): string {
  const live = d.bookings.filter((b) => b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED");
  const ops = live.filter((b) => b.opsOwnerId === userId && b.startDate <= end && b.endDate >= start).length;
  const sales = live.filter((b) => b.salesId === userId && b.startDate >= start && b.startDate <= end).length;
  const followUps = d.requests.filter((r) => r.salesId === userId && isOpenRequest(r) && !!r.nextFollowUpAt && r.nextFollowUpAt >= start && r.nextFollowUpAt <= end).length;
  return [ops && `${ops} tour đang điều hành`, sales && `${sales} khách đến`, followUps && `${followUps} follow-up`].filter(Boolean).join(" · ");
}
