import "server-only";
import { allBookingViews } from "@/lib/data/repo";
import { inTourReport, monthTours, tourProfit, type TourProfit } from "@/lib/domain/finance/reports";
import { awaitsSettle, isSettled } from "@/lib/domain/finance/settle";
import { parseMonth } from "@/lib/domain/period";
import type { User } from "@/lib/domain/types";
import { canSeeBooking } from "@/lib/rbac";

export const TOUR_STATES = { "": "Tất cả", open: "Tạm tính", wait: "Chờ quyết toán", settled: "Đã quyết toán" } as const;
export type TourState = keyof typeof TOUR_STATES;
export const tourState = (p: TourProfit): Exclude<TourState, ""> => (isSettled(p.booking) ? "settled" : p.closed ? "wait" : "open");

/** Dòng Lãi tour theo bộ lọc trên địa chỉ (màn hình và file Excel). Chờ quyết toán là việc phải làm nên lấy mọi tháng, tour cũ nhất trước */
export async function tourRows(user: User, today: string, sp: { m?: string; st?: string }) {
  const month = parseMonth(sp.m, today.slice(0, 7));
  const st: TourState = sp.st && sp.st in TOUR_STATES ? (sp.st as TourState) : "";
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const wait = views.filter((v) => awaitsSettle(v.booking) && inTourReport(v.booking, v.finance, today));
  const rows = (st === "wait" ? wait.map((v) => tourProfit(v.booking, v.finance)) : monthTours(views, month, today).filter((p) => !st || tourState(p) === st))
    .sort((a, b) => a.booking.endDate.localeCompare(b.booking.endDate));
  return { month, st, rows, waiting: wait.length };
}
