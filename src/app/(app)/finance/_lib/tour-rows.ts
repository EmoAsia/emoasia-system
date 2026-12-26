import "server-only";
import { computeView, type CoreDB } from "@/lib/data/repo";
import { inTourReport, tourMonth, tourProfit } from "@/lib/domain/finance/reports";
import type { User } from "@/lib/domain/types";
import { canSeeBooking } from "@/lib/rbac";

/** Dòng Lãi tour theo bộ lọc trên địa chỉ (màn hình và file Excel) */
export function tourRows(d: CoreDB, user: User, today: string, sp: { m?: string; st?: string }) {
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : today.slice(0, 7);
  const st = sp.st === "closed" || sp.st === "open" ? sp.st : "" as const;
  const rows = d.bookings
    .filter((b) => canSeeBooking(user, b) && tourMonth(b) === month)
    .map((b) => ({ b, f: computeView(d, b, today).finance }))
    .filter(({ b, f }) => inTourReport(b, f, today))
    .map(({ b, f }) => tourProfit(b, f))
    .filter((p) => (st === "closed" ? p.closed : st === "open" ? !p.closed : true))
    .sort((a, b) => a.booking.endDate.localeCompare(b.booking.endDate));
  return { month, st, rows };
}
