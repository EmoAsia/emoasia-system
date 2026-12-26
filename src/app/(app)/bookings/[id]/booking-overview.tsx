import Link from "next/link";
import { ArrowRight, Banknote, Calculator, FileText, Folder, Map as MapIcon, Receipt } from "lucide-react";
import { Meter, Pill, Section } from "@/components/lean";
import { Button } from "@/components/ui/button";
import { computeView, db } from "@/lib/data/repo";
import { fundOptionsOf } from "@/lib/data/funds";
import { diffDays, fmtDate, fmtMonth } from "@/lib/domain/dates";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { fmtInv, priceGap, toVnd } from "@/lib/domain/invoice";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import type { Booking, DocumentKind, User } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { bookingRate, priceHint, type BookingFinance } from "@/lib/domain/finance";
import { CANCEL_REASON_LABEL } from "@/lib/domain/booking-state";
import { coveredDues, isSmallRest } from "@/lib/domain/schedule";
import { money, pct } from "@/lib/format";
import { bookingInvoiceCalcs } from "@/lib/invoice-view";
import { canEditBookingSales, canEditRequest, canRecordPayment, canSeeProfit, canViewBookingQuotes, canViewCustomers } from "@/lib/rbac";
import { bookingQuoteUrl, bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripOverviewDays, TripParts } from "./trip-parts";
import { PriceDriftBanner } from "../../_trip/price-drift";
import { ProgramMismatchBanner } from "../../_trip/program-mismatch";
import { AddDocumentForm, ChangeCustomerDialog } from "../../requests/[id]/request-actions";
import { AddPaymentDialog } from "./booking-actions";

const DOC_ICON: Record<DocumentKind, typeof FileText> = { PRICING: Calculator, PROGRAM: MapIcon, INVOICE: Receipt, FOLDER: Folder, OTHER: FileText };
const chip = "inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium transition-colors hover:bg-muted [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";
const ddmm = (x?: string) => fmtDate(x).slice(0, 5);

/**
 * Tổng quan booking (mọi booking, có hay không có request gốc): khối tiền (giá bán · đã thu · còn phải thu · lợi nhuận,
 * thanh tiến độ, đợt quá hạn / sắp tới, Ghi tiền về) → tình trạng từng phần (bấm sang mục) → lịch chuyến đi
 * theo ngày → Khách · Chuyến đi → Tài liệu (chip). Internal notes · Activity log do khung booking hiện ở cuối mọi mục.
 */
