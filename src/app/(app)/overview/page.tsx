import { isSale } from "@/lib/domain/booking-state";
import { redirect } from "next/navigation";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { Delta } from "@/components/delta";
import { PageBody, PageHeader } from "@/components/page-header";
import { MonthPicker } from "@/components/month-picker";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { allBookingViews, db } from "@/lib/data/repo";
import { kpiRevenue, kpiTier } from "@/lib/domain/commission";
import { followUpBySales, type FollowUpSalesRow } from "@/lib/domain/follow-up";
import { LOST_LABEL, lostByReason } from "@/lib/domain/lost";
import { marginToCheck } from "@/lib/domain/booking-list";
import { fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { monthFigures, monthRows, requestFunnel, salesRowUsers, sourceRows, winRate, type MonthRow, type SourceRow } from "@/lib/domain/overview";
import { inPeriod, parseMonth, prevPeriod, shiftMonth } from "@/lib/domain/period";
import { isOpenRequest, markCancelled } from "@/lib/domain/request-list";
import type { User } from "@/lib/domain/types";
import { financeEnabled } from "@/lib/features";
import { money, moneyShort, pct } from "@/lib/format";
import { listHref, monthHref } from "@/lib/list-view";
import { can, canSeeBooking, canSeeRequest, canViewOverview, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Tổng quan" };
export const dynamic = "force-dynamic";

type Views = Awaited<ReturnType<typeof allBookingViews>>;
type Data = Awaited<ReturnType<typeof db>>;
type Reqs = ReturnType<typeof markCancelled<Data["requests"][number]>>;

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  if (!canViewOverview(user)) redirect("/");
  const today = todayISO();
  const current = today.slice(0, 7);
  const month = parseMonth((await searchParams).m, current);
  return (
    <>
      <PageHeader title={`Tổng quan · Tháng ${fmtMonth(month)}`} actions={<MonthPicker value={month} current={current} />} />
      <PageBody>
        {user.role === "MARKETING" ? <MarketingDashboard user={user} month={month} today={today} /> : <CompanyDashboard user={user} month={month} today={today} />}
      </PageBody>
    </>
  );
}

/* ---------- dùng chung ---------- */

const Dot = () => <span className="text-muted-foreground/60"> · </span>;

function quotedRequestIds(d: Data): Set<string> {
  return new Set(d.quotes.filter((q) => q.status === "SENT" || q.status === "ACCEPTED" || q.customerConfirmedAt).flatMap((q) => (q.requestId ? [q.requestId] : [])));
}

/** Phễu request nhận trong tháng */
function FunnelCard({ reqs, quoted, month, today }: { reqs: Reqs; quoted: ReadonlySet<string>; month: string; today: string }) {
  const f = requestFunnel(reqs, month, quoted), before = requestFunnel(reqs, shiftMonth(month, -1), quoted);
  const prev = prevPeriod(month, today);
  /** Request không chốt theo lý do */
  const reasons = lostByReason(reqs.filter((r) => r.receivedAt.startsWith(month)));
  const steps = [
    { label: "Request nhận", n: f.received, href: monthHref("/requests", month, "receivedAt") },
    { label: "Đã liên hệ", n: f.contacted },
    { label: "Đã báo giá", n: f.quoted },
    { label: "Chốt", n: f.won, href: monthHref("/requests", month, "receivedAt", { quick: "won" }), good: true },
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
          <span>Tỷ lệ chốt <b className="text-foreground">{pct(f.winRate)}</b>{prev && before.winRate !== null && <> (T{Number(shiftMonth(month, -1).slice(5))}: {pct(before.winRate)})</>}</span>
          {prev && <span>Request nhận: <Delta cur={f.received} prev={reqs.filter((r) => inPeriod(r.receivedAt, prev.range)).length} label={prev.label} /></span>}
          {f.cancelled > 0 && <span>Booking huỷ {f.cancelled}</span>}
          <span>Đang mở {f.open}</span>
        </div>
        {reasons.length > 0 && (
          <div className="border-t pt-3">
            <Link href={monthHref("/requests", month, "receivedAt", { tab: "lost" })} className="text-sm font-medium hover:underline">Không chốt {f.lost}</Link>
            <ul className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {reasons.map(({ code, n }) => (
                <li key={code}>
                  <Link href={monthHref("/requests", month, "receivedAt", { tab: "lost", "f.lostCode": code })} className="grid grid-cols-[9rem_1fr_auto] items-center gap-3 text-sm hover:underline">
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

/** Request theo nguồn, dòng Tổng bằng phễu; `money`: kèm doanh thu booking (Marketing không xem tiền) */
function SourceCard({ rows, month, money: seeMoney }: { rows: SourceRow[]; month: string; money?: boolean }) {
  if (!rows.length) return null;
  const sum = (k: "received" | "junk" | "quoted" | "won" | "revenue") => rows.reduce((t, r) => t + r[k], 0);
  const cells = (r: Omit<SourceRow, "source">) => (
    <>
      <TableCell className="text-right tabular-nums">{r.received}</TableCell>
      <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.junk || "—"}</TableCell>
      <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.quoted}</TableCell>
      <TableCell className="text-right tabular-nums">{r.won}</TableCell>
      <TableCell className={cn("text-right tabular-nums", !seeMoney && "pr-6")}>{pct(r.winRate)}</TableCell>
      {seeMoney && <TableCell className="pr-6 text-right tabular-nums">{r.revenue ? moneyShort(r.revenue) : "—"}</TableCell>}
    </>
  );
  return (
    <Card>
      <CardHeader><CardTitle>Request theo nguồn · tháng {fmtMonth(month)}{seeMoney && <InfoTip>Doanh thu = giá bán các booking đã chốt từ request nhận trong tháng.</InfoTip>}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="px-6">Nguồn</TableHead>
              <TableHead className="text-right">Request</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Trùng / spam</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Đã báo giá</TableHead>
              <TableHead className="text-right">Chốt</TableHead>
              <TableHead className={cn("text-right", !seeMoney && "pr-6")}>Tỷ lệ chốt</TableHead>
              {seeMoney && <TableHead className="pr-6 text-right">Doanh thu</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.source || "none"}>
                <TableCell className="px-6"><Link href={monthHref("/requests", month, "receivedAt", { "f.source": r.source || "none" })} className="hover:underline">{r.source || "Không rõ"}</Link></TableCell>
                {cells(r)}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="px-6">Tổng</TableCell>
              {cells({ received: sum("received"), junk: sum("junk"), quoted: sum("quoted"), won: sum("won"), revenue: sum("revenue"), winRate: winRate(sum("won"), sum("received") - sum("junk")) })}
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  );
}

/** 5 tháng trước tới 6 tháng sau theo tháng về: doanh thu đã có trong tay cho các tháng tới */
function MonthsCard({ rows, current, month, link }: { rows: MonthRow[]; current: string; month: string; link: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Doanh thu theo tháng về
          <InfoTip>Booking đang hoạt động theo tháng khách về, booking huỷ tính phí giữ lại vào tháng huỷ. Lãi là của tour đã gửi điều hành, đúng số ở Lãi tour; booking chưa gửi chưa có chi phí nên chưa tính lãi.</InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent className="relative overflow-x-auto px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="px-6">Tháng</TableHead>
              <TableHead className="text-right">Tour</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Khách</TableHead>
              <TableHead className="hidden w-[24%] md:table-cell"><span className="sr-only">Biểu đồ doanh thu</span></TableHead>
              <TableHead className="text-right">Doanh thu</TableHead>
              <TableHead className="text-right">Chưa gửi điều hành</TableHead>
              <TableHead className="text-right">Lãi</TableHead>
              <TableHead className="pr-6 text-right">Còn phải thu</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.month} className={cn(r.month === month && "bg-muted/40")}>
                <TableCell className="px-6 whitespace-nowrap">
                  {link ? <Link href={`/finance/tours?m=${r.month}`} className="hover:underline">{fmtMonth(r.month)}</Link> : fmtMonth(r.month)}
                  {r.month === current && <span className="text-xs text-muted-foreground"> · nay</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.tours || "—"}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.pax || "—"}</TableCell>
                <TableCell className="hidden md:table-cell" aria-hidden>
                  <div className={cn("h-2 rounded", r.month > current ? "bg-primary/40" : "bg-primary/80")} style={{ width: `${(r.revenue / max) * 100}%` }} />
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">{r.revenue ? moneyShort(r.revenue) : "—"}</TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">{r.unsent.n ? `${r.unsent.n} · ${moneyShort(r.unsent.revenue)}` : "—"}</TableCell>
                <TableCell className={cn("text-right tabular-nums", (r.profit ?? 0) < 0 && "text-rose-700")}>{r.profit === null ? "—" : moneyShort(r.profit)}</TableCell>
                <TableCell className={cn("pr-6 text-right tabular-nums", r.receivable > 0 && "text-amber-700")}>{r.receivable ? moneyShort(r.receivable) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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

/* ---------- Toàn công ty (Quản trị, Quản lý, Sales Manager, Kế toán) ---------- */

async function CompanyDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const finOn = financeEnabled(d.settings);
  const prev = prevPeriod(month, today);
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const active = views.filter((v) => isSale(v.booking));
  const cur = monthFigures(views, month, today);
  // Tour về trong tháng: tháng này đã gồm cả tour sắp về nên so trọn tháng trước
  const last = monthFigures(views, shiftMonth(month, -1), today), lastLabel = `T${Number(shiftMonth(month, -1).slice(5))}`;
  const ending = active.filter((v) => v.commission.month === month);
  const closed = active.filter((v) => v.booking.closedAt.startsWith(month));
  const receivable = active.reduce((t, v) => t + v.finance.receivable, 0);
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
  const noSales = reqs.filter((r) => !r.salesId && r.receivedAt.startsWith(month)).length;
  const tot = (k: "req" | "won" | "rev" | "com") => rows.reduce((t, r) => t + r[k], k === "req" ? noSales : 0);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Doanh thu chốt trong tháng"
          value={moneyShort(cur.revenueClosed)}
          hint={<>{cur.closedCount} booking chốt{prev && <><Dot /><Delta cur={cur.revenueClosed} prev={active.filter((v) => inPeriod(v.booking.closedAt, prev.range)).reduce((t, v) => t + v.finance.price, 0)} label={prev.label} /></>}</>}
          info="Giá bán của booking chốt trong tháng, gồm vé máy bay"
          href={monthHref("/bookings", month, "closedAt", { quick: "live" })}
        />
        <StatCard
          label="Doanh thu tour kết thúc"
          value={moneyShort(cur.revenueEnding)}
          info="Số ở Lãi tour: tour kết thúc trong tháng, đã gửi điều hành; booking huỷ trong tháng tính phí huỷ giữ lại"
          hint={<>{cur.endingCount} tour{prev && <><Dot /><Delta cur={cur.revenueEnding} prev={last.revenueEnding} label={lastLabel} /></>}</>}
          href={toursHref}
        />
        <StatCard
          label="Lợi nhuận tour kết thúc"
          value={moneyShort(cur.profitEnding)}
          hint={
            <>
              Margin {pct(cur.revenueEnding ? (cur.profitEnding / cur.revenueEnding) * 100 : null)}
              {cur.estimated > 0 && <><Dot /><span className="text-amber-700">{cur.estimated} tour chưa chốt</span></>}
              {prev && <><br /><Delta cur={cur.profitEnding} prev={last.profitEnding} label={lastLabel} /></>}
            </>
          }
          href={toursHref}
        />
        <StatCard
          label="Còn phải thu của khách"
          value={moneyShort(receivable)}
          tone={receivable > 0 ? "warn" : undefined}
          info="Tất cả booking đang hoạt động, không theo tháng"
          href={listHref("/bookings", { quick: "receivable" })}
        />
      </div>

      <MonthsCard rows={monthRows(views, today)} current={today.slice(0, 7)} month={month} link={finOn} />

      {seeReq && <FunnelCard reqs={reqs} quoted={quoted} month={month} today={today} />}
      {seeReq && <SourceCard rows={sourceRows(reqs, month, quoted, new Map(active.map((v) => [v.booking.id, v.finance.price])))} month={month} money />}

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
                <TableHead className="text-right">Booking chốt</TableHead>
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
                      <Link href={monthHref("/requests", month, "receivedAt", { "f.salesId": r.s.id })} className="hover:underline">{r.s.name}</Link>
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
              {seeReq && noSales > 0 && (
                <TableRow>
                  <TableCell className="px-6"><Link href={monthHref("/requests", month, "receivedAt", { "f.salesId": "none" })} className="text-amber-700 hover:underline">Chưa chia sales</Link></TableCell>
                  <TableCell className="text-right tabular-nums">{noSales}</TableCell>
                  <TableCell colSpan={4} />
                </TableRow>
              )}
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

/* ---------- Marketing ---------- */

async function MarketingDashboard({ user, month, today }: { user: User; month: string; today: string }) {
  const d = await db();
  const reqs = markCancelled(d.requests.filter((r) => canSeeRequest(user, r)), d.bookings);
  const quoted = quotedRequestIds(d);
  const unassigned = reqs.filter((r) => r.receivedAt.startsWith(month) && !r.salesId && isOpenRequest(r)).length;
  return (
    <>
      {unassigned > 0 && (
        <p className="text-sm">
          <Link href={monthHref("/requests", month, "receivedAt", { quick: "unassigned" })} className="font-medium text-amber-700 hover:underline">{unassigned} request trong tháng chưa chia sales →</Link>
        </p>
      )}
      <FunnelCard reqs={reqs} quoted={quoted} month={month} today={today} />
      <SourceCard rows={sourceRows(reqs, month, quoted)} month={month} />
    </>
  );
}
