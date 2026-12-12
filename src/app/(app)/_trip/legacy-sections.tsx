import { ExternalLink } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { BookingStatusBadge, OpsStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { bookingView, db, getBooking } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canEditBookingSales, canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { tripBarProps } from "@/lib/trip-bar-data";
import { AddDocumentForm } from "../requests/[id]/request-actions";
import { PaymentsPanel } from "./payments-panel";
import { CostsPanel } from "./costs-panel";

const TITLE = { payments: "Invoice", receipts: "Thu", costs: "Chi" } as const;

/**
 * Các mục của booking cũ không có request (trang chuyến đi không dùng được vì thiếu request).
 * /bookings/<id>/(payments|receipts|costs) không có request (trang chuyến đi không dùng được vì thiếu request) */
export async function LegacyPaymentsPage({ id, section }: { id: string; section: "payments" | "receipts" | "costs" }) {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const today = todayISO();
  const { finance } = await bookingView(b, today);
  return (
    <>
      <PageHeader title={TITLE[section]} crumbs={[{ href: "/bookings", label: "Bookings" }, { href: `/bookings/${b.id}`, label: b.code }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, section)} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>} />
        {section === "costs"
          ? <CostsPanel d={d} b={b} user={user} finance={finance} today={today} />
          : <PaymentsPanel part={section === "payments" ? "invoices" : "receipts"} d={d} b={b} finance={finance} today={today} canPay={canRecordPayment(user, b)} />}
      </PageBody>
    </>
  );
}

/** /bookings/<id>/docs của booking cũ không có request */
export async function LegacyDocsPage({ id }: { id: string }) {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const docs = d.documents.filter((x) => x.bookingId === b.id);
  return (
    <>
      <PageHeader title="Tài liệu" crumbs={[{ href: "/bookings", label: "Bookings" }, { href: `/bookings/${b.id}`, label: b.code }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "overview")} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>} />
        <Card className="max-w-3xl">
          <CardHeader><CardTitle>Tài liệu<InfoTip>Bảng tính giá, chương trình, invoice… (link Google Drive)</InfoTip></CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {docs.length === 0 && <p className="text-sm text-muted-foreground">Chưa có tài liệu.</p>}
            <ul className="space-y-1.5 text-sm">
              {docs.map((doc) => (
                <li key={doc.id} className="flex items-center justify-between gap-2">
                  <a href={doc.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1.5 hover:underline">
                    <ExternalLink className="size-3.5 shrink-0" /> <span className="truncate">{DOCUMENT_KIND_LABEL[doc.kind]} {doc.label && <b>{doc.label}</b>}</span>
                  </a>
                  <span className="shrink-0 text-xs text-muted-foreground">{fmtDate(doc.createdAt)}</span>
                </li>
              ))}
            </ul>
            {(canEditBookingSales(user, b) || canRecordPayment(user, b)) && <AddDocumentForm bookingId={b.id} />}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
