import Link from "next/link";
import { Download } from "lucide-react";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { ArTable, arRowsOf } from "../_lib/ar-table";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { allBookingViews } from "@/lib/data/repo";
import { receivables } from "@/lib/domain/cashflow";
import { guideAdvances, guideCover, isUnsettled } from "@/lib/domain/finance/guide";
import { fundOptionsOf } from "@/lib/data/funds";
import { payRequestsData } from "@/lib/data/payment-requests";
import { isOpenRequest } from "@/lib/domain/payment-request";
import { bookingUrl } from "@/lib/trip-nav";
import { SupplierRefundList } from "../../_trip/supplier-refunds";
import { agingBySupplier } from "@/lib/domain/supplier-alerts";
import { outstandingBySupplier, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import { money, moneyShort } from "@/lib/format";
import { canSeeBooking } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Công nợ · Tài chính" };
export const dynamic = "force-dynamic";

export default async function DebtsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const { all } = await searchParams;
  const { user, d, tabs, today } = await financePage("debts");
  const views = (await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking));
  const users = new Map(d.users.map((u) => [u.id, u]));
  const bookings = new Map(d.bookings.map((b) => [b.id, b]));
  const ar = arRowsOf(views.flatMap((v) => receivables(v.finance.dues, today)));
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const ap = agingBySupplier(outstandingBySupplier(d.services, d.supplierPayments, d.bookings, (id) => supById.get(id), guideCover(d)), today);
  const over = supplierOverpaid(d.services, d.supplierPayments, d.bookings.filter((b) => canSeeBooking(user, b)));
  // Tiền phải trả lại khách: trả thừa, hoặc booking huỷ còn giữ quá phí huỷ. Đang có đề nghị hoàn thì vẫn hiện tới khi đã chi
  const pr = await payRequestsData(), asking = new Set(pr.requests.filter((r) => r.kind === "REFUND" && isOpenRequest(r)).map((r) => r.id));
  const askedBack = new Set(pr.lines.filter((l) => asking.has(l.requestId)).map((l) => l.bookingId));
  const owedBack = views.map((v) => ({ booking: v.booking, amount: v.finance.overpaid + v.finance.refundDue })).filter((x) => x.amount > 0.5).sort((a, b) => b.amount - a.amount);
  const apTot = ap.reduce((t, r) => ({ notDue: t.notDue + r.notDue, d1_30: t.d1_30 + r.d1_30, d31_60: t.d31_60 + r.d31_60, d60: t.d60 + r.d60, total: t.total + r.total }), { notDue: 0, d1_30: 0, d31_60: 0, d60: 0, total: 0 });
  const res = new Map(d.resources.map((r) => [r.id, r.name]));
  const guides = guideAdvances(d.finTxns).filter(isUnsettled).sort((a, b) => Math.abs(b.outstanding) - Math.abs(a.outstanding));
  const held = guides.reduce((t, g) => t + Math.max(0, g.outstanding), 0), owedGuide = guides.reduce((t, g) => t + Math.max(0, -g.outstanding), 0);
  const cell = (v: number, cls?: string) => <TableCell className={cn("text-right tabular-nums", v ? cls : "text-muted-foreground")}>{v ? money(v) : "—"}</TableCell>;
  return (
    <>
      <PageHeader title="Tài chính" actions={<Button asChild variant="outline" size="sm"><a href="/api/finance/report?t=debts"><Download /> Excel</a></Button>} />
      <PageBody>
        <FinanceNav tabs={tabs} active="debts" />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4">
          <StatCard label="Khách còn nợ" value={moneyShort(ar.total)} hint={<>{ar.rows.length} booking{owedBack.length > 0 && <> · phải trả lại khách {moneyShort(owedBack.reduce((t, x) => t + x.amount, 0))}</>}</>} />
          <StatCard label="Còn nợ NCC" value={moneyShort(apTot.total)} hint={<>Quá hạn {moneyShort(apTot.d1_30 + apTot.d31_60 + apTot.d60)}{over.length > 0 && <> · NCC phải hoàn {moneyShort(over.reduce((t, x) => t + x.over, 0))}</>}</>} tone={apTot.d1_30 + apTot.d31_60 + apTot.d60 > 0 ? "warn" : undefined} />
          <StatCard label="Guide đang giữ" value={moneyShort(held)} hint={<>{guides.length} chuyến chưa quyết toán{owedGuide > 0.5 && <> · công ty nợ guide {moneyShort(owedGuide)}</>}</>} tone={guides.length ? "warn" : undefined} />
        </div>

        <section className="space-y-3">
          <h2 className="text-base font-semibold">Khách</h2>
          <ArTable rows={ar.rows} byBucket={ar.byBucket} total={ar.total} users={users} bookings={bookings} moreHref={all ? undefined : "/finance/debts?all=1"} />
        </section>

        {owedBack.length > 0 && (
          <Section title="Phải trả lại khách" count={`${owedBack.length} booking`} info="Khách trả thừa, hoặc booking đã huỷ mà số đã thu nhiều hơn phí huỷ. Hoàn tiền ở booking › Thu.">
            <ListBox>
              {owedBack.map((v) => (
                <Link key={v.booking.id} href={bookingUrl(v.booking, "payments")} className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm first:border-t-0 hover:bg-muted/40">
                  <span className="min-w-0"><span className="font-medium">{v.booking.customerName}</span> <span className="font-mono text-xs text-muted-foreground">{v.booking.bookingNo}</span>{v.booking.status === "CANCELLED" && <span className="text-xs text-muted-foreground"> · đã huỷ</span>}{askedBack.has(v.booking.id) && <span className="text-xs text-amber-700"> · đang đề nghị hoàn</span>}</span>
                  <span className="font-medium text-amber-700 tabular-nums">{money(v.amount)}</span>
                </Link>
              ))}
            </ListBox>
          </Section>
        )}

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Nhà cung cấp theo tuổi nợ<InfoTip>Hạn = hạn cọc NCC, không có thì theo điều khoản thanh toán của NCC, không có thì ngày dịch vụ.</InfoTip></CardTitle>
            <CardAction><Button asChild size="sm" variant="outline"><Link href="/operations/payables">Trả NCC</Link></Button></CardAction>
          </CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Nhà cung cấp</TableHead>
                  <TableHead className="text-right">Chưa đến hạn</TableHead>
                  <TableHead className="text-right">Quá 1–30 ngày</TableHead>
                  <TableHead className="text-right">31–60 ngày</TableHead>
                  <TableHead className="text-right">&gt; 60 ngày</TableHead>
                  <TableHead className="pr-6 text-right">Tổng</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ap.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="pl-6">{r.supplierId ? <Link href={`/suppliers/${r.supplierId}`} className="hover:underline">{r.name}</Link> : r.name}</TableCell>
                    {cell(r.notDue)}{cell(r.d1_30, "text-amber-700")}{cell(r.d31_60, "text-rose-700")}{cell(r.d60, "font-medium text-rose-700")}
                    <TableCell className="pr-6 text-right font-medium tabular-nums">{money(r.total)}</TableCell>
                  </TableRow>
                ))}
                {ap.length === 0 && <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted-foreground">Không còn nợ NCC</TableCell></TableRow>}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="pl-6">Tổng</TableCell>
                  {cell(apTot.notDue)}{cell(apTot.d1_30)}{cell(apTot.d31_60)}{cell(apTot.d60)}
                  <TableCell className="pr-6 text-right tabular-nums">{money(apTot.total)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>

        <SupplierRefundList d={d} user={user} rows={over} funds={fundOptionsOf(d)} today={today} showBooking />

        {guides.length > 0 && (
          <Card className="gap-3">
            <CardHeader><CardTitle>Guide chưa quyết toán<InfoTip>Còn giữ = tạm ứng + thu hộ khách − đã quyết toán − đã hoàn ứng. Số âm: guide đã trả nhiều hơn số nhận, công ty chi bù.</InfoTip></CardTitle></CardHeader>
            <CardContent className="overflow-x-auto px-0">
              <Table className="min-w-[44rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Guide</TableHead>
                    <TableHead>Booking</TableHead>
                    <TableHead className="text-right">Tạm ứng</TableHead>
                    <TableHead className="text-right">Thu hộ</TableHead>
                    <TableHead className="text-right">Đã quyết toán</TableHead>
                    <TableHead className="text-right">Đã hoàn</TableHead>
                    <TableHead className="text-right">Còn giữ</TableHead>
                    <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {guides.map((g) => {
                    const b = g.bookingId ? bookings.get(g.bookingId) : undefined;
                    return (
                      <TableRow key={`${g.resourceId}|${g.bookingId ?? ""}`}>
                        <TableCell className="pl-6">{res.get(g.resourceId)}</TableCell>
                        <TableCell>{b ? <><Link href={bookingUrl(b, "costs")} className="font-mono text-xs hover:underline">{b.bookingNo}</Link> <span className="text-xs text-muted-foreground">{b.customerName}{b.endDate <= today ? " · đã về" : ""}</span></> : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(g.advance)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(g.collected)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(g.spend)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(g.returned)}</TableCell>
                        <TableCell className={cn("text-right font-medium tabular-nums", g.outstanding < 0 && "text-rose-700")}>{money(g.outstanding)}{g.outstanding < 0 && <div className="text-xs font-normal">công ty nợ guide</div>}</TableCell>
                        <TableCell className="pr-6 text-right">{b && <Button asChild size="sm" variant="outline" className="h-7"><Link href={`${bookingUrl(b, "costs")}/guide/${g.resourceId}`}>Quyết toán</Link></Button>}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}
