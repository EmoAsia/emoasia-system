import { isSale } from "@/lib/domain/booking-state";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { FinanceNav } from "./_lib/finance-nav";
import { ArTable, arRowsOf } from "./_lib/ar-table";
import { financePage } from "./_lib/context";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { pickTab } from "@/lib/tabs";
import { allBookingViews } from "@/lib/data/repo";
import { guideCover } from "@/lib/domain/finance/guide";
import { isOutstanding, supplierLines } from "@/lib/domain/supplier-ledger";
import { cashflowWeeks, receivables, type Receivable } from "@/lib/domain/cashflow";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { balancesByHolder, fundBalances, isPrepaid } from "@/lib/domain/finance/txn";
import { moneyShort } from "@/lib/format";
import { showNum } from "@/lib/num-text";
import { cn } from "@/lib/utils";

export const metadata = { title: "Tài chính" };
export const dynamic = "force-dynamic";


const TABS = ["ar", "cash"] as const;

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { d, today, tabs } = await financePage("overview");
  const tab = pickTab((await searchParams).tab, TABS);
  const views = await allBookingViews(today);
  const users = new Map(d.users.map((u) => [u.id, u]));
  const byId = new Map(d.bookings.map((b) => [b.id, b]));

  // Phải thu
  const ar: Receivable[] = views.filter((v) => isSale(v.booking)).flatMap((v) => receivables(v.finance.dues, today));
  const { rows: arRows, byBucket, total: arTotal } = arRowsOf(ar);
  const holding = views.reduce((t, v) => t + (v.booking.status !== "CANCELLED" ? Math.max(0, v.finance.holding) : 0), 0);

  // Phải trả NCC
  const supById = new Map(d.suppliers.map((x) => [x.id, x]));
  const ap = supplierLines(d.services, d.supplierPayments, d.bookings, (id) => supById.get(id), guideCover(d))
    .filter(isOutstanding)
    .map((l) => ({ dueDate: l.dueDate ?? today, amount: l.due }));
  const apTotal = ap.reduce((t, x) => t + x.amount, 0);
  const apOverdue = ap.filter((x) => x.dueDate < today).reduce((t, x) => t + x.amount, 0);

  // Dòng tiền
  // Tiền đang có: chỉ người xem được sổ / báo cáo tháng (có số dư quỹ)
  const funds = tabs.includes("txns") || tabs.includes("monthly") ? d.finAccounts.filter((a) => a.active && !isPrepaid(a)) : [];
  const cash = balancesByHolder(fundBalances(funds, d.finTxns, d.settings.usdRate), d.settings.usdRate).total;
  const inCur = (c: "VND" | "USD") => Object.entries(cash.cells).filter(([k]) => k.endsWith(c)).reduce((t, [, n]) => t + n, 0);
  const weeks = cashflowWeeks(ar, ap, today, 8, cash.totalVnd);
  const maxFlow = Math.max(1, ...weeks.map((w) => Math.max(w.inflow, w.outflow)));
  const in30 = ar.filter((x) => diffDays(today, x.dueDate) <= 30).reduce((t, x) => t + x.amount, 0);
  const out30 = ap.filter((x) => diffDays(today, x.dueDate) <= 30).reduce((t, x) => t + x.amount, 0);

  return (
    <>
      <PageHeader
        title="Tài chính"
        info="Phải trả NCC chi tiết từng khoản (và ghi đã trả) ở Trả nhà cung cấp."
        actions={
          <>
            <Button asChild variant="outline" size="sm"><Link href="/operations/payables">Trả nhà cung cấp</Link></Button>
          </>
        }
      />
      <PageBody>
        <FinanceNav tabs={tabs} active="overview" />
        <div className={cn("grid gap-4 sm:grid-cols-2", funds.length ? "xl:grid-cols-5" : "xl:grid-cols-4")}>
          {funds.length > 0 && <StatCard label="Tiền đang có" value={moneyShort(cash.totalVnd)} tone={cash.totalVnd < 0 ? "bad" : undefined} hint={inCur("USD") ? <>{moneyShort(inCur("VND"))} VND + {showNum(inCur("USD"), "USD")} USD</> : `${funds.length} quỹ`} info="Tổng số dư các quỹ, USD quy theo tỷ giá Thông số; không gồm tiền trả trước ở NCC và khoản chưa ghi quỹ." />}
          <StatCard label="Khách còn phải trả" value={moneyShort(arTotal)} hint={`${arRows.length} booking`} />
          <StatCard label="Quá hạn thu" value={moneyShort(arTotal - byBucket.get("CURRENT")!)} tone={arTotal - byBucket.get("CURRENT")! > 0 ? "bad" : "good"} hint={`${arRows.filter((r) => r.worst > 0).length} booking quá hạn`} />
          <StatCard label="Còn phải trả NCC" value={moneyShort(apTotal)} hint={<>Quá hạn {moneyShort(apOverdue)}</>} tone={apOverdue > 0 ? "warn" : undefined} />
          <StatCard label="30 ngày tới (thu − chi)" value={moneyShort(in30 - out30)} tone={in30 - out30 < 0 ? "bad" : "good"} hint={<>Thu {moneyShort(in30)} · Chi {moneyShort(out30)} · đang giữ của khách {moneyShort(holding)}</>} />
        </div>

        <UrlTabs value={tab} first={TABS[0]}>
          <TabsList>
            <TabsTrigger value="ar">Công nợ phải thu</TabsTrigger>
            <TabsTrigger value="cash">Dòng tiền 8 tuần</TabsTrigger>
          </TabsList>

          <TabsContent value="ar" className="space-y-4">
            <ArTable rows={arRows} byBucket={byBucket} total={arTotal} users={users} bookings={byId} />
          </TabsContent>


          <TabsContent value="cash">
            <Card>
              <CardHeader>
                <CardTitle>Dòng tiền dự kiến<InfoTip>Thu = các đợt khách còn phải trả theo hạn · Chi = phải trả NCC theo ngày dịch vụ. Khoản quá hạn tính vào tuần này. {funds.length ? "Số dư dự kiến = tiền đang có + thu − chi luỹ kế." : "Luỹ kế tính từ hôm nay, chưa gồm số dư tài khoản."}</InfoTip></CardTitle>
              </CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-6">Tuần</TableHead>
                      <TableHead className="w-[40%]">Thu / Chi</TableHead>
                      <TableHead className="text-right">Thu</TableHead>
                      <TableHead className="text-right">Chi</TableHead>
                      <TableHead className="text-right">Chênh lệch</TableHead>
                      <TableHead className="pr-6 text-right">{funds.length ? "Số dư dự kiến" : "Luỹ kế"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {weeks.map((w, i) => (
                      <TableRow key={w.start}>
                        <TableCell className="pl-6 whitespace-nowrap">{i === 0 ? "Tuần này" : `${fmtDate(w.start).slice(0, 5)} – ${fmtDate(w.end).slice(0, 5)}`}</TableCell>
                        <TableCell>
                          <div className="space-y-1" aria-hidden>
                            <div className="h-2 rounded bg-emerald-500" style={{ width: `${(w.inflow / maxFlow) * 100}%` }} />
                            <div className="h-2 rounded bg-rose-400" style={{ width: `${(w.outflow / maxFlow) * 100}%` }} />
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">{moneyShort(w.inflow)}</TableCell>
                        <TableCell className="text-right tabular-nums text-rose-700 dark:text-rose-400">{moneyShort(w.outflow)}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", w.net < 0 && "text-rose-700")}>{moneyShort(w.net)}</TableCell>
                        <TableCell className={cn("pr-6 text-right font-medium tabular-nums", w.cumulative < 0 && "text-rose-700")}>{moneyShort(w.cumulative)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </UrlTabs>
      </PageBody>
    </>
  );
}
