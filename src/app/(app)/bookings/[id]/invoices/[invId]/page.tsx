import { notFound } from "next/navigation";
import { TripBar } from "@/components/trip-bar";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge as TripBkBadge, OpsStatusBadge as TripOpsBadge } from "@/components/status-badge";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { fmtDate } from "@/lib/domain/dates";
import { receivedUsd } from "@/lib/domain/invoice";
import { firstName } from "@/lib/domain/message";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { InvoiceEditor } from "../invoice-client";

export const metadata = { title: "Invoice" };

export default async function InvoiceEditPage({ params }: { params: Promise<{ id: string; invId: string }> }) {
  const { id, invId } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const inv = d.customerInvoices.find((x) => x.id === invId && x.bookingId === b.id);
  if (!inv) notFound();
  const users = await usersMap();
  const received = receivedUsd(d.payments.filter((p) => p.bookingId === b.id), inv.fxRate);
  return (
    <>
      <PageHeader title={inv.invoiceNo} crumbs={[{ href: tripHomeHref(b), label: b.customerName }, { href: `/bookings/${b.id}/invoices`, label: "Invoice" }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "invoices")} badges={<><TripBkBadge s={b.status} /><TripOpsBadge s={b.opsStatus} /></>} />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {inv.status === "SENT" ? <ToneBadge t="green">Đã gửi {inv.sentAt ? fmtDate(inv.sentAt.slice(0, 10)) : ""}</ToneBadge> : <ToneBadge t="gray">Nháp</ToneBadge>}
          {inv.viewCount > 0 && <span className="text-muted-foreground">Khách đã mở {inv.viewCount} lần · lần cuối {inv.lastViewedAt ? fmtDate(inv.lastViewedAt.slice(0, 10)) : ""}</span>}
        </div>
        <InvoiceEditor
          inv={inv}
          bookingId={b.id}
          code={b.code}
          customer={{ name: b.customerName, email: b.email, phone: b.phone, address: b.nationality }}
          settings={d.settings}
          received={received}
          phone={b.phone}
          email={b.email}
          firstName={firstName(b.customerName)}
          sales={users.get(b.salesId)?.name ?? "EmoAsia Travel"}
          canEdit={canRecordPayment(user, b)}
        />
      </PageBody>
    </>
  );
}
