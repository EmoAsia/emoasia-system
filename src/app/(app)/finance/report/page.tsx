import Link from "next/link";
import { Lock, Unlock } from "lucide-react";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { settlementData } from "@/lib/data/finance-view";
import { monthlyReport } from "@/lib/domain/accounting";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { money, moneyShort, pct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ExportCsvButton } from "../../reports/commission/export-button";
import { requireFinancePage } from "../guard";
import { PeriodLockButton } from "../finance-client";

export const metadata = { title: "Báo cáo tháng & khoá sổ" };
export const dynamic = "force-dynamic";

export default async function MonthlyReportPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { d, today, manage, user } = await requireFinancePage();
  const { m } = await searchParams;
  const month = m && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7);
  const users = new Map(d.users.map((u) => [u.id, u]));
  const items = d.bookings.map((b) => ({ booking: b, figures: settlementData(d, b, today).f }));
  const r = monthlyReport(month, items);
  const period = d.finPeriods.find((p) => p.month === month);
  const unsettled = r.rows.filter((x) => !x.settled);
  const dom = r.rows.filter((x) => x.domestic);
  const intl = r.rows.filter((x) => !x.domestic);
  const sum = (xs: typeof r.rows, k: "revenue" | "profit") => xs.reduce((t, x) => t + x[k], 0);
  const bySales = [...new Set(r.rows.map((x) => x.salesId))]
    .map((id) => ({ id, rows: r.rows.filter((x) => x.salesId === id) }))
    .map((g) => ({ name: users.get(g.id)?.name ?? "?", n: g.rows.length, revenue: sum(g.rows, "revenue"), profit: sum(g.rows, "profit") }))
    .sort((a, x) => x.revenue - a.revenue);
  const recent = [...d.finPeriods].sort((a, x) => (a.month < x.month ? 1 : -1)).slice(0, 6);
  const csv: (string | number)[][] = [
    ["Code", "Khách", "Sales", "Kết thúc", "Thị trường", "Doanh thu", "Chi phí", "Phí thu tiền", "Lãi", "Đã quyết toán"],
    ...r.rows.map((x) => [x.code, x.customerName, users.get(x.salesId)?.name ?? "", x.endDate, x.domestic ? "VN" : "Quốc tế", x.revenue, x.cost, x.fees, x.profit, x.settled ? "x" : ""]),
  ];

  return (
    <>
      <PageHeader
        title="Báo cáo tháng & khoá sổ"
        crumbs={[{ href: "/finance", label: "Tài chính" }]}
        actions={<><MonthPicker value={month} current={today.slice(0, 7)} /><ExportCsvButton rows={csv} filename={`bao-cao-${month}.csv`} /></>}
      />
      <PageBody>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold">{fmtMonth(month)}</h1>
          {period ? (
            <ToneBadge t="green"><Lock className="mr-1 size-3" /> Đã khoá sổ {fmtDate(period.lockedAt.slice(0, 10))} · {users.get(period.lockedById ?? "")?.name}</ToneBadge>
          ) : (
            <ToneBadge t="gray"><Unlock className="mr-1 size-3" /> Đang mở</ToneBadge>
          )}
          {manage && <PeriodLockButton month={month} locked={!!period} disabled={!period && month >= today.slice(0, 7)} unsettled={unsettled.length} />}
          <span className="text-xs text-muted-foreground">Ghi nhận doanh thu & giá vốn theo ngày kết thúc tour. {user.role === "ACCOUNTANT" ? "" : "Quy tắc chờ kế toán xác nhận."}</span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label="Doanh thu" value={moneyShort(r.revenue)} hint={`${r.rows.length} tour kết thúc trong tháng`} />
          <StatCard label="Giá vốn" value={moneyShort(r.cost)} />
          <StatCard label="Phí thu tiền" value={moneyShort(r.fees)} />
          <StatCard label="Lãi gộp" value={moneyShort(r.profit)} hint={pct(r.revenue ? (r.profit / r.revenue) * 100 : null)} tone={r.profit < 0 ? "bad" : "good"} />
          <StatCard label="Đã quyết toán" value={`${r.settledCount}/${r.rows.length}`} tone={unsettled.length ? "warn" : "good"} hint={`Khách trả trước cho tour sau: ${moneyShort(r.prepaid)}`} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader><CardTitle>Theo thị trường</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {([["Nội địa VN", dom], ["Có land tour nước ngoài", intl]] as const).map(([k, xs]) => (
                <div key={k} className="flex justify-between gap-3">
                  <span>{k} <span className="text-muted-foreground">({xs.length})</span></span>
                  <span className="text-right tabular-nums">{money(sum(xs, "revenue"))}<span className="block text-xs text-muted-foreground">lãi {money(sum(xs, "profit"))}</span></span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Theo sales</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {bySales.map((s) => (
                <div key={s.name} className="flex justify-between gap-3">
                  <span>{s.name} <span className="text-muted-foreground">({s.n})</span></span>
                  <span className="text-right tabular-nums">{money(s.revenue)}<span className="block text-xs text-muted-foreground">lãi {money(s.profit)}</span></span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Kỳ đã khoá</CardTitle><CardDescription>Khoá sổ: không thêm / sửa thu chi, hoá đơn, quyết toán có ngày trong tháng</CardDescription></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {recent.length === 0 && <p className="text-muted-foreground">Chưa khoá tháng nào.</p>}
              {recent.map((p) => <div key={p.id} className="flex justify-between"><Link href={`?m=${p.month}`} className="hover:underline">{fmtMonth(p.month)}</Link><span className="text-muted-foreground">{fmtDate(p.lockedAt.slice(0, 10))} · {users.get(p.lockedById ?? "")?.name}</span></div>)}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle>Tour ghi nhận trong tháng</CardTitle><CardDescription>Đã quyết toán: dùng số đã chốt; chưa quyết toán: số hiện tại (tạm tính)</CardDescription></CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Booking</TableHead><TableHead>Kết thúc</TableHead><TableHead>Sales</TableHead><TableHead className="text-right">Doanh thu</TableHead><TableHead className="text-right">Chi phí</TableHead><TableHead className="text-right">Phí</TableHead><TableHead className="text-right">Lãi</TableHead><TableHead className="pr-6">Quyết toán</TableHead></TableRow></TableHeader>
              <TableBody>
                {r.rows.length === 0 && <TableRow><TableCell colSpan={8} className="pl-6 text-muted-foreground">Không có tour kết thúc trong tháng</TableCell></TableRow>}
                {r.rows.map((x) => (
                  <TableRow key={x.bookingId}>
                    <TableCell className="pl-6"><Link href={`/bookings/${x.bookingId}/settlement`} className="font-mono text-xs hover:underline">{x.code}</Link><div className="text-xs text-muted-foreground">{x.customerName}</div></TableCell>
                    <TableCell>{fmtDate(x.endDate)}</TableCell>
                    <TableCell>{users.get(x.salesId)?.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(x.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(x.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{x.fees ? money(x.fees) : "—"}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", x.profit < 0 && "text-rose-600")}>{money(x.profit)}</TableCell>
                    <TableCell className="pr-6">{x.settled ? <ToneBadge t="green">Đã duyệt</ToneBadge> : <ToneBadge t="amber">Tạm tính</ToneBadge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="pl-6" colSpan={3}>Tổng</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.fees)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.profit)}</TableCell>
                  <TableCell className="pr-6" />
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
