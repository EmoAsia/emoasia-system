import { ExternalLink } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { bookingView, db, getBooking } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canEditBookingQuotes, canEditBookingSales, canRecordPayment, canSeeBooking, canViewBookingQuotes } from "@/lib/rbac";
import { quotesEnabled } from "@/lib/features";
import { quotesOfOwner } from "@/lib/domain/quote-owner";
import { bookingQuoteUrl } from "@/lib/trip-nav";
import { QuotesCard } from "./quotes-card";
import { NewQuoteButton } from "./new-quote-button";
import { programDocOf, ProgramDocCard } from "./docs-card";
import { requireUser } from "@/lib/session";
import { AddDocumentForm } from "../requests/[id]/request-actions";
import { PaymentsPanel } from "./payments-panel";
import { CostsPanel } from "./costs-panel";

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
        {section === "costs"
          ? <CostsPanel d={d} b={b} user={user} finance={finance} today={today} />
          : <PaymentsPanel part={section === "payments" ? "invoices" : "receipts"} d={d} b={b} finance={finance} today={today} canPay={canRecordPayment(user, b)} />}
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
    </>
  );
}

/** /bookings/<id>/quotes của booking cũ không có request: chương trình soạn ngay trong booking */
export async function LegacyQuotesPage({ id }: { id: string }) {
  const user = await requireUser();
  const b = await getBooking(id);
  const d = await db();
  if (!b || !quotesEnabled(d.settings) || !canViewBookingQuotes(user, b)) notFound();
  const quotes = quotesOfOwner(d.quotes, { bookingId: b.id });
  const programDoc = programDocOf(b, d.documents.filter((x) => x.bookingId === b.id), d.quotes);
  return (
    <div className="space-y-4">
      {programDoc && <ProgramDocCard doc={programDoc} />}
      <QuotesCard
        quotes={quotes}
        mainId={b.acceptedQuoteId}
        href={(rv) => bookingQuoteUrl(b, rv)}
        title="Chương trình"
        info="Chương trình của booking. Revision chính là lịch trình điều hành làm theo; giá bán, dịch vụ, invoice của booking sửa riêng."
        action={canEditBookingQuotes(user, b) ? <NewQuoteButton owner={{ bookingId: b.id }} label={quotes.length ? `Tạo RV${Math.max(...quotes.map((x) => x.revision)) + 1}` : "Tạo chương trình"} /> : undefined}
        empty={programDoc ? "Itinerary là link ngoài (ở trên)." : "Chưa có revision nào."}
      />
    </div>
  );
}
