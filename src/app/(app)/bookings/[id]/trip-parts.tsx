import Link from "next/link";
import { Pill, type PillTone } from "@/components/lean";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formState, loadBookingForm } from "@/lib/data/booking-form";
import { db } from "@/lib/data/repo";
import { headCount } from "@/lib/domain/guests";
import { fmtDate } from "@/lib/domain/dates";
import { BOOKING_QUOTE_STATUS_LABEL } from "@/lib/domain/quote";
import { SERVICE_CATEGORY_LABEL, SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { quotesOfOwner } from "@/lib/domain/quote-owner";
import { departureChecklist, serviceHealth } from "@/lib/domain/ops";
import { isImportCostLine } from "@/lib/domain/suppliers";
import { programStart } from "@/lib/domain/trip-change";
import { tripDays } from "@/lib/domain/trip-days";
import type { Booking, OpsService, User } from "@/lib/domain/types";
import { quotesEnabled } from "@/lib/features";
import { canViewBookingQuotes } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { programDocOf } from "../../_trip/docs-card";
import { SVC_TONE } from "./ops/service-tone";

/** Tình trạng từng phần của booking — bấm sang đúng mục */
export async function TripParts({ user, b }: { user: User; b: Booking }) {
  const d = await db();
  const { items, versions } = await loadBookingForm(b.id);
  const { last, unsent, pax: sentPax } = formState(items, versions, b);
  const sent = b.opsStatus !== "NOT_SENT";
  // Đã hoàn tất / huỷ: phần còn thiếu không còn là việc phải làm
  const closed = b.opsStatus === "COMPLETED" || b.status === "CANCELLED";
  const main = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  const doc = programDocOf(b, d.documents, d.quotes);
  const drafts = quotesOfOwner(d.quotes, { bookingId: b.id }).length;
  const pax = b.adults + b.children;
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  // Chỉ nhắc hộ chiếu khi tour có vé máy bay / tàu — cùng quy tắc với checklist
  const passports = departureChecklist({ booking: b, travellers, flights: [], services: d.services.filter((s) => s.bookingId === b.id), paid: 0, today: b.startDate }).find((c) => c.key === "passports");
  const svc = serviceHealth(d.services.filter((s) => s.bookingId === b.id), b);
  const parts: { label: string; href: string; value: string; tone: PillTone; state: string }[] = [
    ...(quotesEnabled(d.settings) && canViewBookingQuotes(user, b) ? [{
      label: "Chương trình", href: bookingUrl(b, "quotes"),
      value: main ? `RV${main.revision}` : doc ? "Link ngoài" : "—",
      ...(main?.datesChangedAt && !main.customerConfirmedAt ? { tone: "amber" as const, state: "Đổi ngày, chờ khách xác nhận lại" }
        : main?.customerConfirmedAt ? { tone: "green" as const, state: "Khách đã xác nhận" }
        : main ? (main.shareToken ? { tone: "blue" as const, state: BOOKING_QUOTE_STATUS_LABEL[main.status] } : { tone: "amber" as const, state: "Chưa gửi khách" })
        : doc ? { tone: "green" as const, state: "Đã có" }
        : { tone: "amber" as const, state: drafts ? "Chưa chọn bản chính" : "Chưa có" }),
    }] : []),
    {
      label: "Booking form", href: bookingUrl(b, "services"), value: last ? `v${last.version}` : "—",
      ...(!sent ? { tone: "amber" as const, state: "Chưa gửi điều hành" }
        : !last ? { tone: "gray" as const, state: "Chưa có bản đã gửi" }
        : sentPax !== undefined && unsent === 1 ? { tone: "amber" as const, state: `Số khách ${sentPax} → ${pax}, chưa gửi` }
        : unsent ? { tone: "amber" as const, state: `${unsent} thay đổi chưa gửi` }
        : { tone: "green" as const, state: "Đã gửi điều hành" }),
    },
    {
      label: "Danh sách khách", href: bookingUrl(b, "travellers"), value: `${travellers.length}/${headCount(b)}`,
      ...(travellers.length < headCount(b) ? { tone: "amber" as const, state: `Thiếu ${headCount(b) - travellers.length} khách` }
        : passports && !passports.ok ? { tone: "amber" as const, state: passports.detail ? `${passports.detail[0].toUpperCase()}${passports.detail.slice(1)} hộ chiếu` : "Thiếu hộ chiếu" }
        : { tone: "green" as const, state: passports ? "Đủ khách, đủ hộ chiếu" : "Đủ khách" }),
    },
    {
      label: "Dịch vụ NCC", href: bookingUrl(b, sent ? "ops" : "services"), value: svc.total ? `${svc.booked}/${svc.total}` : "—",
      ...(!svc.total ? { tone: "gray" as const, state: "Chưa có dịch vụ" }
        : svc.outside ? { tone: "amber" as const, state: `${svc.outside} ngoài ngày tour` }
        : svc.booked < svc.total ? { tone: "amber" as const, state: `${svc.total - svc.booked} chưa xác nhận` }
        : svc.pending ? { tone: "amber" as const, state: `${svc.pending} cần đổi / huỷ` }
        : { tone: "green" as const, state: "Đã xác nhận đủ" }),
    },
  ];
  return (
    <nav aria-label="Tình trạng từng phần" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border @3xl:auto-cols-fr @3xl:grid-flow-col @3xl:grid-cols-none">
      {parts.map((x) => (
        <Link key={x.label} href={x.href} className="min-w-0 space-y-0.5 bg-card px-4 py-3 transition-colors last:odd:col-span-2 hover:bg-muted @3xl:last:odd:col-span-1">
          <div className="text-xs text-muted-foreground">{x.label}</div>
          <div className="font-semibold tabular-nums">{x.value}</div>
          <Pill tone={closed && x.tone === "amber" ? "gray" : x.tone} className="max-w-full">{x.state}</Pill>
        </Link>
      ))}
    </nav>
  );
}

const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

/** Lịch chuyến đi: mỗi ngày — chương trình · nghỉ đêm · dịch vụ (đã xác nhận chỉ hiện tên, chưa xong kèm tình trạng) */
export async function TripOverviewDays({ b }: { b: Booking }) {
  const d = await db();
  const program = b.acceptedQuoteId ? d.quoteDays.filter((x) => x.quoteId === b.acceptedQuoteId) : [];
  const programFrom = programStart(d.quotes.find((q) => q.id === b.acceptedQuoteId), b);
  const services = d.services.filter((s) => s.bookingId === b.id && !isImportCostLine(s));
  const { days, other } = tripDays(b, program, services, programFrom);
  if (!program.length && !other.length && !days.some((x) => x.services.length)) return null;
  const hasTitle = days.some((x) => x.title);
  return (
    <section aria-labelledby="trip-days" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-baseline gap-x-2 px-4 pt-3 pb-1">
        <h2 id="trip-days" className="font-semibold">Lịch chuyến đi</h2>
        <span className="text-sm text-muted-foreground">{days.length} ngày</span>
      </div>
      {/* Hẹp: xếp dọc từng ngày; đủ rộng: bảng */}
      <ol className="divide-y @3xl:hidden">
        {days.map((x) => (
          <li key={x.date} className="space-y-1.5 px-4 py-3 text-sm">
            <div className="text-xs text-muted-foreground">Ngày {x.dayNo} · {dayText(x.date)}{x.overnight && <> · nghỉ {x.overnight}</>}</div>
            {x.title && <div className="font-medium">{x.title}</div>}
            <Chips list={x.services} />
          </li>
        ))}
      </ol>
      <div className="hidden @3xl:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-28 pl-4">Ngày</TableHead>
              {hasTitle && <TableHead>Chương trình</TableHead>}
              <TableHead>Nghỉ đêm</TableHead>
              <TableHead className="pr-4">Dịch vụ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((x) => (
              <TableRow key={x.date}>
                <TableCell className="pl-4 whitespace-nowrap tabular-nums">{dayText(x.date)}<div className="text-xs text-muted-foreground">ngày {x.dayNo}</div></TableCell>
                {hasTitle && <TableCell className="min-w-44 whitespace-normal"><div className="font-medium">{x.title ?? "—"}</div>{x.meals && <div className="text-xs text-muted-foreground">{x.meals}</div>}</TableCell>}
                <TableCell className="max-w-48 whitespace-normal">{x.overnight ?? "—"}</TableCell>
                <TableCell className="pr-4 whitespace-normal"><Chips list={x.services} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {other.length > 0 && (
        <div className="space-y-1.5 border-t px-4 py-3 text-sm">
          <div className="text-xs text-muted-foreground">Chưa có ngày / ngoài ngày tour</div>
          <Chips list={other} />
        </div>
      )}
    </section>
  );
}

const dayText = (date: string) => `${WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${fmtDate(date).slice(0, 5)}`;

function Chips({ list }: { list: OpsService[] }) {
  if (!list.length) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {list.map((s) => {
        const done = s.status === "BOOKED" || !!s.selfBooked;
        const state = s.selfBooked ? "Khách tự đặt" : SERVICE_STATUS_LABEL[s.status];
        return (
          <Pill key={s.id} tone={done ? "green" : SVC_TONE[s.status]} title={`${SERVICE_CATEGORY_LABEL[s.category]} · ${s.description} · ${state}`} className="max-w-full">
            <span className="max-w-52 truncate">{s.description}</span>{!done && <span className="opacity-80">· {state}</span>}
          </Pill>
        );
      })}
    </span>
  );
}