export async function BookingOverview({ user, b, today }: { user: User; b: Booking; today: string }) {
  const d = await db();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const r = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  const { finance: f, commission: c } = computeView(d, b, today);
  const showProfit = canSeeProfit(user, b);
  const payOk = canRecordPayment(user, b);
  const editBk = canEditBookingSales(user, b);
  const editReq = r ? canEditRequest(user, r) : false;
  const customer = r?.customerId ? d.customers.find((x) => x.id === r.customerId) : undefined;
  const otherTrips = customer ? d.requests.filter((x) => x.customerId === customer.id && x.id !== r?.id).length : 0;

  // Invoice & đợt thanh toán
  const views = bookingInvoiceCalcs(b, d.customerInvoices, d.payments, today).filter((x) => x.inv.status !== "VOID");
  const dues = views
    .flatMap(({ inv, calc }) => calc.installments.filter((x) => x.amount > 0 && x.state !== "PAID" && !isSmallRest(toVnd(inv, x.amount), toVnd(inv, x.remaining))).map((x) => ({ ...x, inv })))
    .sort((a, z) => a.dueDate.localeCompare(z.dueDate));
  const awaiting = d.finTxns.filter((t) => t.bookingId === b.id && t.kind === "CUSTOMER_IN" && isAwaitingConfirm(t));
  const waitingSum = awaiting.filter((x) => !x.flagNote).reduce((t, x) => t + x.amount, 0);
  const flaggedSum = awaiting.filter((x) => x.flagNote).reduce((t, x) => t + x.amount, 0);
  // Đợt đã được khoản đang chờ Kế toán xác nhận phủ hết → không báo quá hạn
  const waitingFor = new Set(views.flatMap(({ inv }) => [...coveredDues(
    dues.filter((x) => x.inv.id === inv.id).map((x) => ({ id: `${inv.id}-${x.id}`, remaining: toVnd(inv, x.remaining) })),
    awaiting.filter((t) => !t.flagNote && (t.invoiceId ? t.invoiceId === inv.id : views.length === 1)).reduce((t, x) => t + x.amount, 0),
  )]));
  const overdueVnd = Math.min(f.receivable, dues.filter((x) => x.state === "OVERDUE" && !waitingFor.has(`${x.inv.id}-${x.id}`)).reduce((t, x) => t + toVnd(x.inv, x.remaining), 0));
  const invOptions = views.map((x) => ({ id: x.inv.id, label: `${x.inv.invoiceNo}${x.inv.title ? ` · ${x.inv.title}` : ""}${x.inv.billTo?.name ? ` · ${x.inv.billTo.name}` : ""}` }));
  const firstDue = dues[0];
  const gap = views.length ? priceGap(views.reduce((t, x) => t + toVnd(x.inv, x.calc.total), 0), f.price) : undefined;

  // Chuyến bay đến / về
  const fl = d.flights.filter((x) => x.bookingId === b.id).sort((a, z) => (a.depDate < z.depDate ? -1 : 1));
  const arr = fl.find((x) => x.direction === "ARRIVAL");
  const dep = fl.filter((x) => x.direction === "DEPARTURE").at(-1);
  const travellers = d.travellers.filter((t) => t.bookingId === b.id).length;
  const flightOff = [arr && arr.arrDate !== b.startDate && `${arr.flightNo} hạ cánh ${ddmm(arr.arrDate)}, tour từ ${ddmm(b.startDate)}`, dep && dep.depDate !== b.endDate && `${dep.flightNo} cất cánh ${ddmm(dep.depDate)}, tour tới ${ddmm(b.endDate)}`].filter(Boolean) as string[];

  // Tài liệu: link Drive + invoice + revision chính
  const docs = d.documents.filter((x) => x.bookingId === b.id);
  const quotes = d.quotes.filter((q) => q.bookingId === b.id);
  const mainQuote = b.acceptedQuoteId ? quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  const showQuotes = quotesEnabled(d.settings) && canViewBookingQuotes(user, b);
  const chipCount = docs.length + views.length + (showQuotes && mainQuote ? 1 : 0);

  const tag = (s: string) => <span className="rounded bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">{s}</span>;

  return (
    <div className="@container min-w-0">
      <div className="space-y-5">
        <PriceDriftBanner b={b} />
        <ProgramMismatchBanner b={b} />
        {/* Khối tiền */}
        {b.status === "CANCELLED" ? <CancelledMoney b={b} f={f} showProfit={showProfit} by={users.get(b.cancelledById ?? "")?.name} openCancel={d.services.filter((s) => s.bookingId === b.id && s.pendingAction === "CANCEL" && s.status !== "CANCELLED").length}
          refund={payOk && f.refundDue > 0 && (
            <AddPaymentDialog
              id={b.id} methods={d.settings.paymentMethods} usdRate={b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate} today={today} invoices={invOptions} funds={fundOptionsOf(d)}
              preset={{ kind: "REFUND", currency: b.currency ?? "VND", amount: Math.round(f.refundDue / bookingRate(b)), invoiceId: views[0]?.inv.id, note: "Hoàn tiền huỷ tour" }}
              trigger={<Button size="sm" className="ml-auto max-sm:w-full"><Banknote /> Ghi hoàn tiền</Button>}
            />
          )} /> : (
        <div className="rounded-xl border bg-card px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="grid min-w-0 grid-cols-2 gap-x-7 gap-y-3 sm:flex sm:flex-wrap">
              <Num label="Giá bán" value={money(f.price)} hint={priceHint(b)} />
              <Num label="Đã thu" value={money(f.paid)} cls={f.paid > 0 ? "text-emerald-700" : undefined} />
              <Num label="Còn phải thu" value={money(f.receivable)} cls={overdueVnd > 0 ? "text-rose-700" : f.receivable > 0 ? "text-amber-700" : "text-emerald-700"} />
              {showProfit && f.cost <= 0 && b.opsStatus !== "COMPLETED" ? (
                <Num label="Lợi nhuận tạm tính" value={<span className="text-base font-normal text-muted-foreground">Chưa có chi phí</span>} />
              ) : showProfit ? (
                <Num
                  label={b.opsStatus === "COMPLETED" ? "Lợi nhuận" : "Lợi nhuận tạm tính"}
                  value={<>{money(f.profit)} <span className="text-sm font-normal text-muted-foreground">{pct(f.marginPct)}</span></>}
                  cls={f.marginFlag === "LOW" ? "text-rose-700" : undefined}
                  hint={`HH T${fmtMonth(c.month)}: ${money(c.main.amount + (c.support?.amount ?? 0))} · ${c.state === "FINAL" ? "đã chốt" : "tạm tính"}`}
                />
              ) : (
                <Num label="Chi phí" value={money(f.cost)} />
              )}
            </div>
            {payOk && f.receivable > 0 && (
              <AddPaymentDialog
                id={b.id}
                methods={d.settings.paymentMethods}
                usdRate={b.currency === "USD" && b.fxRate ? b.fxRate : d.settings.usdRate}
                today={today}
                invoices={invOptions}
                funds={fundOptionsOf(d)}
                preset={firstDue ? { kind: firstDue.part === "DEPOSIT" ? "DEPOSIT" : "BALANCE", currency: firstDue.inv.currency, amount: firstDue.remaining, invoiceId: firstDue.inv.id, note: `${firstDue.label} · ${firstDue.inv.invoiceNo}` } : undefined}
                trigger={<Button size="sm" className="ml-auto max-sm:w-full"><Banknote /> Ghi tiền về</Button>}
              />
            )}
          </div>
          <Meter
            className="mt-3"
            parts={[
              { value: f.paid, className: "bg-emerald-500" },
              { value: overdueVnd, className: "bg-rose-500" },
              { value: f.receivable - overdueVnd, className: "bg-primary/15" },
            ]}
          />
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            {dues.slice(0, 3).map((x) => {
              const fm = (n: number) => fmtInv(x.inv.currency, n);
              return (
                <span key={`${x.inv.id}-${x.id}`} className={cn("inline-flex items-center gap-1.5 before:size-1.5 before:rounded-full before:bg-current", waitingFor.has(`${x.inv.id}-${x.id}`) ? "text-amber-700" : x.state === "OVERDUE" ? "text-rose-700" : x.state === "DUE_SOON" && "text-amber-700")}>
                  {x.label} {fm(x.remaining)} {waitingFor.has(`${x.inv.id}-${x.id}`) ? "chờ kế toán xác nhận" : x.state === "OVERDUE" ? `quá hạn ${diffDays(x.dueDate, today)} ngày` : `hạn ${ddmm(x.dueDate)}`}
                </span>
              );
            })}
            {waitingSum > 0 && waitingFor.size === 0 && <span className="text-amber-700">Chờ kế toán xác nhận {money(waitingSum)}</span>}
            {flaggedSum > 0 && <span className="text-rose-700">Kế toán chưa thấy tiền {money(flaggedSum)}</span>}
            {views.length === 0 && f.price > 0 && <span>Chưa có invoice</span>}
            {gap !== undefined && <Link href={bookingUrl(b, "payments")} className="font-medium text-amber-700 hover:underline">Invoice lệch giá bán {gap > 0 ? "+" : "−"}{money(Math.abs(gap))}</Link>}
            {views.length === 1 ? (
              <Link href={`/bookings/${b.id}/invoices/${views[0].inv.id}`} className="font-medium text-primary hover:underline">Invoice {views[0].inv.invoiceNo} →</Link>
            ) : (
              <Link href={bookingUrl(b, "payments")} className="font-medium text-primary hover:underline">{views.length ? `${views.length} invoice` : "Invoice"} →</Link>
            )}
          </div>
        </div>
        )}

        <TripParts user={user} b={b} />
        <TripOverviewDays b={b} />

        {/* Khách · Chuyến đi */}
        <div className="grid gap-x-10 gap-y-7 pt-1 @2xl:grid-cols-2">
          <Section
            title={<span className="flex items-center gap-2">Khách {otherTrips > 0 && <Pill tone="green" title={`${otherTrips} chuyến khác`}>Khách quay lại</Pill>}</span>}
            action={
              <>
                {editReq && r && (
                  <ChangeCustomerDialog requestId={r.id} current={customer ? { id: customer.id, name: customer.name, otherTrips } : undefined} hasBooking />
                )}
                {customer && canViewCustomers(user) && <Button asChild variant="ghost" size="sm"><Link href={`/customers/${customer.id}`}>Hồ sơ <ArrowRight /></Link></Button>}
              </>
            }
          >
            <Dl rows={[
              ["Phone", <Contact key="p" kind="phone" value={b.phone ?? r?.phone} />],
              ["Email", <Contact key="e" kind="email" value={b.email ?? r?.email} />],
              ["Quốc tịch", b.nationality ?? customer?.nationality ?? r?.nationality ?? "—"],
              ["Sales", <>{users.get(b.salesId)?.name ?? "—"}{b.supportSalesId && <span className="text-muted-foreground"> + {users.get(b.supportSalesId)?.name}</span>}</>],
              ["Điều hành", b.opsOwnerId ? users.get(b.opsOwnerId)?.name : <span className="text-muted-foreground">{b.opsStatus === "NOT_SENT" ? "Chưa gửi" : "Chưa gán"}</span>],
            ]} />
          </Section>
          <Section title="Chuyến đi">
            <Dl rows={[
              ["Khách", <>{b.adults} người lớn{b.children ? ` + ${b.children} trẻ em` : ""}<span className="text-muted-foreground"> · {travellers}/{b.adults + b.children} trong danh sách</span></>],
              ["Bay đến", arr ? `${arr.flightNo} ${arr.depAirport}→${arr.arrAirport} · ${ddmm(arr.arrDate)} ${arr.arrTime ?? ""}` : <span className="text-muted-foreground">Chưa có</span>],
              ["Bay về", dep ? `${dep.flightNo} ${dep.depAirport}→${dep.arrAirport} · ${ddmm(dep.depDate)} ${dep.depTime ?? ""}` : <span className="text-muted-foreground">Chưa có</span>],
              ...(flightOff.length ? [["", <span key="fw" className="text-amber-700">{flightOff.join(" · ")}</span>] as Row] : []),
              ...(b.dietary ? [["Ăn uống", b.dietary] as Row] : []),
              ...(b.otherNotes ? [["Lưu ý", <span key="n" className="text-amber-700">{b.otherNotes}</span>] as Row] : []),
              ...(b.note && b.note.length > 60 ? [["Ghi chú", b.note] as Row] : []),
              ["Ngày chốt", fmtDate(b.closedAt)],
            ]} />
          </Section>
        </div>

        {/* Tài liệu: chip */}
        <Section title="Tài liệu" count={chipCount || undefined} info="Link file trên Drive (chương trình, vé, invoice…), invoice và revision chính của booking">
          <div id="docs" className="flex flex-wrap gap-2">
            {showQuotes && mainQuote && (
              <Link href={bookingQuoteUrl(b, mainQuote.revision)} className={chip}>
                <MapIcon /> Chương trình RV{mainQuote.revision} {tag("chính")}
              </Link>
            )}
            {views.map(({ inv }) => (
              <Link key={inv.id} href={`/bookings/${b.id}/invoices/${inv.id}`} className={chip}><Receipt /> <span className="font-mono text-xs">{inv.invoiceNo}</span></Link>
            ))}
            {docs.map((x) => {
              const Icon = DOC_ICON[x.kind];
              return (
                <a key={x.id} href={x.url} target="_blank" rel="noreferrer" className={chip} title={`${DOCUMENT_KIND_LABEL[x.kind]} · ${fmtDate(x.createdAt)}`}>
                  <Icon /> <span className="truncate">{x.label || DOCUMENT_KIND_LABEL[x.kind]}</span>
                </a>
              );
            })}
            {editBk && (
              <span className="[&_button]:h-8 [&_button]:w-auto [&_button]:rounded-lg [&_button]:border-dashed [&_button]:text-muted-foreground">
                <AddDocumentForm bookingId={b.id} />
              </span>
            )}
            {chipCount === 0 && !editBk && <p className="text-sm text-muted-foreground">Chưa có tài liệu.</p>}
          </div>
        </Section>
      </div>
    </div>
  );
}

