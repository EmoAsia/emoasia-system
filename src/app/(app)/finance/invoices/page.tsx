import Link from "next/link";
import { Download } from "lucide-react";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { invoiceState, monthOf, settlementFigures } from "@/lib/domain/accounting";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { serviceAmount } from "@/lib/domain/finance";
import { money, moneyShort } from "@/lib/format";
import { requireFinancePage } from "../guard";
import { SupplierInvoiceDialog } from "../finance-client";

export const metadata = { title: "Hoá đơn & MISA" };
export const dynamic = "force-dynamic";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { d, today, manage } = await requireFinancePage();
  const { m } = await searchParams;
  const month = m && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7);
  const bk = new Map(d.bookings.map((b) => [b.id, b]));
  const live = d.bookings.filter((b) => b.status !== "CANCELLED" && b.opsStatus !== "NOT_SENT");
  const invByBooking = new Map<string, typeof d.salesInvoices>();
  for (const i of d.salesInvoices) invByBooking.set(i.bookingId, [...(invByBooking.get(i.bookingId) ?? []), i]);
  const pending = live.filter((b) => invoiceState(b, invByBooking.get(b.id) ?? []) === "PENDING").sort((a, x) => (a.endDate < x.endDate ? -1 : 1));
  const unknown = live.filter((b) => invoiceState(b, invByBooking.get(b.id) ?? []) === "UNKNOWN" && monthOf(b.endDate) <= month && !b.settlementLegacy);
  const issued = d.salesInvoices.filter((i) => monthOf(i.invoiceDate) === month);
  const vatOut = issued.reduce((t, i) => t + i.vatAmount, 0);
  const svcIn = d.services.filter((s) => s.invoiceReceivedAt && monthOf(s.invoiceReceivedAt) === month);
  const vatIn = svcIn.reduce((t, s) => t + (s.invoiceVatAmount ?? 0), 0);
  const missingIn = d.services
    .filter((s) => s.vat === "VAT" && !s.invoiceNo && s.status !== "CANCELLED")
    .map((s) => ({ s, b: bk.get(s.bookingId)! }))
    .filter((x) => x.b && x.b.endDate < today && x.b.opsStatus !== "NOT_SENT")
    .sort((a, x) => (a.b.endDate < x.b.endDate ? -1 : 1));
  const revenueOf = (id: string) => {
    const b = bk.get(id)!;
    return settlementFigures({ booking: b, services: [], payments: [], supplierPayments: [], adjustments: d.adjustments.filter((a) => a.bookingId === id), ledger: [] }).revenue;
  };

  return (
    <>
      <PageHeader
        title="Hoá đơn & MISA"
        crumbs={[{ href: "/finance", label: "Tài chính" }]}
        actions={
          <>
            <MonthPicker value={month} current={today.slice(0, 7)} />
            {manage && (
              <Button asChild size="sm"><a href={`/api/finance/misa?m=${month}`}><Download /> Xuất MISA {fmtMonth(month)}</a></Button>
            )}
          </>
        }
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label="Chờ xuất HĐ đầu ra" value={pending.length} tone={pending.length ? "warn" : "good"} hint="Khách lấy VAT, chưa có số HĐ" />
          <StatCard label="Chưa rõ khách lấy VAT" value={unknown.length} tone={unknown.length ? "warn" : undefined} hint="Tour đã / đang kết thúc tới tháng này" />
          <StatCard label={`Thuế đầu ra ${fmtMonth(month)}`} value={moneyShort(vatOut)} hint={`${issued.length} hoá đơn`} />
          <StatCard label={`Thuế đầu vào ${fmtMonth(month)}`} value={moneyShort(vatIn)} hint={`${svcIn.length} HĐ NCC nhận trong tháng`} />
          <StatCard label="HĐ NCC còn thiếu" value={missingIn.length} tone={missingIn.length ? "warn" : "good"} hint="Dịch vụ có VAT, tour đã kết thúc" />
        </div>
        <p className="text-sm text-muted-foreground">
          File MISA gồm phiếu thu, phiếu chi, bán hàng (doanh thu theo ngày kết thúc tour), mua hàng / giá vốn và nghiệp vụ khác (guide thu hộ, chi hộ). Cột và tài khoản mặc định cần kế toán khớp với mẫu import MISA đang dùng.
        </p>

        <Tabs defaultValue="out">
          <TabsList>
            <TabsTrigger value="out">Đầu ra ({pending.length + issued.length})</TabsTrigger>
            <TabsTrigger value="in">Đầu vào ({missingIn.length + svcIn.length})</TabsTrigger>
            <TabsTrigger value="unknown">Chưa rõ VAT ({unknown.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="out" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Chờ xuất hoá đơn</CardTitle><CardDescription>Ghi số hoá đơn ở trang Quyết toán của booking</CardDescription></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-6">Booking</TableHead><TableHead>Người mua · MST</TableHead><TableHead>Kết thúc</TableHead><TableHead className="pr-6 text-right">Doanh thu</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {pending.length === 0 && <TableRow><TableCell colSpan={4} className="pl-6 text-muted-foreground">Không có</TableCell></TableRow>}
                    {pending.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="pl-6"><Link href={`/bookings/${b.id}/settlement`} className="font-mono text-xs hover:underline">{b.code}</Link><div className="text-xs text-muted-foreground">{b.customerName}</div></TableCell>
                        <TableCell>{b.invoiceBuyerName ?? <span className="text-amber-700">Thiếu thông tin</span>}{b.invoiceTaxCode && <span className="text-xs text-muted-foreground"> · {b.invoiceTaxCode}</span>}</TableCell>
                        <TableCell>{fmtDate(b.endDate)}</TableCell>
                        <TableCell className="pr-6 text-right tabular-nums">{money(revenueOf(b.id))}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Đã xuất trong {fmtMonth(month)}</CardTitle></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-6">Số HĐ</TableHead><TableHead>Ngày</TableHead><TableHead>Booking</TableHead><TableHead className="text-right">Chưa thuế</TableHead><TableHead className="text-right">Thuế</TableHead><TableHead className="pr-6 text-right">Tổng</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {issued.length === 0 && <TableRow><TableCell colSpan={6} className="pl-6 text-muted-foreground">Chưa có</TableCell></TableRow>}
                    {issued.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell className="pl-6 font-mono">{i.invoiceNo}</TableCell>
                        <TableCell>{fmtDate(i.invoiceDate)}</TableCell>
                        <TableCell><Link href={`/bookings/${i.bookingId}/settlement`} className="font-mono text-xs hover:underline">{bk.get(i.bookingId)?.code}</Link></TableCell>
                        <TableCell className="text-right tabular-nums">{money(i.amount - i.vatAmount)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(i.vatAmount)} <span className="text-xs text-muted-foreground">({i.vatRate}%)</span></TableCell>
                        <TableCell className="pr-6 text-right tabular-nums">{money(i.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="in" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Hoá đơn NCC còn thiếu</CardTitle><CardDescription>Dịch vụ đánh dấu &quot;Có VAT&quot; trên phiếu điều tour, tour đã kết thúc, chưa có số HĐ</CardDescription></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-6">NCC</TableHead><TableHead>Dịch vụ · booking</TableHead><TableHead>Kết thúc</TableHead><TableHead className="text-right">Chi phí</TableHead><TableHead className="pr-6" /></TableRow></TableHeader>
                  <TableBody>
                    {missingIn.length === 0 && <TableRow><TableCell colSpan={5} className="pl-6 text-muted-foreground">Đủ hoá đơn</TableCell></TableRow>}
                    {missingIn.map(({ s, b }) => (
                      <TableRow key={s.id}>
                        <TableCell className="pl-6 font-medium">{s.supplierName ?? "—"}</TableCell>
                        <TableCell>{s.description} · <Link href={`/bookings/${b.id}/ops`} className="font-mono text-xs hover:underline">{b.code}</Link></TableCell>
                        <TableCell>{fmtDate(b.endDate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(serviceAmount(s))}</TableCell>
                        <TableCell className="pr-6 text-right"><SupplierInvoiceDialog s={{ ...s, amount: serviceAmount(s) }} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Nhận trong {fmtMonth(month)}</CardTitle></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-6">NCC</TableHead><TableHead>Số HĐ</TableHead><TableHead>Ngày nhận</TableHead><TableHead className="text-right">Tổng HĐ</TableHead><TableHead className="text-right">Thuế</TableHead><TableHead className="pr-6" /></TableRow></TableHeader>
                  <TableBody>
                    {svcIn.length === 0 && <TableRow><TableCell colSpan={6} className="pl-6 text-muted-foreground">Chưa có</TableCell></TableRow>}
                    {svcIn.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="pl-6">{s.supplierName}<div className="text-xs text-muted-foreground">{s.description} · {bk.get(s.bookingId)?.code}</div></TableCell>
                        <TableCell className="font-mono">{s.invoiceNo ?? "—"}</TableCell>
                        <TableCell>{fmtDate(s.invoiceReceivedAt)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(s.invoiceAmount ?? serviceAmount(s))}</TableCell>
                        <TableCell className="text-right tabular-nums">{s.invoiceVatAmount !== undefined ? money(s.invoiceVatAmount) : <span className="text-amber-700">chưa nhập</span>}</TableCell>
                        <TableCell className="pr-6 text-right"><SupplierInvoiceDialog s={{ ...s, amount: serviceAmount(s) }} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="unknown">
            <Card>
              <CardHeader><CardTitle>Chưa rõ khách có lấy hoá đơn VAT</CardTitle><CardDescription>Cập nhật ở trang Quyết toán (Thông tin hoá đơn). Ghi chú VAT cũ hiển thị để tham khảo.</CardDescription></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader><TableRow><TableHead className="pl-6">Booking</TableHead><TableHead>Kết thúc</TableHead><TableHead className="pr-6">Ghi chú VAT cũ</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {unknown.length === 0 && <TableRow><TableCell colSpan={3} className="pl-6 text-muted-foreground">Không có</TableCell></TableRow>}
                    {unknown.slice(0, 200).map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="pl-6"><Link href={`/bookings/${b.id}/settlement`} className="font-mono text-xs hover:underline">{b.code}</Link><div className="text-xs text-muted-foreground">{b.customerName}</div></TableCell>
                        <TableCell>{fmtDate(b.endDate)}</TableCell>
                        <TableCell className="pr-6 text-xs">{b.vatNote ?? "—"}</TableCell>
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
