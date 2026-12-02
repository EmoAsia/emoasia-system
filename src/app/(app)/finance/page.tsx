import Link from "next/link";
import { notFound } from "next/navigation";
import { bookingUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { allBookingViews, db } from "@/lib/data/repo";
import { AGING_BUCKETS, AGING_LABEL, cashflowWeeks, payables, receivables, type AgingBucket, type Receivable } from "@/lib/domain/cashflow";
import { diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { money, moneyShort } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Tài chính" };
export const dynamic = "force-dynamic";

const BUCKET_TONE: Record<AgingBucket, "gray" | "amber" | "red"> = { CURRENT: "gray", D1_30: "amber", D31_60: "red", D60P: "red" };

export default async function FinancePage() {
  const user = await requireUser();
  if (!can(user, "finance.view_all")) notFound();
  const today = todayISO();
  const d = await db();
  const views = await allBookingViews(today);
  const users = new Map(d.users.map((u) => [u.id, u]));
  const byId = new Map(d.bookings.map((b) => [b.id, b]));
  const href = (bookingId: string) => {
    const b = byId.get(bookingId);
    return bookingUrl({ id: bookingId });
  };

  // Phải thu
  const ar: Receivable[] = views.flatMap((v) => receivables(v.booking, v.finance.price, v.finance.paid, d.paymentDues, today));
  const arTotal = ar.reduce((t, x) => t + x.amount, 0);
  const byBucket = new Map<AgingBucket, number>(AGING_BUCKETS.map((k) => [k, 0]));
  for (const x of ar) byBucket.set(x.bucket, byBucket.get(x.bucket)! + x.amount);
  const arByBooking = new Map<string, Receivable[]>();
  for (const x of ar) arByBooking.set(x.bookingId, [...(arByBooking.get(x.bookingId) ?? []), x]);
  const arRows = [...arByBooking]
    .map(([id, xs]) => ({ id, xs, total: xs.reduce((t, x) => t + x.amount, 0), worst: Math.max(...xs.map((x) => x.daysOverdue)) }))
    .sort((a, b) => b.worst - a.worst || b.total - a.total);
  const holding = views.reduce((t, v) => t + (v.booking.status !== "CANCELLED" ? Math.max(0, v.finance.holding) : 0), 0);

  // Phải trả NCC
  const live = new Set(d.bookings.filter((b) => b.status !== "CANCELLED").map((b) => b.id));
  const ap = payables(d.services.filter((s) => live.has(s.bookingId)), d.supplierPayments, new Map(d.bookings.map((b) => [b.id, b.startDate])));
  const apTotal = ap.reduce((t, x) => t + x.amount, 0);
  const apOverdue = ap.filter((x) => x.dueDate < today).reduce((t, x) => t + x.amount, 0);
  const apBySupplier = new Map<string, { amount: number; next: string; count: number }>();
  for (const x of ap) {
    const cur = apBySupplier.get(x.supplier) ?? { amount: 0, next: "9999-12-31", count: 0 };
    apBySupplier.set(x.supplier, { amount: cur.amount + x.amount, next: x.dueDate < cur.next ? x.dueDate : cur.next, count: cur.count + 1 });
  }
  const apRows = [...apBySupplier].sort((a, b) => a[1].next.localeCompare(b[1].next));

  // Dòng tiền
  const weeks = cashflowWeeks(ar, ap, today, 8);
  const maxFlow = Math.max(1, ...weeks.map((w) => Math.max(w.inflow, w.outflow)));
  const in30 = ar.filter((x) => diffDays(today, x.dueDate) <= 30).reduce((t, x) => t + x.amount, 0);
  const out30 = ap.filter((x) => diffDays(today, x.dueDate) <= 30).reduce((t, x) => t + x.amount, 0);

  return (
    <>
      <PageHeader title="Tài chính" />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Khách còn phải trả" value={moneyShort(arTotal)} hint={`${arRows.length} booking`} />
          <StatCard label="Quá hạn thu" value={moneyShort(arTotal - byBucket.get("CURRENT")!)} tone={arTotal - byBucket.get("CURRENT")! > 0 ? "bad" : "good"} hint={`${arRows.filter((r) => r.worst > 0).length} booking quá hạn`} />
          <StatCard label="Còn phải trả NCC" value={moneyShort(apTotal)} hint={<>Quá hạn {moneyShort(apOverdue)}</>} tone={apOverdue > 0 ? "warn" : undefined} />
          <StatCard label="30 ngày tới (thu − chi)" value={moneyShort(in30 - out30)} tone={in30 - out30 < 0 ? "bad" : "good"} hint={<>Thu {moneyShort(in30)} · Chi {moneyShort(out30)} · đang giữ của khách {moneyShort(holding)}</>} />
        </div>

        <Tabs defaultValue="ar">
          <TabsList>
            <TabsTrigger value="ar">Công nợ phải thu</TabsTrigger>
            <TabsTrigger value="ap">Phải trả nhà cung cấp</TabsTrigger>
            <TabsTrigger value="cash">Dòng tiền 8 tuần</TabsTrigger>
          </TabsList>

          <TabsContent value="ar" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              {AGING_BUCKETS.map((k) => (
                <div key={k} className="rounded-lg border p-3">
                  <div className="text-xs text-muted-foreground">{AGING_LABEL[k]}</div>
                  <div className={cn("text-lg font-semibold tabular-nums", k !== "CURRENT" && byBucket.get(k)! > 0 && "text-rose-600")}>{money(byBucket.get(k))}</div>
                  <div className="mt-1 h-1.5 rounded bg-muted"><div className={cn("h-full rounded", k === "CURRENT" ? "bg-muted-foreground/40" : "bg-rose-500")} style={{ width: `${arTotal ? (byBucket.get(k)! / arTotal) * 100 : 0}%` }} /></div>
                </div>
              ))}
            </div>
            <Card className="py-0">
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Booking</TableHead>
                      <TableHead>Sales</TableHead>
                      <TableHead>Các đợt còn thu</TableHead>
                      <TableHead className="text-right">Còn phải thu</TableHead>
                      <TableHead className="pr-4 text-right">Tuổi nợ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {arRows.map((r) => {
                      const b = byId.get(r.id)!;
                      const worst = r.xs.find((x) => x.daysOverdue === r.worst)!;
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="pl-4">
                            <Link href={href(r.id)} className="font-medium hover:underline">{b.customerName}</Link>
                            <div className="font-mono text-xs text-muted-foreground">{b.code} · đi {fmtDate(b.startDate)}</div>
                          </TableCell>
                          <TableCell>{users.get(b.salesId)?.name}</TableCell>
                          <TableCell className="text-xs">
                            {r.xs.map((x) => (
                              <div key={x.label + x.dueDate}>{x.label}: {money(x.amount)} · hạn {fmtDate(x.dueDate)}</div>
                            ))}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">{money(r.total)}</TableCell>
                          <TableCell className="pr-4 text-right">
                            <ToneBadge t={BUCKET_TONE[worst.bucket]}>{r.worst > 0 ? `${r.worst} ngày` : "Chưa đến hạn"}</ToneBadge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {arRows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Không có công nợ</TableCell></TableRow>}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={3} className="pl-4">Tổng</TableCell>
                      <TableCell className="text-right tabular-nums">{money(arTotal)}</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableFooter>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="ap">
            <Card className="py-0">
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Nhà cung cấp</TableHead>
                      <TableHead className="text-right">Số dịch vụ</TableHead>
                      <TableHead>Hạn gần nhất</TableHead>
                      <TableHead className="pr-4 text-right">Còn phải trả</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {apRows.map(([name, x]) => (
                      <TableRow key={name}>
                        <TableCell className="pl-4 font-medium">{name}</TableCell>
                        <TableCell className="text-right">{x.count}</TableCell>
                        <TableCell>
                          {fmtDate(x.next)} {x.next < today && <ToneBadge t="red" className="ml-1">Quá hạn</ToneBadge>}
                          {x.next >= today && diffDays(today, x.next) <= 7 && <ToneBadge t="amber" className="ml-1">Trong 7 ngày</ToneBadge>}
                        </TableCell>
                        <TableCell className="pr-4 text-right font-medium tabular-nums">{money(x.amount)}</TableCell>
                      </TableRow>
                    ))}
                    {apRows.length === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">Không còn khoản phải trả</TableCell></TableRow>}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={3} className="pl-4">Tổng</TableCell>
                      <TableCell className="pr-4 text-right tabular-nums">{money(apTotal)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </CardContent>
            </Card>
            <p className="mt-2 text-xs text-muted-foreground">Hạn trả = ngày sử dụng dịch vụ trong Phiếu điều tour (chưa có ngày thì lấy ngày khởi hành). Không tính dịch vụ đã huỷ và booking đã huỷ.</p>
          </TabsContent>

          <TabsContent value="cash">
            <Card>
              <CardHeader>
                <CardTitle>Dòng tiền dự kiến</CardTitle>
                <CardDescription>Thu = các đợt khách còn phải trả theo hạn · Chi = phải trả NCC theo ngày dịch vụ. Khoản quá hạn tính vào tuần này. Luỹ kế tính từ hôm nay, chưa gồm số dư tài khoản.</CardDescription>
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
                      <TableHead className="pr-6 text-right">Luỹ kế</TableHead>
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
                        <TableCell className={cn("text-right tabular-nums", w.net < 0 && "text-rose-600")}>{moneyShort(w.net)}</TableCell>
                        <TableCell className={cn("pr-6 text-right font-medium tabular-nums", w.cumulative < 0 && "text-rose-600")}>{moneyShort(w.cumulative)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
}