type Row = [string, React.ReactNode];

/** Khối tiền của booking đã huỷ: không còn đợt phải thu, chỉ còn giữ lại bao nhiêu và phải hoàn bao nhiêu */
function CancelledMoney({ b, f, showProfit, by, openCancel, refund }: { b: Booking; f: BookingFinance; showProfit: boolean; by?: string; openCancel: number; refund: React.ReactNode }) {
  const kept = f.revenue - (f.extraIncome ?? 0);
  const usd = (vnd: number) => (b.currency === "USD" && vnd > 0 ? `${money(vnd / bookingRate(b))} USD` : undefined);
  return (
    <div className="rounded-xl border bg-card px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="grid min-w-0 grid-cols-2 gap-x-7 gap-y-3 sm:flex sm:flex-wrap">
          <Num label="Đã thu" value={money(f.paid)} />
          <Num label="Phí huỷ giữ lại" value={money(kept)} hint={usd(kept)} />
          <Num label="Phải hoàn khách" value={money(f.refundDue)} hint={usd(f.refundDue)} cls={f.refundDue > 0 ? "text-rose-700" : undefined} />
          {showProfit && <Num label={openCancel > 0 ? "Lãi sau huỷ (tạm tính)" : "Lãi sau huỷ"} value={money(f.profit)} cls={f.profit < 0 ? "text-rose-700" : undefined} hint={f.cost > 0 ? `chi phí NCC ${money(f.cost)}` : undefined} />}
        </div>
        {refund}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground tabular-nums">
        <span>Huỷ {fmtDate(b.cancelledAt)}{by && ` · ${by}`}{b.cancelReason && ` · ${CANCEL_REASON_LABEL[b.cancelReason]}`}{b.cancelNote && `: ${b.cancelNote}`}</span>
        {f.awaiting > 0 && <span className="text-amber-700">Chờ kế toán xác nhận {money(f.awaiting)}</span>}
        {openCancel > 0 && <Link href={bookingUrl(b, "ops")} className="font-medium text-rose-700 hover:underline">{openCancel} dịch vụ chưa huỷ với NCC →</Link>}
        <span>Giá bán trước khi huỷ {money(f.price)}</span>
        <Link href={bookingUrl(b, "payments")} className="font-medium text-primary hover:underline">Tiền khách →</Link>
      </div>
    </div>
  );
}

function Num({ label, value, hint, cls }: { label: string; value: React.ReactNode; hint?: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tracking-tight whitespace-nowrap tabular-nums 2xl:text-2xl", cls)}>{value}</div>
      {hint && <div className="text-xs whitespace-nowrap text-muted-foreground max-sm:whitespace-normal">{hint}</div>}
    </div>
  );
}

function Dl({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-[6.5rem_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
      ))}
    </dl>
  );
}

/** Phone / email bấm được: gọi, WhatsApp, gửi email */
function Contact({ kind, value }: { kind: "phone" | "email"; value?: string | null }) {
  if (!value) return <>—</>;
  if (kind === "email") return <a href={`mailto:${value}`} className="break-all hover:underline">{value}</a>;
  const digits = value.replace(/[^\d]/g, "");
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={`tel:${value.replace(/[^\d+]/g, "")}`} className="hover:underline">{value}</a>
      {digits.length >= 8 && <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">WhatsApp</a>}
    </span>
  );
}
