import "server-only";
import { allBookingViews } from "@/lib/data/repo";
import { monthTours } from "@/lib/domain/finance/reports";
import { parseMonth } from "@/lib/domain/period";
import type { User } from "@/lib/domain/types";
import { canSeeBooking } from "@/lib/rbac";

/** Dòng Lãi tour theo bộ lọc trên địa chỉ (màn hình và file Excel) */
export async function tourRows(user: User, today: string, sp: { m?: string; st?: string }) {
  const month = parseMonth(sp.m, today.slice(0, 7));
  const st = sp.st === "closed" || sp.st === "open" ? sp.st : "";
  const rows = monthTours((await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking)), month, today)
    .filter((p) => (st === "closed" ? p.closed : st === "open" ? !p.closed : true))
    .sort((a, b) => a.booking.endDate.localeCompare(b.booking.endDate));
  return { month, st, rows };
}
