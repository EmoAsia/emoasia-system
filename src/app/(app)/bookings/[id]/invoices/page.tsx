import Link from "next/link";
import { TripBar } from "@/components/trip-bar";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge as TripBkBadge, OpsStatusBadge as TripOpsBadge } from "@/components/status-badge";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { fmtDate } from "@/lib/domain/dates";
import { fmtUsd, invoiceTotals } from "@/lib/domain/invoice";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { NewInvoiceButton } from "./invoice-client";

export const metadata = { title: "Invoice gửi khách" };

export default async function BookingInvoicesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const users = await usersMap();
  const list = d.customerInvoices.filter((x) => x.bookingId === b.id);
  return (
    <>
      <PageHeader title="Invoice gửi khách" crumbs={[{ href: "/bookings", label: "Bookings" }, { href: tripHomeHref(b), label: b.customerName }]} actions={canRecordPayment(user, b) ? <NewInvoiceButton bookingId={b.id} hasPrevious={list.length > 0} /> : undefined} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "invoices")} badges={<><TripBkBadge s={b.status} /><TripOpsBadge s={b.opsStatus} /></>} />
        <Card>
          <CardHeader>
            <CardTitle>{b.customerName} · <span className="font-mono text-sm">{b.code}</span></CardTitle>
            <CardDescription>Invoice đầu tiên lấy giá từ booking (quy USD theo tỉ giá). Invoice sau copy invoice trước và hiện &quot;Amount received / Balance due&quot; để đòi phần còn lại.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Số invoice</TableHead><TableHead>Ngày</TableHead><TableHead className="text-right">Tổng</TableHead><TableHead className="text-right">Tổng cọc</TableHead><TableHead>Trạng thái</TableHead><TableHead className="pr-6">Người tạo</TableHead></TableRow></TableHeader>
              <TableBody>
                {list.length === 0 && <TableRow><TableCell colSpan={6} className="pl-6 text-muted-foreground">Chưa có invoice</TableCell></TableRow>}
                {list.map((x) => {
                  const t = invoiceTotals(x);
                  return (
                    <TableRow key={x.id}>
                      <TableCell className="pl-6"><Link href={`/bookings/${b.id}/invoices/${x.id}`} className="font-mono text-xs hover:underline">{x.invoiceNo}</Link></TableCell>
                      <TableCell>{fmtDate(x.issuedDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtUsd(t.total)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtUsd(t.totalDeposit)}</TableCell>
                      <TableCell>
                        {x.status === "SENT" ? <ToneBadge t="green">Đã gửi {x.sentAt ? fmtDate(x.sentAt.slice(0, 10)) : ""}</ToneBadge> : <ToneBadge t="gray">Nháp</ToneBadge>}
                        {x.viewCount > 0 && <span className="ml-2 text-xs text-muted-foreground">khách mở {x.viewCount} lần</span>}
                      </TableCell>
                      <TableCell className="pr-6">{users.get(x.createdById ?? "")?.name}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
