import "server-only";
import { allBookingViews, db } from "@/lib/data/repo";
import { depositState, isSale } from "@/lib/domain/booking-state";
import { kpiRevenue, kpiTier, visibleCommission } from "@/lib/domain/commission";
import { todayISO } from "@/lib/domain/dates";
import { salesRowUsers } from "@/lib/domain/overview";
import { parseMonth } from "@/lib/domain/period";
import type { User } from "@/lib/domain/types";
import { hrData, paidCommissions } from "@/lib/hr/repo";
import { can } from "@/lib/rbac";

/** Ai mở được Hoa hồng & KPI: người xem hoa hồng cả đội, và sales (chỉ phần của mình) */
export const canViewCommission = (user: User) => can(user, "commission.view_all") || (user.active && user.role === "SALES");

/** Số Hoa hồng & KPI của một tháng, đã lọc theo quyền người xem — màn hình và file Excel dùng chung */
export async function commissionReport(user: User, m?: string) {
  const all = can(user, "commission.view_all"), today = todayISO();
  const month = parseMonth(m, today.slice(0, 7));
  const [d, allViews, { employees }, paidRows] = await Promise.all([db(), allBookingViews(today), hrData(), paidCommissions()]);
  const paidOf = new Map(paidRows.map((p) => [`${p.bookingId}|${p.userId}`, p]));
  const names = new Map(d.users.map((u) => [u.id, u.name]));

  const rows = allViews.flatMap(({ booking: b, finance, commission: c }) => {
    const seen = c.month === month && c.state !== "NONE" ? visibleCommission(c, user.id, all) : undefined;
    if (!seen) return [];
    // Phần đã vào lương + lệch so với số hiện tại (kỳ sau bù trừ), chỉ của phần người xem thấy
    const paid = [c.main, c.support].flatMap((x) => { const p = x && (all || x.userId === user.id) ? paidOf.get(`${b.id}|${x.userId}`) : undefined; return x && p ? [{ month: p.month, diff: Math.round(x.amount) - p.amount }] : []; });
    return [{ b, finance, c, seen, paidMonth: paid.map((x) => x.month).sort().at(-1), paidDiff: c.state === "FINAL" ? paid.reduce((t, x) => t + x.diff, 0) : 0 }];
  });

  const closed = allViews.filter((v) => isSale(v.booking) && v.booking.closedAt.startsWith(month));
  const people = all ? salesRowUsers(d.users, [...rows.map((r) => r.b), ...closed.map((v) => v.booking)]) : d.users.filter((u) => u.id === user.id);
  const sales = people
    .map((s) => {
      const own = rows.flatMap((r) => { const x = visibleCommission(r.c, s.id, false); return x ? [{ ...x, r }] : []; });
      const revenue = kpiRevenue(d.bookings, s.id, month), k = kpiTier(revenue, d.kpiTiers);
      const e = employees.find((x) => x.userId === s.id);
      // Điều kiện thưởng (DESIGN 5.4) người lập lương cần để ý: booking chốt tháng này chưa cọc / lãi âm
      const mine = closed.filter((v) => v.booking.salesId === s.id);
      const noDeposit = mine.filter((v) => depositState(v.finance) !== "PAID").length, loss = mine.filter((v) => v.finance.profit < 0).length;
      return {
        s, revenue, tier: k.tier,
        main: own.reduce((t, x) => t + (x.main ?? 0), 0),
        support: own.reduce((t, x) => t + (x.support ?? 0), 0),
        pending: own.filter((x) => x.r.c.state !== "FINAL").length,
        paid: own.reduce((t, x) => t + (paidOf.get(`${x.r.b.id}|${s.id}`)?.amount ?? 0), 0),
        /** null = hồ sơ không bật thưởng KPI / chưa có hồ sơ */
        bonus: e?.kpiEligible ? k.bonus : null,
        noEmployee: !e,
        check: [noDeposit && `${noDeposit} booking chưa cọc`, loss && `${loss} lãi âm`].filter(Boolean).join(" · "),
      };
    })
    .filter((x) => !all || x.revenue || x.main || x.support || x.pending || x.paid)
    .sort((a, b) => b.main + b.support + (b.bonus ?? 0) - (a.main + a.support + (a.bonus ?? 0)) || b.revenue - a.revenue);
  return { all, month, today, kpiTiers: d.kpiTiers, names, rows, sales, users: d.users };
}
