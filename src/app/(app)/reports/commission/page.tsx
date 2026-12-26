import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { allBookingViews, db } from "@/lib/data/repo";
import { kpiRevenue, kpiTier, visibleCommission } from "@/lib/domain/commission";
import { depositState } from "@/lib/domain/booking-state";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { salesRowUsers } from "@/lib/domain/overview";
import { monthPeriodKey } from "@/lib/domain/period";
import { money, moneyShort, pct } from "@/lib/format";
import { hrData, paidCommissions } from "@/lib/hr/repo";
import { can, canManageBusinessSettings } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ExportCsvButton } from "./export-button";
import { KpiTiersDialog } from "./kpi-tiers";

export const metadata = { title: "Hoa hồng & KPI" };

export default async function CommissionPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  const all = can(user, "commission.view_all");
  if (!all && user.role !== "SALES") notFound();
  const today = todayISO();
  const current = today.slice(0, 7);
  const month = (await searchParams).m ?? current;
  const d = await db();
  const allViews = await allBookingViews(today);
  const live = allViews.filter((v) => v.booking.status !== "CANCELLED" && (v.commission.month === month || v.booking.closedAt.startsWith(month)));
  const team = all ? new Set(salesRowUsers(d.users, live.map((v) => v.booking)).map((u) => u.id)) : new Set<string>();
  const salesUsers = d.users.filter((u) => team.has(u.id) || u.id === user.id);
  const ids = new Set(salesUsers.map((u) => u.id));
  const views = allViews.filter(
    (v) => v.commission.month === month && v.commission.state !== "NONE" && (ids.has(v.booking.salesId) || ids.has(v.booking.supportSalesId ?? "")),
  );

  const [{ employees }, paidRows] = await Promise.all([hrData(), paidCommissions()]);
  const paidOf = new Map(paidRows.map((p) => [`${p.bookingId}|${p.userId}`, p]));
  /** Phần hoa hồng của booking đã vào lương: số tháng + lệch so với số hiện tại (kỳ sau bù trừ) */
  const paidText = (v: (typeof views)[number]) => {
    const parts = [v.commission.main, v.commission.support].flatMap((c) => { const p = c && (all || c.userId === user.id) && paidOf.get(`${v.booking.id}|${c.userId}`); return c && p ? [{ p, diff: Math.round(c.amount) - p.amount }] : []; });
    if (!parts.length) return undefined;
    const diff = parts.reduce((t, x) => t + x.diff, 0);
    return `Lương ${fmtMonth(parts.map((x) => x.p.month).sort().at(-1))}${v.commission.state === "FINAL" && diff ? `, lệch ${diff > 0 ? "+" : ""}${money(diff)}` : ""}`;
  };

  const perSales = salesUsers.map((s) => {
    const revenue = kpiRevenue(d.bookings, s.id, month);
    const k = kpiTier(revenue, d.kpiTiers);
    const main = views.filter((v) => v.booking.salesId === s.id).reduce((t, v) => t + v.commission.main.amount, 0);
    const sup = views.filter((v) => v.booking.supportSalesId === s.id).reduce((t, v) => t + (v.commission.support?.amount ?? 0), 0);
    const pending = views.filter((v) => (v.booking.salesId === s.id || v.booking.supportSalesId === s.id) && v.commission.state !== "FINAL").length;
    const e = employees.find((x) => x.userId === s.id);
    // Điều kiện thưởng (DESIGN 5.4) người lập lương cần để ý: booking chốt tháng này chưa cọc / lãi âm
    const closed = live.filter((v) => v.booking.salesId === s.id && v.booking.closedAt.startsWith(month));
    const noDeposit = closed.filter((v) => depositState(v.finance) !== "PAID").length, loss = closed.filter((v) => v.finance.profit < 0).length;
    const paid = views.reduce((t, v) => t + (paidOf.get(`${v.booking.id}|${s.id}`)?.amount ?? 0), 0);
    return { s, revenue, k, main, sup, pending, paid, bonus: e?.kpiEligible ? k.bonus : null, noEmployee: !e, check: [noDeposit && `${noDeposit} booking chưa cọc`, loss && `${loss} lãi âm`].filter(Boolean).join(" · ") };
  });
  const totalCom = perSales.reduce((t, x) => t + x.main + x.sup, 0);
  const totalBonus = perSales.reduce((t, x) => t + (x.bonus ?? 0), 0);
  const notFinal = views.filter((v) => v.commission.state !== "FINAL");
  const flagged = views.filter((v) => v.finance.marginFlag === "HIGH");
  // Sales chỉ thấy hoa hồng của mình: phần của sales đi cùng để trống, tổng và Excel cũng chỉ cộng phần đó
  const share = new Map(views.map((v) => [v.booking.id, visibleCommission(v.commission, user.id, all)]));
  const sum = (k: "main" | "support") => views.reduce((t, v) => t + (share.get(v.booking.id)?.[k] ?? 0), 0);
  const name = (id?: string) => d.users.find((u) => u.id === id)?.name ?? "";

  const csv = [
    ["Code", "Khách", "Ngày về", "Sales", "Sales hỗ trợ", "Giá bán", "Chi phí", "Lợi nhuận", "Margin %", "HH chính", "HH hỗ trợ", "Trạng thái HH", "Điều hành"],
    ...views.map((v) => [
      v.booking.code, v.booking.customerName, v.booking.endDate, name(v.booking.salesId), name(v.booking.supportSalesId),
      v.finance.price, v.finance.cost, v.commission.noCost ? "" : v.commission.profit, v.finance.marginPct?.toFixed(2) ?? "",
      ...(["main", "support"] as const).map((k) => { const n = share.get(v.booking.id)?.[k]; return n === undefined ? "" : Math.round(n); }),
      v.commission.state === "FINAL" ? "Chốt" : "Tạm tính", v.booking.opsStatus,
    ]),
  ];

  return (
    <>
      <PageHeader
        title={`Hoa hồng & KPI · ${fmtMonth(month)}`}
        actions={
          <>
            <ExportCsvButton rows={csv} filename={`hoa-hong-${month}.csv`} />
            <MonthPicker value={month} current={current} />
          </>
        }
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Tổng hoa hồng tháng" value={moneyShort(totalCom)} hint={`${views.length} tour kết thúc trong tháng`} />
          <StatCard label="Tổng thưởng KPI" value={moneyShort(totalBonus)} info="Người bật Được thưởng KPI ở hồ sơ nhân viên. Doanh thu theo ngày chốt booking" />
          <StatCard label="Booking hoa hồng tạm tính" value={notFinal.length} tone={notFinal.length ? "warn" : "good"} info="Tour chưa kết thúc hoặc chưa chốt" />
          <StatCard label="Margin cao bất thường" value={flagged.length} tone={flagged.length ? "warn" : undefined} info="Có thể chi phí chưa nhập đủ" />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Theo sales<InfoTip>KPI theo tháng chốt booking, trả vào lương tháng đó; Quản lý chỉnh ở phiếu lương khi chưa đủ điều kiện. Hoa hồng theo tháng tour kết thúc, vào lương khi tour đã Hoàn tất.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">Sales</TableHead>
                  <TableHead className="text-right">Doanh thu KPI</TableHead>
                  <TableHead>Bậc KPI</TableHead>
                  <TableHead className="text-right">Thưởng KPI</TableHead>
                  <TableHead className="text-right">HH chính</TableHead>
                  <TableHead className="text-right">HH hỗ trợ</TableHead>
                  <TableHead className="text-right">Tổng HH</TableHead>
                  <TableHead className="text-right">Đã vào lương</TableHead>
                  <TableHead className="pr-6 text-right">Tạm tính</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {perSales.map(({ s, revenue, k, main, sup, pending, paid, bonus, noEmployee, check }) => (
                  <TableRow key={s.id}>
                    <TableCell className="px-6 font-medium">{s.name}<div className="text-xs font-normal text-muted-foreground">{s.salesCode} · solo {pct(s.rateSolo * 100)}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{money(revenue)}</TableCell>
                    <TableCell>{k.tier ? <ToneBadge t="green">{k.tier.name}</ToneBadge> : <ToneBadge t="gray">Chưa đạt</ToneBadge>}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {bonus === null ? <span className="text-muted-foreground" title={noEmployee ? undefined : "Hồ sơ nhân viên không bật thưởng KPI"}>{noEmployee ? <span className="text-xs">Chưa có hồ sơ</span> : "—"}</span> : money(bonus)}
                      {!!bonus && check && <Link href={`/bookings?tab=all&quick=live&per=${encodeURIComponent(monthPeriodKey(month))}&pf=closedAt&f.salesId=${s.id}`} className="block text-xs text-amber-700 hover:underline">{check}</Link>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(main)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sup)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{money(main + sup)}</TableCell>
                    <TableCell className="text-right tabular-nums">{paid ? money(paid) : "—"}</TableCell>
                    <TableCell className="pr-6 text-right">{pending > 0 ? <ToneBadge t="amber">{pending}</ToneBadge> : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Chi tiết booking<InfoTip>Hoa hồng chốt khi tour đã kết thúc và được Hoàn tất tour</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">Booking</TableHead>
                  <TableHead>Ngày về</TableHead>
                  <TableHead>Sales</TableHead>
                  <TableHead className="text-right">Giá bán</TableHead>
                  <TableHead className="text-right">Chi phí</TableHead>
                  <TableHead className="text-right">LN</TableHead>
                  <TableHead className="text-right">Margin</TableHead>
                  <TableHead className="text-right">HH chính</TableHead>
                  <TableHead className="text-right">HH hỗ trợ</TableHead>
                  <TableHead>Điều hành</TableHead>
                  <TableHead className="pr-6">HH</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {views.map((v) => ({ ...v, note: paidText(v) })).map(({ booking: b, finance: f, commission: c, note }) => (
                  <TableRow key={b.id}>
                    <TableCell className="px-6"><Link href={`/bookings/${b.id}`} className="font-mono text-[13px] hover:underline">{b.code}</Link></TableCell>
                    <TableCell>{fmtDate(b.endDate)}</TableCell>
                    <TableCell className="whitespace-nowrap">{name(b.salesId)}{b.supportSalesId && <div className="text-xs text-muted-foreground">+ {name(b.supportSalesId)}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.price)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.noCost ? <span className="text-muted-foreground">Chưa có chi phí</span> : money(c.profit)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", f.marginFlag === "HIGH" && "text-amber-700", f.marginFlag === "LOW" && "text-rose-700")}>{c.noCost ? "—" : pct(f.marginPct)}</TableCell>
                    {(["main", "support"] as const).map((k) => { const n = share.get(b.id)?.[k]; return <TableCell key={k} className="text-right tabular-nums">{n === undefined ? "—" : money(n)}</TableCell>; })}
                    <TableCell><OpsStatusBadge s={b.opsStatus} /></TableCell>
                    <TableCell className="pr-6">{c.state === "FINAL" ? <ToneBadge t="green">Chốt</ToneBadge> : <ToneBadge t="amber">Tạm tính</ToneBadge>}{note && <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{note}</div>}</TableCell>
                  </TableRow>
                ))}
                {views.length === 0 && (
                  <TableRow><TableCell colSpan={11} className="h-20 text-center text-muted-foreground">Không có tour nào kết thúc trong tháng.</TableCell></TableRow>
                )}
              </TableBody>
              {views.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={3} className="px-6">Tổng</TableCell>
                    <TableCell className="text-right tabular-nums">{money(views.reduce((t, v) => t + v.finance.price, 0))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(views.reduce((t, v) => t + v.finance.cost, 0))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(views.reduce((t, v) => t + v.commission.profit, 0))}</TableCell>
                    <TableCell />
                    <TableCell className="text-right tabular-nums">{money(sum("main"))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum("support"))}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Bậc thưởng KPI theo doanh thu tháng<InfoTip>Doanh thu = tổng giá bán các booking chốt trong tháng. Điều kiện: khách đi hết tour, không khiếu nại lớn, công nợ thu đủ, lãi không âm; Quản lý xét khi lập bảng lương.</InfoTip></CardTitle>
            {canManageBusinessSettings(user) && <CardAction><KpiTiersDialog tiers={d.kpiTiers} /></CardAction>}
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead className="px-6">Mức</TableHead><TableHead className="text-right">Doanh thu từ</TableHead><TableHead className="pr-6 text-right">Thưởng</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {[...d.kpiTiers].sort((a, b) => a.minRevenue - b.minRevenue).map((t) => (
                  <TableRow key={t.name}>
                    <TableCell className="px-6">{t.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(t.minRevenue)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{[t.bonus ? money(t.bonus) : "", t.bonusPercent ? `${t.bonusPercent}% doanh thu` : ""].filter(Boolean).join(" + ") || "—"}</TableCell>
                  </TableRow>
                ))}
                {d.kpiTiers.length === 0 && <TableRow><TableCell colSpan={3} className="h-16 text-center text-muted-foreground">Chưa có bậc KPI.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
