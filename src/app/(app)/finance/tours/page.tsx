import Link from "next/link";
import { Download } from "lucide-react";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { TOUR_STATES, tourRows, tourState, type TourState } from "../_lib/tour-rows";
import { InfoTip } from "@/components/info-tip";
import { chipCls } from "@/components/lean";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { settleSummary } from "@/lib/data/tour-settle";
import type { TourProfit } from "@/lib/domain/finance/reports";
import { canManageFinance } from "@/lib/rbac";
import { SettleAllButton, SettleDialog, type SettleSummary } from "../../_trip/settle-tour";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, vnDay } from "@/lib/domain/dates";
import { money, moneyShort, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Trạng thái 1 tour: quyết toán ngày nào, còn vướng gì, số có đổi sau khi quyết toán không */
function TourSettle({ r, s, by }: { r: TourProfit; s?: SettleSummary; by?: string }) {
  const st = tourState(r);
  if (st === "open") return <ToneBadge t="amber">Tạm tính</ToneBadge>;
  const moved = !!s && s.wasProfit !== undefined && Math.abs(s.profit - s.wasProfit) > 0.5;
  return (
    <div className="flex min-w-44 flex-wrap items-center gap-x-2 gap-y-1">
      <ToneBadge t={st === "settled" ? "green" : "blue"}>{TOUR_STATES[st]}</ToneBadge>
      {s && (st === "wait" || moved) && <SettleDialog s={s} />}
      <div className="w-full text-xs text-muted-foreground">
        {st === "settled" && <>{fmtDate(vnDay(r.booking.settledAt!))}{by && ` · ${by}`}</>}
        {st === "wait" && s?.issues.join(" · ")}
        {moved && <div className="text-amber-700">Lãi tính lại {money(s.profit)}, lệch {money(s.profit - s.wasProfit!)}</div>}
      </div>
    </div>
  );
}

export const metadata = { title: "Lãi tour · Tài chính" };
export const dynamic = "force-dynamic";

export default async function ToursProfitPage({ searchParams }: { searchParams: Promise<{ m?: string; st?: string }> }) {
  const { user, d, tabs, today } = await financePage("tours");
  const sp = await searchParams;
  const thisMonth = today.slice(0, 7), { month, st, rows, waiting } = await tourRows(user, today, sp);
  const settle = canManageFinance(user), sheets = new Map(settle ? rows.filter((r) => r.closed).map((r) => [r.booking.id, settleSummary(d, r.booking, today)]) : []);
  const ready = [...sheets.values()].filter((s) => !s.settled && !s.issues.length).map((s) => s.id);
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const sum = rows.reduce((t, r) => ({ revenue: t.revenue + r.revenue, cost: t.cost + r.cost, profit: t.profit + r.profit, paidSup: t.paidSup + r.supplierPaid }), { revenue: 0, cost: 0, profit: 0, paidSup: 0 });
  return (
    <>
      <PageHeader title="Tài chính" info="Theo tháng kết thúc tour. Booking đã huỷ tính vào tháng huỷ: doanh thu là phí huỷ giữ lại, chi phí là phí huỷ NCC." actions={<>{st !== "wait" && <MonthPicker value={month} current={thisMonth} />}<Button asChild variant="outline" size="sm"><a href={`/api/finance/report?t=tours&m=${month}&st=${st}`}><Download /> Excel</a></Button></>} />
      <PageBody>
        <FinanceNav tabs={tabs} active="tours" />
        <nav aria-label="Trạng thái" className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(TOUR_STATES) as TourState[]).map((k) => <Link key={k} href={`/finance/tours?m=${month}${k ? `&st=${k}` : ""}`} aria-current={st === k ? "page" : undefined} className={chipCls(st === k)}>{TOUR_STATES[k]}{k === "wait" && ` (${waiting})`}</Link>)}
          <InfoTip>Điều hành Hoàn tất tour là chốt số tạm; Kế toán đối chiếu đủ tiền rồi Quyết toán là chốt hẳn. Chờ quyết toán gồm mọi tháng.</InfoTip>
          {ready.length > 1 && <div className="ml-auto max-sm:mt-1 max-sm:w-full"><SettleAllButton ids={ready} /></div>}
        </nav>
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
          <StatCard label="Doanh thu" value={moneyShort(sum.revenue)} hint={`${rows.length} tour · ${rows.filter((r) => !r.closed).length} tạm tính`} />
          <StatCard label="Chi phí (phiếu điều tour)" value={moneyShort(sum.cost)} hint={<>Đã chi thực tế {moneyShort(sum.paidSup)}</>} />
          <StatCard label="Lãi gộp" value={moneyShort(sum.profit)} tone={sum.profit < 0 ? "bad" : "good"} />
          <StatCard label="Margin" value={sum.revenue ? pct((sum.profit / sum.revenue) * 100) : "—"} />
        </div>
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[60rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Booking</TableHead>
                  <TableHead>Kết thúc</TableHead>
                  <TableHead>Sales</TableHead>
                  <TableHead className="text-right">Doanh thu<InfoTip>{d.settings.profitRate === "BOOKING" ? "Giá bán theo tỷ giá booking." : "Giá bán theo tỷ giá booking, cộng chênh tỷ giá của phần tiền khách đã về (dòng nhỏ)."} Phí thanh toán thu của khách cũng cộng vào, bù cho phí ngân hàng ở chi phí. Cách tính chọn ở Thông số kinh doanh.</InfoTip></TableHead>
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
                        <div className="font-mono text-xs text-muted-foreground">{r.booking.bookingNo}{r.booking.status === "CANCELLED" && " · huỷ"}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.booking.status === "CANCELLED" && r.booking.cancelledAt ? `Huỷ ${fmtDate(r.booking.cancelledAt)}` : fmtDate(r.booking.endDate)}</TableCell>
                      <TableCell>{users.get(r.booking.salesId)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.revenue)}{Math.abs(r.fxProfit) > 0.5 && <div className="text-xs text-muted-foreground">tỷ giá {r.fxProfit > 0 ? "+" : "−"}{money(Math.abs(r.fxProfit))}</div>}{r.feeProfit > 0.5 && <div className="text-xs text-muted-foreground">phí thu khách +{money(r.feeProfit)}</div>}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.cost)}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", r.profit < 0 && "text-rose-700")}>{money(r.profit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.marginPct === null ? "—" : pct(r.marginPct)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.supplierPaid)}{r.supplierDue > 0.5 && <div className="text-xs text-amber-700">còn nợ {money(r.supplierDue)}</div>}{r.supplierOver > 0.5 && <div className="text-xs text-rose-700">trả thừa {money(r.supplierOver)}</div>}</TableCell>
                      <TableCell className="pr-4 whitespace-normal">
                        <TourSettle r={r} s={sheets.get(r.booking.id)} by={users.get(r.booking.settledById ?? "")} />{r.booking.opsStatus === "NOT_SENT" && r.booking.status !== "CANCELLED" && <div className="mt-0.5 text-xs text-rose-700">Chưa gửi điều hành</div>}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && <TableRow><TableCell colSpan={9} className="py-8 text-center text-muted-foreground">{st === "wait" ? "Không còn tour chờ quyết toán" : "Không có tour kết thúc trong tháng"}</TableCell></TableRow>}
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
