import Link from "next/link";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { NativeSelect } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { computeView } from "@/lib/data/repo";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { inTourReport, monthAdd, tourMonth, tourProfit } from "@/lib/domain/finance/reports";
import { money, moneyShort } from "@/lib/format";
import { canSeeBooking } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Lãi tour · Tài chính" };
export const dynamic = "force-dynamic";

export default async function ToursProfitPage({ searchParams }: { searchParams: Promise<{ m?: string; st?: string }> }) {
  const { user, d, tabs, today } = await financePage("tours");
  const sp = await searchParams;
  const thisMonth = today.slice(0, 7);
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : thisMonth;
  const st = sp.st === "closed" || sp.st === "open" ? sp.st : "";
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const rows = d.bookings
    .filter((b) => canSeeBooking(user, b) && tourMonth(b) === month)
    .map((b) => ({ b, f: computeView(d, b, today).finance }))
    .filter(({ b, f }) => inTourReport(b, f, today))
    .map(({ b, f }) => tourProfit(b, f))
    .filter((p) => (st === "closed" ? p.closed : st === "open" ? !p.closed : true))
    .sort((a, b) => a.booking.endDate.localeCompare(b.booking.endDate));
  const sum = rows.reduce((t, r) => ({ revenue: t.revenue + r.revenue, cost: t.cost + r.cost, profit: t.profit + r.profit, paidSup: t.paidSup + r.supplierPaid }), { revenue: 0, cost: 0, profit: 0, paidSup: 0 });
  const months = Array.from({ length: 15 }, (_, i) => monthAdd(thisMonth, 2 - i));
  return (
    <>
      <PageHeader title="Tài chính" />
      <PageBody>
        <FinanceNav tabs={tabs} active="tours" />
        <form method="get" className="flex flex-wrap items-end gap-2" aria-label="Lọc lãi tour">
          <label className="grid gap-1 text-xs text-muted-foreground"><span>Tháng kết thúc tour<InfoTip>Booking đã huỷ tính vào tháng huỷ: doanh thu là phí huỷ giữ lại, chi phí là phí huỷ NCC.</InfoTip></span>
            <NativeSelect name="m" defaultValue={month} className="h-8 w-36">
              {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Trạng thái
            <NativeSelect name="st" defaultValue={st} className="h-8 w-36">
              <option value="">Tất cả</option>
              <option value="closed">Đã chốt</option>
              <option value="open">Tạm tính</option>
            </NativeSelect>
          </label>
          <Button size="sm" variant="secondary" type="submit">Xem</Button>
        </form>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Doanh thu" value={moneyShort(sum.revenue)} hint={`${rows.length} tour · ${rows.filter((r) => !r.closed).length} tạm tính`} />
          <StatCard label="Chi phí (phiếu điều tour)" value={moneyShort(sum.cost)} hint={<>Đã chi thực tế {moneyShort(sum.paidSup)}</>} />
          <StatCard label="Lãi gộp" value={moneyShort(sum.profit)} tone={sum.profit < 0 ? "bad" : "good"} />
          <StatCard label="Margin" value={sum.revenue ? `${((sum.profit / sum.revenue) * 100).toFixed(1)}%` : "—"} />
        </div>
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[60rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Booking</TableHead>
                  <TableHead>Kết thúc</TableHead>
                  <TableHead>Sales</TableHead>
                  <TableHead className="text-right">Doanh thu</TableHead>
                  <TableHead className="text-right">Chi phí</TableHead>
                  <TableHead className="text-right">Lãi</TableHead>
                  <TableHead className="text-right">Margin</TableHead>
                  <TableHead className="text-right">Đã chi NCC<InfoTip>Tiền đã trả NCC thực tế (kể cả guide chi từ tạm ứng) — so với chi phí trên phiếu để thấy khoản còn nợ / trả thừa.</InfoTip></TableHead>
                  <TableHead className="pr-4">Trạng thái</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  return (
                    <TableRow key={r.booking.id}>
                      <TableCell className="pl-4">
                        <Link href={`/bookings/${r.booking.id}`} className="font-medium hover:underline">{r.booking.customerName}</Link>
                        <div className="font-mono text-xs text-muted-foreground">{r.booking.code}{r.booking.status === "CANCELLED" && " · huỷ"}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.booking.status === "CANCELLED" && r.booking.cancelledAt ? `Huỷ ${fmtDate(r.booking.cancelledAt)}` : fmtDate(r.booking.endDate)}</TableCell>
                      <TableCell>{users.get(r.booking.salesId)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.revenue)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.cost)}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", r.profit < 0 && "text-rose-700")}>{money(r.profit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.supplierPaid)}{r.supplierDue > 0.5 && <div className="text-xs text-amber-700">còn nợ {money(r.supplierDue)}</div>}{r.supplierOver > 0.5 && <div className="text-xs text-rose-700">trả thừa {money(r.supplierOver)}</div>}</TableCell>
                      <TableCell className="pr-4">{r.closed ? <ToneBadge t="green">Đã chốt</ToneBadge> : <ToneBadge t="amber">Tạm tính</ToneBadge>}{r.booking.opsStatus === "NOT_SENT" && r.booking.status !== "CANCELLED" && <div className="mt-0.5 text-xs text-rose-700">Chưa gửi điều hành</div>}</TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && <TableRow><TableCell colSpan={9} className="py-8 text-center text-muted-foreground">Không có tour kết thúc trong tháng</TableCell></TableRow>}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={3} className="pl-4">Tổng</TableCell>
                  <TableCell className="text-right tabular-nums">{money(sum.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(sum.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(sum.profit)}</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular-nums">{money(sum.paidSup)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
