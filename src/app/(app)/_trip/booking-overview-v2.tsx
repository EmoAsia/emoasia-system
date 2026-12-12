import Link from "next/link";
import { notFound } from "next/navigation";
import { ServiceStatusBadge } from "@/components/status-badge";
import { Card } from "@/components/ui/card";
import { computeView, db, getBooking } from "@/lib/data/repo";
import { itineraryDays } from "@/lib/domain/booking-attention";
import { serviceAmount } from "@/lib/domain/finance";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { isOpenService } from "@/lib/domain/ops";
import { scheduleStatus } from "@/lib/domain/schedule";
import { money, pct } from "@/lib/format";
import { canSeeBooking, canSeeProfit } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { bookingPhaseQuotes, bookingUrl, type TripSection } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripActivity } from "./activity";
import { docsCard } from "./docs-card";
import { AddDocumentForm } from "../requests/[id]/request-actions";
import { canEditBookingSales } from "@/lib/rbac";

const dayFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "2-digit", month: "2-digit" });
const short = (d?: string) => (d ? fmtDate(d).slice(0, 5) : "—");

/**
 * BẢN THỬ Tổng quan booking (/bookings/<id>/overview-v2).
 * Nguyên tắc: khung cố định — mọi khối luôn ở đúng chỗ, cùng kích thước, dù booking ở giai đoạn nào;
 * chỉ có số và trạng thái, không có câu gợi ý; chỗ thiếu tô màu, bấm khối để mở đúng mục.
 */
