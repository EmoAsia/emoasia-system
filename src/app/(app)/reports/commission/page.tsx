import Link from "next/link";
import { Download } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ratePeriods, ratesAt, ratesKey } from "@/lib/domain/commission";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { money, moneyShort, pct } from "@/lib/format";
import { monthHref } from "@/lib/list-view";
import { canManageBusinessSettings, isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { canViewCommission, commissionReport } from "./_lib/data";
import { KpiTiersDialog } from "./kpi-tiers";
import { RatesDialog } from "./rate-table";

export const metadata = { title: "Hoa hồng & KPI" };

export default async function CommissionPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!canViewCommission(user)) notFound();
  const { all, month, today, kpiTiers, names, rows, sales, users } = await commissionReport(user, (await searchParams).m);
  const sum = <T,>(xs: T[], n: (x: T) => number | null | undefined) => xs.reduce((t, x) => t + (n(x) ?? 0), 0);
  const notFinal = rows.filter((r) => r.c.state !== "FINAL").length, flagged = rows.filter((r) => r.finance.marginFlag === "HIGH").length;
  const people = users.filter((u) => (all ? (u.teams ?? []).includes("SALES") || /^sales_/i.test(u.salesCode ?? "") : u.id === user.id))
    .map((u) => ({ id: u.id, name: u.name, salesCode: u.salesCode, periods: ratePeriods(u), key: ratesKey(u) }))
    .sort((a, b) => (a.salesCode ?? "~").localeCompare(b.salesCode ?? "~", "vi", { numeric: true }) || a.name.localeCompare(b.name, "vi"));
  const own = (n?: number) => (n === undefined ? "—" : money(n));

  return (
    <>
      <PageHeader
        title="Hoa hồng & KPI"
        actions={
          <>
            <Button asChild variant="outline" size="sm"><a href={`/api/reports/commission?m=${month}`}><Download /> Excel</a></Button>
            <MonthPicker value={month} current={today.slice(0, 7)} />
          </>
        }
      />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard label="Tổng hoa hồng tháng" value={moneyShort(sum(sales, (x) => x.main + x.support))} hint={`${rows.length} tour kết thúc trong tháng`} />
          <StatCard label="Tổng thưởng KPI" value={moneyShort(sum(sales, (x) => x.bonus))} info="Người bật Được thưởng KPI ở hồ sơ nhân viên. Doanh thu theo ngày chốt booking" />
          <StatCard label="Booking hoa hồng tạm tính" value={notFinal} tone={notFinal ? "warn" : "good"} info="Tour chưa kết thúc hoặc chưa chốt" />
          <StatCard label="Margin cao bất thường" value={flagged} tone={flagged ? "warn" : undefined} info="Có thể chi phí chưa nhập đủ" />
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
                {sales.map(({ s, revenue, tier, main, support, pending, paid, bonus, noEmployee, check }) => (
                  <TableRow key={s.id}>
                    <TableCell className="px-6 font-medium">{s.name}<div className="text-xs font-normal text-muted-foreground">{s.salesCode} · solo {pct(ratesAt(s, todayISO()).solo * 100)}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{money(revenue)}</TableCell>
                    <TableCell>{tier ? <ToneBadge t="green">{tier.name}</ToneBadge> : <ToneBadge t="gray">Chưa đạt</ToneBadge>}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {bonus === null ? <span className="text-muted-foreground" title={noEmployee ? undefined : "Hồ sơ nhân viên không bật thưởng KPI"}>{noEmployee ? <span className="text-xs">Chưa có hồ sơ</span> : "—"}</span> : money(bonus)}
                      {!!bonus && check && <Link href={monthHref("/bookings", month, "closedAt", { quick: "live", "f.salesId": s.id })} className="block text-xs text-amber-700 hover:underline">{check}</Link>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(main)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(support)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{money(main + support)}</TableCell>
                    <TableCell className="text-right tabular-nums">{paid ? money(paid) : "—"}</TableCell>
                    <TableCell className="pr-6 text-right">{pending > 0 ? <ToneBadge t="amber">{pending}</ToneBadge> : "—"}</TableCell>
                  </TableRow>
                ))}
                {sales.length === 0 && <TableRow><TableCell colSpan={9} className="h-16 text-center text-muted-foreground">Chưa có doanh thu hay hoa hồng trong tháng.</TableCell></TableRow>}
              </TableBody>
              {sales.length > 1 && (
                <TableFooter>
                  <TableRow>
                    <TableCell className="px-6">Tổng</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.revenue))}</TableCell>
                    <TableCell />
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.bonus))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.main))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.support))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.main + x.support))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(sales, (x) => x.paid))}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableFooter>
              )}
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
                {rows.map(({ b, finance: f, c, seen, paidMonth, paidDiff }) => (
                  <TableRow key={b.id}>
                    <TableCell className="px-6"><Link href={`/bookings/${b.id}`} className="font-mono text-[13px] hover:underline">{b.code}</Link></TableCell>
                    <TableCell>{fmtDate(b.endDate)}</TableCell>
                    <TableCell className="whitespace-nowrap">{names.get(b.salesId)}{b.supportSalesId && <div className="text-xs text-muted-foreground">+ {names.get(b.supportSalesId)}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.price)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(f.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.noCost ? <span className="text-muted-foreground">Chưa có chi phí</span> : money(c.profit)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", f.marginFlag === "HIGH" && "text-amber-700", f.marginFlag === "LOW" && "text-rose-700")}>{c.noCost ? "—" : pct(f.marginPct)}</TableCell>
                    <TableCell className="text-right tabular-nums">{own(seen.main)}</TableCell>
                    <TableCell className="text-right tabular-nums">{own(seen.support)}</TableCell>
                    <TableCell><OpsStatusBadge s={b.opsStatus} /></TableCell>
                    <TableCell className="pr-6">{c.state === "FINAL" ? <ToneBadge t="green">Chốt</ToneBadge> : <ToneBadge t="amber">Tạm tính</ToneBadge>}{paidMonth && <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">Lương {fmtMonth(paidMonth)}{paidDiff !== 0 && `, lệch ${paidDiff > 0 ? "+" : ""}${money(paidDiff)}`}</div>}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={11} className="h-20 text-center text-muted-foreground">Không có tour nào kết thúc trong tháng.</TableCell></TableRow>
                )}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={3} className="px-6">Tổng</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(rows, (r) => r.finance.price))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(rows, (r) => r.finance.cost))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(rows, (r) => r.c.profit))}</TableCell>
                    <TableCell />
                    <TableCell className="text-right tabular-nums">{money(sum(rows, (r) => r.seen.main))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(sum(rows, (r) => r.seen.support))}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tỷ lệ hoa hồng<InfoTip>% trên lợi nhuận tour, theo ngày tour kết thúc. Solo: làm một mình. Chính / Phụ: booking có sales hỗ trợ. Ngày không có dòng nào thì không có hoa hồng. Tour đã Hoàn tất giữ số đã chốt.</InfoTip></CardTitle>
            {isAdmin(user) && <CardAction><RatesDialog people={people} /></CardAction>}
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">Sales</TableHead>
                  <TableHead className="text-right">Solo</TableHead>
                  <TableHead className="text-right">Chính</TableHead>
                  <TableHead className="text-right">Phụ</TableHead>
                  <TableHead>Từ ngày</TableHead>
                  <TableHead className="pr-6">Đến ngày</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.flatMap((p) => (p.periods.length ? p.periods : [undefined]).map((x, i) => (
                  <TableRow key={`${p.id}-${i}`} className={cn(x?.to && x.to < today && "text-muted-foreground")}>
                    <TableCell className="px-6 whitespace-nowrap">{i === 0 && <><span className="font-medium text-foreground">{p.salesCode ?? p.name}</span>{p.salesCode && <span className="text-muted-foreground"> · {p.name}</span>}</>}</TableCell>
                    {([x?.solo, x?.main, x?.support]).map((r, k) => <TableCell key={k} className="text-right tabular-nums">{pct((r ?? 0) * 100)}</TableCell>)}
                    <TableCell className="tabular-nums">{x?.from ? fmtDate(x.from) : "—"}</TableCell>
                    <TableCell className="pr-6 tabular-nums">{x?.to ? fmtDate(x.to) : "—"}</TableCell>
                  </TableRow>
                )))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Bậc thưởng KPI theo doanh thu tháng<InfoTip>Doanh thu land tour (Việt Nam + nước ngoài) của booking chốt trong tháng, theo sales chính, không gồm vé máy bay. Điều kiện: khách đi hết tour, không khiếu nại lớn, công nợ thu đủ, lãi không âm; Quản lý xét khi lập bảng lương.</InfoTip></CardTitle>
            {canManageBusinessSettings(user) && <CardAction><KpiTiersDialog tiers={kpiTiers} /></CardAction>}
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead className="px-6">Mức</TableHead><TableHead className="text-right">Doanh thu từ</TableHead><TableHead className="pr-6 text-right">Thưởng</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {[...kpiTiers].sort((a, b) => a.minRevenue - b.minRevenue).map((t) => (
                  <TableRow key={t.name}>
                    <TableCell className="px-6">{t.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(t.minRevenue)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{[t.bonus ? money(t.bonus) : "", t.bonusPercent ? `${t.bonusPercent}% doanh thu` : ""].filter(Boolean).join(" + ") || "—"}</TableCell>
                  </TableRow>
                ))}
                {kpiTiers.length === 0 && <TableRow><TableCell colSpan={3} className="h-16 text-center text-muted-foreground">Chưa có bậc KPI.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
