import { isSale } from "@/lib/domain/booking-state";
import { notFound } from "next/navigation";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { MonthPicker } from "@/components/month-picker";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { allBookingViews, db } from "@/lib/data/repo";
import { kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { followUpBySales, followUpDue, type FollowUpSalesRow } from "@/lib/domain/follow-up";
import { LOST_LABEL, isJunk, lostByReason } from "@/lib/domain/lost";
import { marginToCheck } from "@/lib/domain/booking-list";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { changePct, monthFigures, requestFunnel, salesRowUsers, winRate, type Funnel } from "@/lib/domain/overview";
import { monthPeriodKey, shiftMonth } from "@/lib/domain/period";
import { isOpenRequest, isWon, markCancelled } from "@/lib/domain/request-list";
import type { User } from "@/lib/domain/types";
import { financeEnabled } from "@/lib/features";
import { money, moneyShort, pct } from "@/lib/format";
import { hrData } from "@/lib/hr/repo";
import { can, canSeeBooking, canSeeRequest, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Tổng quan" };
export const dynamic = "force-dynamic";

type Views = Awaited<ReturnType<typeof allBookingViews>>;
type Data = Awaited<ReturnType<typeof db>>;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (user.role === "USER") notFound();
  const today = todayISO();
  const current = today.slice(0, 7);
  const month = (await searchParams).m ?? current;
  // Ops thường: số liệu hiện tại của tour mình phụ trách, không theo tháng
  const noMonth = user.role === "OPERATOR";
  return (
    <>
      <PageHeader
        title={noMonth ? "Tổng quan" : `Tổng quan · Tháng ${fmtMonth(month)}`}
        actions={noMonth ? undefined : <MonthPicker value={month} current={current} />}
      />
      <PageBody>
        {user.role === "SALES" ? (
          <SalesDashboard user={user} month={month} today={today} />
        ) : user.role === "OPERATOR" || user.role === "OPS_MANAGER" ? (
          <OpsDashboard user={user} month={month} today={today} />
        ) : user.role === "MARKETING" ? (
          <MarketingDashboard user={user} month={month} />
        ) : (
          <CompanyDashboard user={user} month={month} today={today} />
        )}
      </PageBody>
    </>
  );
}

/* ---------- dùng chung ---------- */

const enc = encodeURIComponent;
/** Link sang danh sách lọc sẵn theo tháng (DataTable đọc ?per=&pf=&quick=&f.<cột>=). Mở tab Tất cả: số tháng gồm cả request đã chốt / mất */
const listHref = (path: string, month: string, field: string, extra: Record<string, string> = {}) =>
  `${path}?per=${enc(monthPeriodKey(month))}&pf=${field}${Object.entries({ tab: "all", ...extra }).map(([k, v]) => `&${k}=${enc(v)}`).join("")}`;
const monthShort = (month: string) => `T${Number(month.slice(5))}`;

/** ▲ / ▼ % so với tháng trước */
function Delta({ cur, prev, month }: { cur: number; prev: number; month: string }) {
  const p = changePct(cur, prev);
  const label = `so với ${monthShort(shiftMonth(month, -1))}`;
  if (p === null) return cur ? <span>{label}: 0</span> : null;
  if (Math.abs(p) < 0.5) return <span>= {label}</span>;
  const up = p > 0;
  return (
    <span className={up ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
      {up ? "▲" : "▼"} {Math.abs(p).toFixed(0)}% {label}
    </span>
  );
}
const Dot = () => <span className="text-muted-foreground/60"> · </span>;

function quotedRequestIds(d: Data): Set<string> {
  return new Set(d.quotes.filter((q) => q.status === "SENT" || q.status === "ACCEPTED" || q.customerConfirmedAt).flatMap((q) => (q.requestId ? [q.requestId] : [])));
}

/** Thẻ KPI cá nhân (doanh thu theo ngày chốt so với chỉ tiêu); số tiền thưởng chỉ hiện khi hồ sơ nhân viên bật thưởng KPI */
async function KpiCard({ user, d, month }: { user: User; d: Data; month: string }) {
  const revenue = kpiRevenue(d.bookings, user.id, month);
  const kpi = kpiTier(revenue, d.kpiTiers);
  const target = user.kpiTarget || 120_000_000;
  const eligible = (await hrData()).employees.some((e) => e.userId === user.id && e.kpiEligible);
  return (
    <StatCard label="KPI của tôi (theo ngày chốt)" value={moneyShort(revenue)} tone={revenue >= target ? "good" : undefined}>
      <Progress aria-label="Tiến độ KPI tháng" value={Math.min(100, (revenue / target) * 100)} />
      <div>
        {kpi.tier ? (
          <>Đạt <b>{kpi.tier.name}</b>{eligible && <> · thưởng {money(kpi.bonus)}đ</>}</>
        ) : (
          revenue >= target ? <>Đạt KPI {moneyShort(target)}</> : <>Còn {moneyShort(target - revenue)} để đạt KPI {moneyShort(target)}</>
        )}
        {kpi.next && kpi.tier && <> · còn {moneyShort(kpi.next.minRevenue - revenue)} tới {kpi.next.name}</>}
      </div>
    </StatCard>
  );
}

/** Phễu request nhận trong tháng */
function FunnelCard({ f, prev, month, reasons }: { f: Funnel; prev: Funnel; month: string; /** Request không chốt theo lý do */ reasons: ReturnType<typeof lostByReason> }) {
  const extra: Record<string, string> = {};
  const steps = [
    { label: "Request nhận", n: f.received, href: listHref("/requests", month, "receivedAt", extra) },
    { label: "Đã liên hệ", n: f.contacted },
    { label: "Đã báo giá", n: f.quoted },
    { label: "Chốt", n: f.won, href: listHref("/requests", month, "receivedAt", { ...extra, quick: "won" }), good: true },
  ];
  const rate = (n: number) => (f.received - f.junk > 0 ? Math.min(100, (n / (f.received - f.junk)) * 100) : 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Phễu request nhận tháng {fmtMonth(month)}
          <InfoTip>
            Chỉ tính các request nhận trong tháng: đã liên hệ = đã khác trạng thái Mới; đã báo giá = đã gửi báo giá.
            Tỷ lệ tính trên request nhận trừ trùng / spam; tháng gần đây còn tăng dần khi request được chốt.
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {steps.map((s) => {
            const body = (
              <>
                <div className="text-xs text-muted-foreground">{s.label}</div>
                <div className={`text-xl font-semibold tabular-nums ${s.good ? "text-emerald-700 dark:text-emerald-400" : ""}`}>{s.n}</div>
                <div className="mt-1 h-1.5 rounded-full bg-muted">
                  <div className={`h-1.5 rounded-full ${s.good ? "bg-emerald-500" : "bg-primary/70"}`} style={{ width: `${rate(s.n)}%` }} />
                </div>
                <div className="mt-1 text-xs text-muted-foreground tabular-nums">{f.received ? pct(rate(s.n)) : "—"}</div>
              </>
            );
            return s.href ? (
              <Link key={s.label} href={s.href} className="rounded-lg border p-3 transition-colors hover:bg-muted/40">{body}</Link>
            ) : (
              <div key={s.label} className="rounded-lg border p-3">{body}</div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Tỷ lệ chốt <b className="text-foreground">{pct(f.winRate)}</b>{prev.winRate !== null && <> ({monthShort(shiftMonth(month, -1))}: {pct(prev.winRate)})</>}</span>
          <span>Request nhận: <Delta cur={f.received} prev={prev.received} month={month} /></span>
          {f.cancelled > 0 && <span>Booking huỷ {f.cancelled}</span>}
          <span>Đang mở {f.open}</span>
        </div>
        {reasons.length > 0 && (
          <div className="border-t pt-3">
            <Link href={listHref("/requests", month, "receivedAt", { tab: "lost" })} className="text-sm font-medium hover:underline">Không chốt {f.lost}</Link>
            <ul className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {reasons.map(({ code, n }) => (
                <li key={code}>
                  <Link href={listHref("/requests", month, "receivedAt", { tab: "lost", "f.lostCode": code })} className="grid grid-cols-[9rem_1fr_auto] items-center gap-3 text-sm hover:underline">
                    <span className="truncate text-muted-foreground">{LOST_LABEL[code]}</span>
                    <span className="h-1.5 rounded-full bg-muted"><i className="block h-1.5 rounded-full bg-rose-400" style={{ width: `${(n / reasons[0].n) * 100}%` }} /></span>
                    <b className="tabular-nums">{n}</b>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Booking có margin bất thường */
function MarginCard({ views, names, today }: { views: Views; names: Map<string, string>; today: string }) {
  const flagged = views.filter((v) => marginToCheck(v.booking, v.finance.marginFlag, today)).sort((a, b) => a.booking.startDate.localeCompare(b.booking.startDate));
  if (!flagged.length) return null;
  return (
    <Card className="border-amber-300 bg-amber-50/50 dark:bg-amber-950/20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-amber-700">
          <AlertTriangle className="size-4" /> Booking cần kiểm tra margin · {flagged.length}
          <InfoTip>Margin cao bất thường khi tour chưa chốt (chi phí có thể chưa nhập đủ), hoặc thấp hơn mức tối thiểu. Chỉ tính booking chưa hoàn tất tour, chưa về quá 30 ngày.</InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableBody>
            {flagged.slice(0, 10).map(({ booking: b, finance: f }) => (
              <TableRow key={b.id}>
                <TableCell className="px-6">
                  <Link href={`/bookings/${b.id}`} className="font-medium hover:underline">{b.code}</Link>
                  <div className="text-xs text-muted-foreground">{names.get(b.salesId) ?? "—"} · đến {fmtDate(b.startDate)}</div>
                </TableCell>
                <TableCell className="text-right">
                  <div className="tabular-nums">{pct(f.marginPct)}</div>
                  {f.marginFlag === "HIGH" ? <ToneBadge t="amber">Cao bất thường</ToneBadge> : <ToneBadge t="red">Dưới {f.minMargin}%</ToneBadge>}
                </TableCell>
                <TableCell className="hidden pr-6 text-right sm:table-cell"><OpsStatusBadge s={b.opsStatus} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {flagged.length > 10 && <div className="px-6 pt-3"><Link href="/bookings?tab=all&quick=margin" className="text-sm font-medium text-primary hover:underline">Xem tất cả ({flagged.length})</Link></div>}
      </CardContent>
    </Card>
  );
}

function UpcomingTours({ title, views }: { title: string; views: Views }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableBody>
            {views.length === 0 && (
              <TableRow><TableCell className="px-6 text-muted-foreground">Không có tour sắp khởi hành</TableCell></TableRow>
            )}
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

/* ---------- Sales ---------- */

async function SalesDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const prevM = shiftMonth(month, -1);
  const mine = markCancelled(d.requests.filter((r) => r.salesId === user.id), d.bookings);
  const quoted = quotedRequestIds(d);
  const f = requestFunnel(mine, month, quoted);
  const fPrev = requestFunnel(mine, prevM, quoted);
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const comm = views.filter((v) => isSale(v.booking) && v.commission.month === month);
  const commMain = comm.filter((v) => v.booking.salesId === user.id).reduce((t, v) => t + v.commission.main.amount, 0);
  const commSup = comm.filter((v) => v.booking.supportSalesId === user.id).reduce((t, v) => t + (v.commission.support?.amount ?? 0), 0);
  const allFinal = comm.length > 0 && comm.every((v) => v.commission.state === "FINAL");
  const open = mine.filter((r) => !["WON", "LOST"].includes(r.status));
  const fuDue = open.filter((r) => followUpDue(r, today)).length;
  const upcoming = views
    .filter((v) => v.booking.startDate >= today && v.booking.status !== "CANCELLED")
    .sort((a, b) => (a.booking.startDate < b.booking.startDate ? -1 : 1))
    .slice(0, 6);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Request nhận trong tháng"
          value={f.received}
          hint={<Delta cur={f.received} prev={fPrev.received} month={month} />}
          href={listHref("/requests", month, "receivedAt")}
        />
        <StatCard
          label="Đã chốt / tỷ lệ chốt"
          value={`${f.won} · ${pct(f.winRate)}`}
          info="Request nhận trong tháng đã chốt / số request nhận trong tháng (trừ trùng, spam)"
          href={listHref("/requests", month, "receivedAt", { quick: "won" })}
        />
        <KpiCard user={user} d={d} month={month} />
        <StatCard
          label="Hoa hồng tháng"
          value={moneyShort(commMain + commSup)}
          info="Theo tháng tour kết thúc"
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
            <CardTitle>Request của tôi đang mở · {open.length}</CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableBody>
                {(["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP"] as const).map((s) => (
                  <TableRow key={s}>
                    <TableCell className="px-6">
                      <Link href={`/requests?tab=all&f.status=${s}`} className="hover:underline">{REQUEST_STATUS_LABEL[s]}</Link>
                    </TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{open.filter((r) => r.status === s).length}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="px-6">
                    <Link href="/requests?tab=open&quick=fu_due" className="hover:underline">Follow-up đến hạn</Link>
                  </TableCell>
                  <TableCell className="pr-6 text-right tabular-nums"><Warn n={fuDue} /></TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <UpcomingTours title="Tour sắp khởi hành của tôi" views={upcoming} />
      </div>
    </>
  );
}

/* ---------- Toàn công ty (Quản trị, Quản lý, Sales Manager, Kế toán) ---------- */

async function CompanyDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const finOn = financeEnabled(d.settings);
  const prevM = shiftMonth(month, -1);
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const active = views.filter((v) => isSale(v.booking));
  const cur = monthFigures(views, month, today);
  const last = monthFigures(views, prevM, today);
  const ending = active.filter((v) => v.commission.month === month);
  const closed = active.filter((v) => v.booking.closedAt.startsWith(month));
  const receivable = active.reduce((t, v) => t + Math.max(0, v.finance.receivable), 0);
  const names = new Map(d.users.map((u) => [u.id, u.name]));
  const seeReq = canViewRequests(user);
  const reqs = markCancelled(d.requests.filter((r) => canSeeRequest(user, r)), d.bookings);
  const quoted = quotedRequestIds(d);
  const salesUsers = salesRowUsers(d.users, [...closed, ...ending].map((v) => v.booking), reqs.filter((r) => r.receivedAt.startsWith(month) || isOpenRequest(r)));
  const toursHref = finOn ? `/finance/tours?m=${month}` : undefined;

  const rows = salesUsers
    .map((s) => {
      const rev = kpiRevenue(d.bookings, s.id, month);
      return {
        s,
        req: reqs.filter((r) => r.salesId === s.id && r.receivedAt.startsWith(month)).length,
        won: closed.filter((v) => v.booking.salesId === s.id).length,
        rev,
        tier: kpiTier(rev, d.kpiTiers).tier,
        com: ending.reduce(
          (t, v) => t + (v.booking.salesId === s.id ? v.commission.main.amount : 0) + (v.booking.supportSalesId === s.id ? v.commission.support?.amount ?? 0 : 0),
          0,
        ),
      };
    })
    .sort((a, b) => b.rev - a.rev || b.won - a.won || b.req - a.req);
  const tot = (k: "req" | "won" | "rev" | "com") => rows.reduce((t, r) => t + r[k], 0);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Doanh thu chốt trong tháng"
          value={moneyShort(cur.revenueClosed)}
          hint={<>{cur.closedCount} booking chốt<Dot /><Delta cur={cur.revenueClosed} prev={last.revenueClosed} month={month} /></>}
          href={listHref("/bookings", month, "closedAt", { quick: "live" })}
        />
        <StatCard
          label="Doanh thu tour kết thúc"
          value={moneyShort(cur.revenueEnding)}
          info="Số ở Lãi tour: tour kết thúc trong tháng, đã gửi điều hành; booking huỷ trong tháng tính phí huỷ giữ lại"
          hint={<>{cur.endingCount} tour<Dot /><Delta cur={cur.revenueEnding} prev={last.revenueEnding} month={month} /></>}
          href={toursHref}
        />
        <StatCard
          label="Lợi nhuận tour kết thúc"
          value={moneyShort(cur.profitEnding)}
          hint={
            <>
              Margin {pct(cur.revenueEnding ? (cur.profitEnding / cur.revenueEnding) * 100 : null)}
              {cur.estimated > 0 && <><Dot /><span className="text-amber-700">{cur.estimated} tour chưa chốt</span></>}
              <br />
              <Delta cur={cur.profitEnding} prev={last.profitEnding} month={month} />
            </>
          }
          href={toursHref}
        />
        <StatCard
          label="Còn phải thu của khách"
          value={moneyShort(receivable)}
          tone={receivable > 0 ? "warn" : undefined}
          info="Tất cả booking đang hoạt động, không theo tháng"
          href="/bookings?tab=all&quick=receivable"
        />
      </div>

      {seeReq && <FunnelCard f={requestFunnel(reqs, month, quoted)} prev={requestFunnel(reqs, prevM, quoted)} month={month} reasons={lostByReason(reqs.filter((r) => r.receivedAt.startsWith(month)))} />}

      {(user.teams ?? []).includes("SALES") && !!user.kpiTarget && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <KpiCard user={user} d={d} month={month} />
        </div>
      )}

      <MarginCard views={views} names={names} today={today} />

      <Card>
        <CardHeader>
          <CardTitle>Theo sales · tháng {fmtMonth(month)}<InfoTip>Doanh thu KPI theo ngày chốt · hoa hồng theo tháng tour kết thúc. Bấm tên sales để xem request của người đó trong tháng.</InfoTip></CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-6">Sales</TableHead>
                {seeReq && <TableHead className="text-right">Request</TableHead>}
                <TableHead className="text-right">Chốt</TableHead>
                <TableHead className="text-right">Doanh thu KPI</TableHead>
                <TableHead>Bậc KPI</TableHead>
                <TableHead className="pr-6 text-right">Hoa hồng</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.s.id}>
                  <TableCell className="px-6 font-medium">
                    {seeReq ? (
                      <Link href={listHref("/requests", month, "receivedAt", { "f.salesId": r.s.id })} className="hover:underline">{r.s.name}</Link>
                    ) : (
                      r.s.name
                    )}
                    <div className="text-xs font-normal text-muted-foreground">{r.s.salesCode}</div>
                  </TableCell>
                  {seeReq && <TableCell className="text-right tabular-nums">{r.req}</TableCell>}
                  <TableCell className="text-right tabular-nums">{r.won}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.rev)}</TableCell>
                  <TableCell>{r.tier ? <ToneBadge t="green">{r.tier.name}</ToneBadge> : <ToneBadge t="gray">Chưa đạt</ToneBadge>}</TableCell>
                  <TableCell className="pr-6 text-right tabular-nums">{money(r.com)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="px-6">Tổng</TableCell>
                {seeReq && <TableCell className="text-right tabular-nums">{tot("req")}</TableCell>}
                <TableCell className="text-right tabular-nums">{tot("won")}</TableCell>
                <TableCell className="text-right tabular-nums">{money(tot("rev"))}</TableCell>
                <TableCell />
                <TableCell className="pr-6 text-right tabular-nums">{money(tot("com"))}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </CardContent>
      </Card>
      {can(user, "request.view_all") && (
        <FollowUpCard
          rows={followUpBySales(salesUsers.map((u) => u.id), reqs, d.followUps, today, month)}
          names={new Map(salesUsers.map((u) => [u.id, u.name]))}
          month={month}
        />
      )}
      <p className="text-xs text-muted-foreground">
        <Link href="/bookings" className="inline-flex items-center gap-1 hover:underline">Xem tất cả booking <ArrowRight className="size-3" /></Link>
      </p>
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
          Follow-up theo sales · chốt / không chốt: request nhận {fmtMonth(month)}
          <InfoTip>
            Đang mở: tính tới hôm nay. Chưa follow-up: bỏ qua request mới chưa liên hệ. Chốt / không chốt: request nhận trong tháng {fmtMonth(month)} đã có kết quả, kèm số lần follow-up trung bình (TB).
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
              <TableHead className="text-right">Chưa hẹn</TableHead>
              <TableHead className="text-right">Chưa follow-up</TableHead>
              <TableHead className="text-right">TB lần đang mở</TableHead>
              <TableHead className="border-l text-right">Chốt · TB lần</TableHead>
              <TableHead className="text-right">Không chốt · TB lần</TableHead>
              <TableHead className="pr-6 text-right">Không chốt, chưa follow-up</TableHead>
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

/* ---------- Điều hành ---------- */

async function OpsDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const all = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  // Ops thường: chỉ tour mình phụ trách; Ops Manager: mọi tour
  const mineOnly = !can(user, "ops.edit_all");
  const views = all.filter((v) => v.booking.status !== "CANCELLED" && (!mineOnly || v.booking.opsOwnerId === user.id));
  const inProgress = views.filter((v) => v.booking.opsStatus === "IN_PROGRESS");
  const pending = views.reduce((t, v) => t + v.finance.pendingServices, 0);
  const pendingTours = views.filter((v) => v.finance.pendingServices > 0).length;
  const running = views.filter((v) => v.booking.startDate <= today && v.booking.endDate >= today);
  const upcoming = views
    .filter((v) => v.booking.startDate > today && v.booking.opsStatus !== "NOT_SENT")
    .sort((a, b) => (a.booking.startDate < b.booking.startDate ? -1 : 1))
    .slice(0, 8);
  // Booking đã huỷ còn dịch vụ / phí huỷ chưa trả vẫn là nợ NCC, như ở Trả NCC
  const supplierDue = all.filter((v) => !mineOnly || v.booking.opsOwnerId === user.id).reduce((t, v) => t + v.finance.supplierDue, 0);
  const unassigned = mineOnly ? 0 : views.filter((v) => !v.booking.opsOwnerId && v.booking.opsStatus !== "NOT_SENT" && v.booking.endDate >= today).length;
  const seeMoney = can(user, "finance.view_all");
  const cur = monthFigures(all, month, today);
  const last = monthFigures(all, shiftMonth(month, -1), today);
  // Ops: số chỉ tính tour mình phụ trách → danh sách mở ra cũng lọc theo mình
  const mineQ = mineOnly ? `&f.opsOwnerId=${user.id}` : "";
  const toursHref = financeEnabled(d.settings) && seeMoney ? `/finance/tours?m=${month}` : undefined;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard label="Tour đang chạy" value={running.length} href={mineOnly ? `/bookings?view=calendar&o=${user.id}` : "/bookings?view=calendar"} />
        <StatCard
          label="Booking đang điều"
          value={inProgress.length}
          hint={unassigned > 0 ? <span className="text-amber-700">{unassigned} tour chưa phân công</span> : undefined}
          href={unassigned > 0 ? "/bookings?tab=active&quick=noops" : `/bookings?tab=all&f.opsStatus=IN_PROGRESS${mineQ}`}
        />
        <StatCard
          label="Dịch vụ chưa xác nhận"
          value={pending}
          tone={pending ? "warn" : undefined}
          hint={pendingTours ? `${pendingTours} tour` : undefined}
          href={`/bookings?tab=all&quick=pending${mineQ}`}
        />
        <StatCard label="Còn phải trả nhà cung cấp" value={moneyShort(supplierDue)} href={mineOnly ? `/bookings?tab=all&quick=supplierdue${mineQ}` : "/operations/payables"} />
      </div>
      {seeMoney && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard
            label={`Doanh thu tour kết thúc ${monthShort(month)}`}
            value={moneyShort(cur.revenueEnding)}
            hint={<>{cur.endingCount} tour<Dot /><Delta cur={cur.revenueEnding} prev={last.revenueEnding} month={month} /></>}
            href={toursHref}
          />
          <StatCard
            label={`Lợi nhuận tour kết thúc ${monthShort(month)}`}
            value={moneyShort(cur.profitEnding)}
            hint={<>Margin {pct(cur.revenueEnding ? (cur.profitEnding / cur.revenueEnding) * 100 : null)}<Dot /><Delta cur={cur.profitEnding} prev={last.profitEnding} month={month} /></>}
            href={toursHref}
          />
        </div>
      )}
      {seeMoney && <MarginCard views={all} names={new Map(d.users.map((u) => [u.id, u.name]))} today={today} />}
      <UpcomingTours title={mineOnly ? "Tour sắp khởi hành của tôi" : "Tour sắp khởi hành"} views={upcoming} />
    </>
  );
}

/* ---------- Marketing ---------- */

async function MarketingDashboard({ user, month }: { user: User; month: string }) {
  const d = await db();
  const all = markCancelled(d.requests.filter((r) => canSeeRequest(user, r)), d.bookings);
  const reqs = all.filter((r) => r.receivedAt.startsWith(month));
  const quoted = quotedRequestIds(d);
  const bySource = new Map<string, { total: number; junk: number; won: number }>();
  for (const r of reqs) {
    const k = r.source ?? "Không rõ";
    const e = bySource.get(k) ?? { total: 0, junk: 0, won: 0 };
    e.total++;
    if (isJunk(r)) e.junk++;
    if (isWon(r)) e.won++;
    bySource.set(k, e);
  }
  const rows = [...bySource.entries()].sort((a, b) => b[1].total - a[1].total);
  const unassigned = reqs.filter((r) => !r.salesId && !["WON", "LOST"].includes(r.status)).length;
  return (
    <>
      {unassigned > 0 && (
        <p className="text-sm">
          <Link href={listHref("/requests", month, "receivedAt", { quick: "unassigned" })} className="font-medium text-amber-700 hover:underline dark:text-amber-400">{unassigned} request trong tháng chưa chia sales →</Link>
        </p>
      )}
      <FunnelCard f={requestFunnel(all, month, quoted)} prev={requestFunnel(all, shiftMonth(month, -1), quoted)} month={month} reasons={lostByReason(reqs)} />
      <Card>
        <CardHeader><CardTitle>Request theo nguồn</CardTitle></CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-6">Nguồn</TableHead>
                <TableHead className="text-right">Request</TableHead>
                <TableHead className="text-right">Trùng / spam</TableHead>
                <TableHead className="text-right">Chốt</TableHead>
                <TableHead className="pr-6 text-right">Tỷ lệ chốt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="px-6">
                    <Link href={listHref("/requests", month, "receivedAt", k === "Không rõ" ? {} : { "f.source": k })} className="hover:underline">{k}</Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{v.total}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{v.junk || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{v.won}</TableCell>
                  <TableCell className="pr-6 text-right tabular-nums">{pct(winRate(v.won, v.total - v.junk))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
