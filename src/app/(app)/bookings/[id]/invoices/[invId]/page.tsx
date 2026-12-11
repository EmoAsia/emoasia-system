import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoiceDocument } from "@/components/invoice-document";
import { PageBody, PageHeader } from "@/components/page-header";
import { BookingStatusBadge, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { Button } from "@/components/ui/button";
import { computeView, db, getBooking, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { DOC_MODE_LABEL, INVOICE_STATUS_LABEL, toVnd } from "@/lib/domain/invoice";
import { firstName } from "@/lib/domain/message";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { canRecordPayment, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { paymentsUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { InvoiceEditor } from "../invoice-client";

export const metadata = { title: "Invoice" };

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function InvoiceEditPage({ params, searchParams }: { params: Promise<{ id: string; invId: string }>; searchParams: Promise<{ v?: string }> }) {
  const { id, invId } = await params;
  const { v } = await searchParams;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const today = todayISO();
  const views = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today);
  const view = views.find((x) => x.inv.id === invId);
  if (!view) notFound();
  const { inv } = view;
  const users = await usersMap();
  const version = v ? inv.versions.find((x) => String(x.n) === v) : undefined;
  const back = paymentsUrl(b);
  const others = views.filter((x) => x.inv.id !== inv.id && x.inv.status !== "VOID").reduce((t, x) => t + toVnd(x.inv, x.calc.total), 0);

  return (
    <>
      <PageHeader title={inv.invoiceNo} crumbs={[{ href: tripHomeHref(b), label: b.customerName }, { href: back, label: "Thanh toán" }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "payments")} stage={undefined} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm print:hidden">
          <ToneBadge t={inv.status === "SENT" ? "green" : inv.status === "VOID" ? "red" : "gray"}>{INVOICE_STATUS_LABEL[inv.status]}</ToneBadge>
          {inv.viewCount > 0 && <span className="text-muted-foreground">Khách đã mở {inv.viewCount} lần · lần cuối {inv.lastViewedAt ? timeFmt.format(new Date(inv.lastViewedAt)) : ""}</span>}
          {inv.versions.length > 0 && (
            <nav aria-label="Các bản đã gửi" className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Bản đã gửi:</span>
              <Link href={`?`} aria-current={!version ? "page" : undefined} className={cn("rounded-md border px-2 py-0.5 text-xs", !version ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>Hiện tại</Link>
              {inv.versions.map((x) => (
                <Link key={x.n} href={`?v=${x.n}`} aria-current={version?.n === x.n ? "page" : undefined} className={cn("rounded-md border px-2 py-0.5 text-xs", version?.n === x.n ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>
                  v{x.n} · {DOC_MODE_LABEL[x.mode]} · {fmtDate(x.sentAt.slice(0, 10))}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {version ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground print:hidden">
              Bản v{version.n} ({DOC_MODE_LABEL[version.mode]}) gửi lúc {timeFmt.format(new Date(version.sentAt))}{version.sentById ? ` bởi ${users.get(version.sentById)?.name ?? ""}` : ""} — đúng như khách nhận lúc đó.{" "}
              <Button asChild variant="link" size="sm" className="h-auto p-0"><Link href="?">Về bản hiện tại</Link></Button>
            </p>
            <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border bg-white shadow-sm">
              <InvoiceDocument data={version.data} settings={d.settings} />
            </div>
          </div>
        ) : (
          <InvoiceEditor
            key={`${inv.id}-${inv.updatedAt}-${inv.status}`}
            inv={inv}
            booking={{ id: b.id, bookingNo: b.bookingNo, customerName: b.customerName, email: b.email, phone: b.phone, nationality: b.nationality, startDate: b.startDate, price: computeView(d, b, today).finance.price }}
            otherInvoicesVnd={others}
            payments={view.payments.map((p) => ({ date: p.date, kind: p.kind, amount: p.amount, currency: p.currency, originalAmount: p.originalAmount }))}
            settings={d.settings}
            today={today}
            firstName={firstName(inv.billTo?.name || b.customerName)}
            sales={users.get(b.salesId)?.name ?? "EmoAsia Travel"}
            canEdit={canRecordPayment(user, b)}
            backHref={back}
          />
        )}
      </PageBody>
    </>
  );
}
