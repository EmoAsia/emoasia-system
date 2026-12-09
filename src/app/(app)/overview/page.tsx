import { notFound } from "next/navigation";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { requestUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { MonthPicker } from "@/components/month-picker";
import { StatCard } from "@/components/stat-card";
import { FollowUpAlert, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { allBookingViews, db } from "@/lib/data/repo";
import { kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { followUpBySales, type FollowUpSalesRow } from "@/lib/domain/follow-up";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { money, moneyShort, pct } from "@/lib/format";
import { can, canSeeBooking, canSeeRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Tổng quan" };
export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (user.role === "USER") notFound();
  const today = todayISO();
  const current = today.slice(0, 7);
  const month = (await searchParams).m ?? current;
  return (
    <>
      <PageHeader title={`Tổng quan · Tháng ${fmtMonth(month)}`} actions={<MonthPicker value={month} current={current} />} />
      <PageBody>
        {user.role === "SALES" ? (
          <SalesDashboard user={user} month={month} today={today} />
        ) : user.role === "OPERATOR" || user.role === "OPS_MANAGER" ? (
          <OpsDashboard user={user} today={today} />
        ) : user.role === "MARKETING" ? (
          <MarketingDashboard month={month} />
        ) : (
          <CompanyDashboard user={user} month={month} today={today} />
        )}
      </PageBody>
    </>
  );
}

async function SalesDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const reqs = d.requests.filter((r) => r.salesId === user.id && r.receivedAt.startsWith(month));
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const closed = views.filter((v) => v.booking.salesId === user.id && v.booking.closedAt.startsWith(month) && v.booking.status !== "CANCELLED");
  const revenue = kpiRevenue(d.bookings, user.id, month);
  const kpi = kpiTier(revenue, d.kpiTiers);
  const target = user.kpiTarget || 120_000_000;
  const comm = views.filter((v) => v.commission.month === month);
  const commMain = comm.filter((v) => v.booking.salesId === user.id).reduce((t, v) => t + v.commission.main.amount, 0);
  const commSup = comm.filter((v) => v.booking.supportSalesId === user.id).reduce((t, v) => t + (v.commission.support?.amount ?? 0), 0);
  const allFinal = comm.length > 0 && comm.every((v) => v.commission.state === "FINAL");
  const due = d.requests
    .filter((r) => r.salesId === user.id && r.nextFollowUpAt && r.nextFollowUpAt <= today && !["WON", "LOST"].includes(r.status))
    .sort((a, b) => (a.nextFollowUpAt! < b.nextFollowUpAt! ? -1 : 1));
  const upcoming = views
    .filter((v) => v.booking.startDate >= today && v.booking.status !== "CANCELLED")
    .sort((a, b) => (a.booking.startDate < b.booking.startDate ? -1 : 1))
    .slice(0, 6);

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Requests nhận trong tháng" value={reqs.length} hint={`${reqs.filter((r) => r.receivedAt === today).length} request hôm nay`} />
        <StatCard
          label="Booking chốt / tỷ lệ chốt"
          value={`${closed.length} · ${pct(reqs.length ? (closed.length / reqs.length) * 100 : null)}`}
          info="Booking có ngày chốt trong tháng / request nhận trong tháng"
        />
        <StatCard label="Doanh thu KPI (theo ngày chốt)" value={moneyShort(revenue)} tone={revenue >= target ? "good" : undefined}>
          <Progress value={Math.min(100, (revenue / target) * 100)} />
          <div>
            {kpi.tier ? (
              <>Đạt <b>{kpi.tier.name}</b> · thưởng {money(kpi.bonus)}đ</>
            ) : (
              <>Còn {moneyShort(target - revenue)} để đạt KPI {moneyShort(target)}</>
            )}
            {kpi.next && kpi.tier && <> · còn {moneyShort(kpi.next.minRevenue - revenue)} tới {kpi.next.name}</>}
          </div>
        </StatCard>
        <StatCard
          label="Hoa hồng tháng (theo ngày tour kết thúc)"
          value={moneyShort(commMain + commSup)}
          hint={
            <>
              Chính {money(commMain)}đ · Hỗ trợ {money(commSup)}đ ·{" "}
              {allFinal ? <ToneBadge t="green">Đã chốt</ToneBadge> : <ToneBadge t="amber">Tạm tính</ToneBadge>}
            </>
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Follow-up cần làm</CardTitle>
            <CardDescription>Quá hạn và hôm nay</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableBody>
                {due.length === 0 && (
                  <TableRow>
                    <TableCell className="px-6 text-muted-foreground">Không có follow-up nào cần làm 🎉</TableCell>
                  </TableRow>
                )}
                {due.slice(0, 8).map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="px-6">
                      <Link href={requestUrl(r)} className="font-medium hover:underline">{r.customerName}</Link>
                      <div className="text-xs text-muted-foreground">{r.code}</div>
                    </TableCell>
                    <TableCell className="hidden text-right sm:table-cell">{fmtDate(r.nextFollowUpAt)}</TableCell>
                    <TableCell className="pr-6 text-right"><FollowUpAlert date={r.nextFollowUpAt} today={today} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <UpcomingTours title="Tour sắp khởi hành của tôi" views={upcoming} />
      </div>
    </>
  );
}

function UpcomingTours({ title, views }: { title: string; views: Awaited<ReturnType<typeof allBookingViews>> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableBody>
            {views.map(({ booking: b }) => (
              <TableRow key={b.id}>
                <TableCell className="px-6">
                  <Link href={`/bookings/${b.id}`} className="font-medium hover:underline">{b.code}</Link>
                  <div className="text-xs text-muted-foreground">{b.customerName} · {b.adults + b.children} khách</div>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{fmtDate(b.startDate)}</TableCell>
                <TableCell className="pr-6 text-right"><OpsStatusBadge s={b.opsStatus} /><div className="mt-1 text-xs text-muted-foreground sm:hidden">{fmtDate(b.startDate)}</div></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

async function CompanyDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const active = views.filter((v) => v.booking.status !== "CANCELLED");
  const closed = active.filter((v) => v.booking.closedAt.startsWith(month));
  const ending = active.filter((v) => v.commission.month === month);
  const reqs = d.requests.filter((r) => canSeeRequest(user, r) && r.receivedAt.startsWith(month));
  const revenueClosed = closed.reduce((t, v) => t + v.finance.price, 0);
  const revenueEnding = ending.reduce((t, v) => t + v.finance.price, 0);
  const profitEnding = ending.reduce((t, v) => t + v.finance.profit, 0);
  const receivable = active.reduce((t, v) => t + Math.max(0, v.finance.receivable), 0);
  const flagged = active.filter((v) => v.finance.marginFlag);
  const notCompleted = ending.filter((v) => v.booking.opsStatus !== "COMPLETED");
  const salesUsers = d.users.filter((u) => (u.teams ?? []).includes("SALES"));

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Doanh thu chốt trong tháng" value={moneyShort(revenueClosed)} hint={`${closed.length} booking chốt · ${reqs.length} request mới · tỷ lệ ${pct(reqs.length ? (closed.length / reqs.length) * 100 : null)}`} />
        <StatCard label="Doanh thu tour kết thúc trong tháng" value={moneyShort(revenueEnding)} hint={`${ending.length} tour`} />
        <StatCard
          label="Lợi nhuận tour kết thúc trong tháng"
          value={moneyShort(profitEnding)}
          hint={<>Margin TB {pct(revenueEnding ? (profitEnding / revenueEnding) * 100 : null)} · {notCompleted.length > 0 ? <span className="text-amber-600">{notCompleted.length} tour chưa điều xong</span> : "tất cả đã điều xong"}</>}
        />
        <StatCard label="Còn phải thu của khách" value={moneyShort(receivable)} tone={receivable > 0 ? "warn" : undefined} info="Tất cả booking đang hoạt động" />
      </div>

      {flagged.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/50 dark:bg-amber-950/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-700"><AlertTriangle className="size-4" /> Booking cần kiểm tra margin<InfoTip>Margin cao bất thường khi điều hành chưa điều xong (chi phí có thể chưa nhập đủ), hoặc thấp hơn mức tối thiểu.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableBody>
                {flagged.map(({ booking: b, finance: f }) => (
                  <TableRow key={b.id}>
                    <TableCell className="px-6"><Link href={`/bookings/${b.id}`} className="font-medium hover:underline">{b.code}</Link></TableCell>
                    <TableCell className="tabular-nums">{pct(f.marginPct)}</TableCell>
                    <TableCell>{f.marginFlag === "HIGH" ? <ToneBadge t="amber">Cao bất thường</ToneBadge> : <ToneBadge t="red">Dưới {f.minMargin}%</ToneBadge>}</TableCell>
                    <TableCell className="pr-6 text-right"><OpsStatusBadge s={b.opsStatus} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Theo sales · tháng {fmtMonth(month)}<InfoTip>Doanh thu KPI theo ngày chốt · hoa hồng theo tháng tour kết thúc</InfoTip></CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-6">Sales</TableHead>
                <TableHead className="text-right">Request</TableHead>
                <TableHead className="text-right">Chốt</TableHead>
                <TableHead className="text-right">Doanh thu KPI</TableHead>
                <TableHead>Bậc KPI</TableHead>
                <TableHead className="pr-6 text-right">Hoa hồng</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {salesUsers.map((s) => {
                const rev = kpiRevenue(d.bookings, s.id, month);
                const k = kpiTier(rev, d.kpiTiers);
                const com = ending.reduce(
                  (t, v) => t + (v.booking.salesId === s.id ? v.commission.main.amount : 0) + (v.booking.supportSalesId === s.id ? v.commission.support?.amount ?? 0 : 0),
                  0,
                );
                return (
                  <TableRow key={s.id}>
                    <TableCell className="px-6 font-medium">{s.name}<div className="text-xs text-muted-foreground">{s.salesCode}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{d.requests.filter((r) => r.salesId === s.id && r.receivedAt.startsWith(month)).length}</TableCell>
                    <TableCell className="text-right tabular-nums">{closed.filter((v) => v.booking.salesId === s.id).length}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(rev)}</TableCell>
                    <TableCell>{k.tier ? <ToneBadge t="green">{k.tier.name}</ToneBadge> : <ToneBadge t="gray">Chưa đạt</ToneBadge>}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{money(com)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {can(user, "request.view_all") && (
        <FollowUpCard
          rows={followUpBySales(salesUsers.map((u) => u.id), d.requests.filter((r) => canSeeRequest(user, r)), d.followUps, today, month)}
          names={new Map(salesUsers.map((u) => [u.id, u.name]))}
          month={month}
        />
      )}
      {can(user, "dashboard.company") && (
        <p className="text-xs text-muted-foreground">
          <Link href="/bookings" className="inline-flex items-center gap-1 hover:underline">Xem tất cả booking <ArrowRight className="size-3" /></Link>
        </p>
      )}
    </>
  );
}

const avgFmt = (x: number | null) => (x === null ? "—" : x.toLocaleString("vi-VN", { maximumFractionDigits: 1 }));
/** Số cần chú ý: tô đỏ khi > 0 */
const Warn = ({ n }: { n: number }) => <span className={n > 0 ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground"}>{n}</span>;

function FollowUpCard({ rows, names, month }: { rows: FollowUpSalesRow[]; names: Map<string, string>; month: string }) {
  const shown = rows.filter((r) => r.open || r.won || r.lost);
  if (!shown.length) return null;
  const sum = (k: "open" | "overdue" | "unscheduled" | "neverFollowed" | "won" | "lost" | "lostNoFollowUp") => shown.reduce((t, r) => t + r[k], 0);
  const wAvg = (n: "open" | "won" | "lost", a: "avgOpen" | "avgWon" | "avgLost") => {
    const tot = sum(n);
    return tot ? shown.reduce((t, r) => t + (r[a] ?? 0) * r[n], 0) / tot : null;
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Follow-up theo sales · chốt / mất: request nhận {fmtMonth(month)}
          <InfoTip>
            Đang mở: request chưa chốt / chưa mất, tính tới hôm nay. &quot;Chưa FL&quot; bỏ qua request mới chưa liên hệ. Chốt / mất: request nhận trong tháng {fmtMonth(month)} đã có kết quả, kèm số lần follow-up trung bình.
            Lọc danh sách ở Requests (bộ lọc Follow-up / Số lần FL).
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="px-6">Sales</TableHead>
              <TableHead className="text-right">Đang mở</TableHead>
              <TableHead className="text-right">Quá hạn</TableHead>
              <TableHead className="text-right">Chưa đặt lịch</TableHead>
              <TableHead className="text-right">Chưa FL</TableHead>
              <TableHead className="text-right">TB FL đang mở</TableHead>
              <TableHead className="border-l text-right">Chốt · TB FL</TableHead>
              <TableHead className="text-right">Mất · TB FL</TableHead>
              <TableHead className="pr-6 text-right">Mất khi chưa FL</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...shown.map((r) => ({ ...r, name: names.get(r.salesId) ?? "?" })), {
              salesId: "__total", name: "Tổng", open: sum("open"), overdue: sum("overdue"), unscheduled: sum("unscheduled"), neverFollowed: sum("neverFollowed"),
              avgOpen: wAvg("open", "avgOpen"), won: sum("won"), avgWon: wAvg("won", "avgWon"), lost: sum("lost"), avgLost: wAvg("lost", "avgLost"), lostNoFollowUp: sum("lostNoFollowUp"),
            }].map((r) => (
              <TableRow key={r.salesId} className={r.salesId === "__total" ? "bg-muted/40 font-medium" : undefined}>
                <TableCell className="px-6 font-medium">{r.name}</TableCell>
                <TableCell className="text-right tabular-nums">{r.open}</TableCell>
                <TableCell className="text-right tabular-nums"><Warn n={r.overdue} /></TableCell>
                <TableCell className="text-right tabular-nums"><Warn n={r.unscheduled} /></TableCell>
                <TableCell className="text-right tabular-nums"><Warn n={r.neverFollowed} /></TableCell>
                <TableCell className="text-right tabular-nums">{avgFmt(r.avgOpen)}</TableCell>
                <TableCell className="border-l text-right tabular-nums">{r.won} · {avgFmt(r.avgWon)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.lost} · {avgFmt(r.avgLost)}</TableCell>
                <TableCell className="pr-6 text-right tabular-nums"><Warn n={r.lostNoFollowUp} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

async function OpsDashboard({ user, today }: { user: User; today: string }) {
  const views = (await allBookingViews(today)).filter((v) => v.booking.status !== "CANCELLED" && canSeeBooking(user, v.booking));
  const inProgress = views.filter((v) => v.booking.opsStatus === "IN_PROGRESS");
  const pending = views.reduce((t, v) => t + v.finance.pendingServices, 0);
  const running = views.filter((v) => v.booking.startDate <= today && v.booking.endDate >= today);
  const upcoming = views
    .filter((v) => v.booking.startDate > today && v.booking.opsStatus !== "NOT_SENT")
    .sort((a, b) => (a.booking.startDate < b.booking.startDate ? -1 : 1))
    .slice(0, 8);
  const supplierDue = views.reduce((t, v) => t + Math.max(0, v.finance.supplierDue), 0);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Tour đang chạy" value={running.length} />
        <StatCard label="Booking đang điều" value={inProgress.length} tone={inProgress.length ? "warn" : undefined} />
        <StatCard label="Dịch vụ chưa xác nhận" value={pending} tone={pending ? "warn" : undefined} />
        <StatCard label="Còn phải trả nhà cung cấp" value={moneyShort(supplierDue)} />
      </div>
      <UpcomingTours title="Tour sắp khởi hành" views={upcoming} />
    </>
  );
}

async function MarketingDashboard({ month }: { month: string }) {
  const reqs = (await db()).requests.filter((r) => r.receivedAt.startsWith(month));
  const bySource = new Map<string, { total: number; won: number }>();
  for (const r of reqs) {
    const k = r.source ?? "Không rõ";
    const e = bySource.get(k) ?? { total: 0, won: 0 };
    e.total++;
    if (r.status === "WON") e.won++;
    bySource.set(k, e);
  }
  const rows = [...bySource.entries()].sort((a, b) => b[1].total - a[1].total);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Request trong tháng" value={reqs.length} />
        <StatCard label="Chưa chia sales / mới" value={reqs.filter((r) => r.status === "NEW").length} />
        <StatCard label="Đã chốt" value={reqs.filter((r) => r.status === "WON").length} />
      </div>
      <Card>
        <CardHeader><CardTitle>Request theo nguồn</CardTitle></CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-6">Nguồn</TableHead>
                <TableHead className="text-right">Request</TableHead>
                <TableHead className="text-right">Chốt</TableHead>
                <TableHead className="pr-6 text-right">Tỷ lệ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="px-6">{k}</TableCell>
                  <TableCell className="text-right tabular-nums">{v.total}</TableCell>
                  <TableCell className="text-right tabular-nums">{v.won}</TableCell>
                  <TableCell className="pr-6 text-right tabular-nums">{pct((v.won / v.total) * 100)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
