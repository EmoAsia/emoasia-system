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