export async function BookingOverviewV2({ id }: { id: string }) {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const today = todayISO();
  const f = computeView(d, b, today).finance;
  const r = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  const users = new Map(d.users.map((u) => [u.id, u]));
  const sent = b.opsStatus !== "NOT_SENT";
  const pax = b.adults + b.children;

  const services = d.services.filter((x) => x.bookingId === b.id);
  const live = services.filter((s) => s.status !== "CANCELLED");
  const booked = live.filter((s) => !isOpenService(s)).length;
  const travellers = d.travellers.filter((x) => x.bookingId === b.id);
  const roomed = travellers.filter((t) => t.room?.trim()).length;
  const flights = d.flights.filter((x) => x.bookingId === b.id);
  const arr = flights.filter((x) => x.direction === "ARRIVAL").sort((a, c) => (a.arrDate < c.arrDate ? -1 : 1))[0];
  const dep = flights.filter((x) => x.direction === "DEPARTURE").sort((a, c) => (a.depDate < c.depDate ? 1 : -1))[0];

  const nextDue = scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), f.paid, today).find((x) => x.state !== "PAID");
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const nextSupplier = live
    .filter((s) => s.depositDue && (paidBySvc.get(s.id) ?? 0) < serviceAmount(s))
    .sort((a, c) => (a.depositDue! < c.depositDue! ? -1 : 1))[0];

  const quotes = r ? bookingPhaseQuotes(d.quotes.filter((x) => x.requestId === r.id), b.closedAt) : [];
  const program = [...quotes].reverse().find((x) => x.status !== "DRAFT") ?? quotes.find((x) => x.id === b.acceptedQuoteId);
  const days = itineraryDays({ startDate: b.startDate, endDate: b.endDate, days: program ? d.quoteDays.filter((x) => x.quoteId === program.id) : [], services });

  const resources = new Map(d.resources.map((x) => [x.id, x]));
  const crew = (kind: "GUIDE" | "DRIVER") => {
    const list = d.assignments.filter((a) => a.bookingId === b.id).map((a) => resources.get(a.resourceId)).filter((x) => x?.kind === kind);
    return list.length ? [...new Set(list.map((x) => x!.name))].join(", ") : undefined;
  };
  const docs = d.documents.filter((x) => x.bookingId === b.id);
  const showProfit = canSeeProfit(user, b);
  const url = (s: TripSection) => bookingUrl(b, s);

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0 space-y-4">
        {/* 1. Sẵn sàng: 4 ô cố định */}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
          <Tile href={url(sent ? "ops" : "services")} label="Dịch vụ xác nhận" value={live.length ? `${booked}/${live.length}` : "—"} warn={live.length === 0 || booked < live.length} />
          <Tile href={url("travellers")} label="Danh sách khách" value={`${travellers.length}/${pax}`} warn={travellers.length < pax} />
          <Tile href={url("rooming")} label="Xếp phòng" value={travellers.length ? `${roomed}/${travellers.length}` : "—"} warn={!travellers.length || roomed < travellers.length} />
          <Tile href={url("travellers")} label="Chuyến bay" value={<>{arr ? short(arr.arrDate) : "—"} <span className="text-muted-foreground">→</span> {dep ? short(dep.depDate) : "—"}</>} warn={!arr || !dep} />
        </div>

        {/* 2. Tiền: khách | nhà cung cấp | lãi */}
        <Card className={cn("grid gap-0 divide-y p-0 md:divide-x md:divide-y-0", showProfit ? "md:grid-cols-[1fr_1fr_14rem]" : "md:grid-cols-2")}>
          <MoneyBlock
            href={url("receipts")}
            title="Khách"
            rows={[["Giá bán", money(f.price)], ["Đã thu", money(f.paid)]]}
            due={["Còn phải thu", f.receivable]}
            next={nextDue ? `${money(nextDue.remaining)} · hạn ${short(nextDue.dueDate)}` : undefined}
            late={!!nextDue && nextDue.dueDate < today}
          />
          <MoneyBlock
            href={url("costs")}
            title="Nhà cung cấp"
            rows={[["Chi phí", money(f.cost)], ["Đã trả", money(f.supplierPaid)]]}
            due={["Còn phải trả", f.supplierDue]}
            next={nextSupplier ? `${money(serviceAmount(nextSupplier) - (paidBySvc.get(nextSupplier.id) ?? 0))} · hạn ${short(nextSupplier.depositDue)}` : undefined}
            late={!!nextSupplier && nextSupplier.depositDue! < today}
          />
          {showProfit && (
            <div className="flex flex-col justify-center p-4">
              <p className="text-xs text-muted-foreground">Lợi nhuận</p>
              <p className="text-xl font-semibold tabular-nums">{money(f.profit)}</p>
              <p className={cn("text-sm tabular-nums", f.marginFlag === "LOW" ? "text-amber-700" : "text-muted-foreground")}>{pct(f.marginPct)}</p>
            </div>
          )}
        </Card>

        {/* 3. Lịch trình | Liên hệ */}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="gap-0 p-0">
            <Head href={url("quotes")} title="Lịch trình" extra={program ? `RV${program.revision}` : undefined} />
            <ol className="divide-y text-sm">
              {days.map((x) => (
                <li key={x.dayNo} className={cn("grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 px-4 py-2", x.date === today && "bg-primary/5")}>
                  <span className="whitespace-nowrap tabular-nums">
                    <b className={cn(x.date === today && "text-primary")}>N{x.dayNo}</b>{" "}
                    <span className="text-xs text-muted-foreground">{dayFmt.format(new Date(`${x.date}T00:00:00+07:00`))}</span>
                  </span>
                  <span className="min-w-0">
                    {x.title && <span className="block truncate">{x.title}</span>}
                    <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                      {x.hotels.length
                        ? x.hotels.map((h) => <span key={h.id} className="inline-flex items-center gap-1">🛏 {h.supplierName ?? h.description}{h.status !== "BOOKED" && <ServiceStatusBadge s={h.status} />}</span>)
                        : x.date === b.endDate ? "Kết thúc" : x.overnight ?? "—"}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </Card>

          <div className="space-y-4">
            <Card className="gap-0 p-0">
              <Head title="Liên hệ" />
              <dl className="space-y-2 px-4 pb-4 text-sm">
                <Row k="Khách" v={<>{b.customerName}{b.nationality && <span className="text-muted-foreground"> · {b.nationality}</span>}</>} />
                <Row k="Điện thoại" v={b.phone ?? r?.phone} />
                <Row k="Email" v={b.email ?? r?.email} />
                <Row k="Sales" v={users.get(b.salesId)?.name} />
                <Row k="Điều hành" v={users.get(b.opsOwnerId ?? "")?.name} />
                <Row k="Guide" v={crew("GUIDE")} />
                <Row k="Tài xế" v={crew("DRIVER")} />
              </dl>
            </Card>
            <Card className="gap-0 p-0">
              <Head title="Ghi chú đoàn" />
              <dl className="space-y-2 px-4 pb-4 text-sm">
                <Row k="Ăn uống" v={b.dietary} />
                <Row k="Visa" v={b.visaInfo} />
                <Row k="Lưu ý" v={b.otherNotes} />
              </dl>
            </Card>
          </div>
        </div>

        {docsCard({ docs, title: "Tài liệu", description: "", form: canEditBookingSales(user, b) ? <AddDocumentForm bookingId={b.id} /> : null, id: "docs" })}
      </div>
      <TripActivity user={user} r={r} b={b} />
    </div>
  );
}

function Tile({ href, label, value, warn }: { href: string; label: string; value: React.ReactNode; warn: boolean }) {
  return (
    <Link href={href} className="bg-card p-4 transition-colors hover:bg-muted/50">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", warn && "text-amber-700 dark:text-amber-300")}>{value}</p>
    </Link>
  );
}

function MoneyBlock({ href, title, rows, due, next, late }: { href: string; title: string; rows: [string, string][]; due: [string, number]; next?: string; late: boolean }) {
  return (
    <Link href={href} className="block p-4 transition-colors hover:bg-muted/50">
      <p className="mb-2 text-sm font-semibold">{title}</p>
      <dl className="space-y-1 text-sm tabular-nums">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>
        ))}
        <div className="flex justify-between gap-3 border-t pt-1 font-semibold"><dt>{due[0]}</dt><dd className={cn(due[1] > 0 && "text-amber-700 dark:text-amber-300")}>{money(due[1])}</dd></div>
        <div className="flex justify-between gap-3 text-xs"><dt className="text-muted-foreground">Hạn tới</dt><dd className={cn(late ? "text-rose-600" : "text-muted-foreground")}>{next ?? "—"}</dd></div>
      </dl>
    </Link>
  );
}

function Head({ title, href, extra }: { title: string; href?: string; extra?: string }) {
  const t = <>{title}{extra && <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{extra}</span>}</>;
  return <h2 className="px-4 pt-4 pb-2 text-sm font-semibold">{href ? <Link href={href} className="hover:underline">{t}</Link> : t}</h2>;
}

function Row({ k, v }: { k: string; v?: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className={cn("min-w-0 break-words", !v && "text-muted-foreground")}>{v || "—"}</dd>
    </div>
  );
}
