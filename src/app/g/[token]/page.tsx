import { partyShort } from "@/lib/domain/guests";
import { FLIGHT_DIRECTION_LABEL, flightLabel, flightTravellers } from "@/lib/domain/flights";
import { loadBookingForm } from "@/lib/data/booking-form";
import { serviceTime } from "@/lib/domain/board";
import { extraDetail, serviceQtyText } from "@/lib/domain/ops";
import { RESOURCE_KIND_LABEL } from "@/lib/domain/resources";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/program/program-client";
import { ServiceStatusBadge } from "@/components/status-badge";
import { bookingDocData, docLinkUntil, emergencyPhone, findGuideSheet } from "@/lib/booking-docs";
import { db, withQuotes } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { tripBirthdays } from "@/lib/domain/birthday";
import { mealSet } from "@/lib/domain/tick-grid";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import type { OpsService } from "@/lib/domain/types";

export const metadata = { title: "Phiếu guide", robots: { index: false } };
export const dynamic = "force-dynamic";

const tel = (p?: string) => (p ? <a className="text-primary underline" href={`tel:${p.replace(/\s/g, "")}`}>{p}</a> : null);

/** Loại dịch vụ guide có khi trả tại chỗ → ghi rõ ai trả */
const ON_SPOT = ["MEAL", "TICKET", "OTHER"];

/**
 * Phiếu cho guide / tài xế (tiếng Việt, xem trên điện thoại): đoàn, liên hệ, chương trình + dịch vụ từng ngày, mã đặt chỗ — không có giá.
 * Link theo phân công: chỉ những ngày người đó đi. Link chung: cả booking.
 * Số hộ chiếu chỉ có ở phiếu của guide và phiếu cả đoàn, không có ở phiếu của tài xế.
 */
export default async function GuideSheetPage({ params }: { params: Promise<{ token: string }> }) {
  const d = await db();
  const sheet = findGuideSheet(d, (await params).token);
  if (!sheet) notFound();
  const { b, mine } = sheet;
  const expired = docLinkUntil("guide", b) < todayISO();
  if (b.status === "CANCELLED" || expired) {
    const op = d.users.find((u) => u.id === b.opsOwnerId);
    return (
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6 text-sm">
        <p className="font-semibold text-primary">EmoAsia Travel · Phiếu guide</p>
        <h1 className="text-xl font-semibold">{b.customerName} · <span className="font-mono">{b.code}</span></h1>
        {expired
          ? <p className="rounded-xl bg-amber-50 px-4 py-3 font-medium text-amber-900">Link đã hết hạn (đoàn {fmtDate(b.startDate)} → {fmtDate(b.endDate)}). Cần xem lại thì liên hệ điều hành.</p>
          : <p className="rounded-xl bg-rose-50 px-4 py-3 font-medium text-rose-800">Đoàn đã huỷ ({fmtDate(b.startDate)} → {fmtDate(b.endDate)}). Không đón khách, không dùng các mã đặt chỗ cũ.</p>}
        {op && <p>Điều hành: <b>{op.name}</b> {tel(op.whatsapp)}</p>}
      </main>
    );
  }
  const { days: all, travellers, flights: allFlights, owner } = bookingDocData(await withQuotes(d, [b.acceptedQuoteId]), b);
  const showPassport = !mine || mine.r?.kind === "GUIDE";
  const inMine = (day: string) => !mine || (mine.a.dateFrom <= day && day <= mine.a.dateTo);
  const days = all.filter((x) => inMine(x.day)), flights = allFlights.filter((f) => inMine(f.arrDate) || inMine(f.depDate));
  const birthdays = tripBirthdays(travellers, b).filter((x) => inMine(x.date));
  const formNote = (await loadBookingForm(b.id)).versions.at(-1)?.note;
  const phone = emergencyPhone(d, b);
  const guideName = new Map(d.resources.map((r) => [r.id, r.name]));
  const payer = (s: OpsService) => (s.selfBooked || !ON_SPOT.includes(s.category) ? undefined : !s.resourceId ? "Công ty trả" : !mine || s.resourceId === mine.a.resourceId ? (mine ? "Bạn trả" : `${guideName.get(s.resourceId) ?? "Guide"} trả`) : `${guideName.get(s.resourceId) ?? "Guide khác"} trả`);
  const supplierPhone = (id?: string) => (id ? d.suppliers.find((x) => x.id === id)?.phone : undefined);
  return (
    <main className="mx-auto [overflow-wrap:anywhere] max-w-2xl space-y-4 px-4 py-6 text-sm print:max-w-none print:space-y-3 print:p-0 print:text-xs">
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold text-primary">EmoAsia Travel · Phiếu guide</p>
          <PrintButton label="In / PDF" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-3 font-medium hover:bg-muted print:hidden" />
        </div>
        <h1 className="text-xl font-semibold">{b.customerName} · <span className="font-mono">{b.code}</span></h1>
        {mine && <p className="font-medium">{mine.r && `${RESOURCE_KIND_LABEL[mine.r.kind]} ${mine.r.name} · `}{fmtDate(mine.a.dateFrom)} → {fmtDate(mine.a.dateTo)}{mine.a.note && <span className="font-normal text-muted-foreground"> · {mine.a.note}</span>}</p>}
        <p className="text-muted-foreground">{mine && "Cả tour "}{fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {partyShort(b)}{b.nationality && <> · {b.nationality}</>}</p>
        {(owner || phone) && <p>Điều hành: {owner && <b>{owner.name}</b>} {tel(phone)}</p>}
        <p>Khách: {b.phone ? tel(b.phone) : "—"}</p>
      </header>
      {formNote && <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 print:break-inside-avoid print:p-3"><b>Ghi chú đoàn</b><p className="whitespace-pre-line">{formNote}</p></section>}
      {(flights.length > 0 || birthdays.length > 0 || b.flightsInfo || b.dietary || b.otherNotes || b.visaInfo) && <section className="space-y-1 rounded-xl border bg-card p-4 print:break-inside-avoid print:p-3">
        {flights.map((f) => <p key={f.id}>✈ <b>{FLIGHT_DIRECTION_LABEL[f.direction]}:</b> {flightLabel(f)}{f.travellerIds.length > 0 && ` · ${flightTravellers(f, travellers).length} khách`}</p>)}
        {b.flightsInfo && <p>✈ <b>Ghi chú chuyến bay:</b> {b.flightsInfo}</p>}
        {birthdays.map((x) => <p key={x.travellerId}>🎂 <b>Sinh nhật {fmtDate(x.date).slice(0, 5)} (Ngày {x.day}):</b> {x.name} · {x.age} tuổi</p>)}
        {b.dietary && <p>🍽 <b>Ăn uống:</b> {b.dietary}</p>}
        {b.otherNotes && <p>📌 <b>Lưu ý:</b> {b.otherNotes}</p>}
        {b.visaInfo && <p>🛂 <b>Visa:</b> {b.visaInfo}</p>}
      </section>}
      {travellers.length > 0 && (
        <section className="rounded-xl border bg-card p-4 print:p-3">
          <h2 className="mb-1 font-medium">Danh sách đoàn ({travellers.length})</h2>
          <ol className="list-decimal space-y-0.5 pl-5">{travellers.map((t) => <li key={t.id}>{t.name}{t.room && <span className="text-muted-foreground"> · {t.room}</span>}{showPassport && t.passportNo && <span className="font-mono text-xs text-muted-foreground"> · {t.passportNo}</span>}{t.note && <span className="italic text-muted-foreground"> · {t.note}</span>}</li>)}</ol>
        </section>
      )}
      {days.map(({ day, dayNo, program, entry, stays }) => (
        <section key={day} className="space-y-2 rounded-xl border bg-card p-4 print:break-inside-avoid print:p-3">
          <h2 className="font-medium">Ngày {dayNo} · {fmtDate(day)}{entry?.arriving && " · ĐÓN KHÁCH"}{entry?.departing && " · TIỄN KHÁCH"}</h2>
          {(program?.title || program?.meals) && <p>{program.title && <b>{program.title}</b>}{program.meals && <span className="text-muted-foreground"> · Ăn: {[...mealSet(program.meals)].map((k) => ({ B: "sáng", L: "trưa", D: "tối" })[k] ?? k).join(", ")}</span>}</p>}
          <ul className="space-y-1.5">
            {entry?.services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-2">
                <span className="rounded bg-muted px-1.5 text-[11px]">{SERVICE_CATEGORY_LABEL[s.category]}</span>
                {s.startTime && <b>{serviceTime(s)}</b>}
                <span>{s.description}{extraDetail(s) && ` – ${s.detail}`} · <b className="font-medium">{serviceQtyText(s)}</b></span>
                {s.supplierName && <span className="text-muted-foreground">· {s.supplierName} {tel(supplierPhone(s.supplierId))}</span>}
                {s.bookingRef && <span className="font-mono text-xs">#{s.bookingRef}</span>}
                {s.contactInfo && <span className="text-xs text-muted-foreground">· {s.contactInfo}</span>}
                {s.driverInfo && <span>· Lái xe: <b>{s.driverInfo}</b></span>}
                {s.selfBooked ? <span className="text-xs text-muted-foreground">Khách tự đặt</span> : s.pendingAction ? <span className="text-xs font-medium text-amber-700">Đang đổi, hỏi điều hành</span> : <ServiceStatusBadge s={s.status} />}
                {payer(s) && <span className={payer(s) === "Công ty trả" ? "text-xs text-muted-foreground" : "text-xs font-medium text-amber-700"}>{payer(s)}</span>}
                {s.note && <span className="w-full whitespace-pre-line">📝 {s.note}</span>}
              </li>
            ))}
            {entry?.services.length === 0 && <li className="text-muted-foreground">Không có dịch vụ đặt trước.</li>}
          </ul>
          <div className="flex flex-wrap gap-x-4 text-xs">
            {entry?.staff.map(({ resource: r }) => <span key={r.id}><b>{r.kind === "GUIDE" ? "Guide" : "Tài xế"}:</b> {r.name} {tel(r.phone)}{r.vehicle && ` · ${r.vehicle}`}</span>)}
            {stays.map((s) => <span key={s.id}>🛏 {s.supplierName && !s.description.includes(s.supplierName) ? `${s.supplierName} (${s.description})` : s.description}{s.bookingRef && ` · #${s.bookingRef}`}</span>)}
          </div>
        </section>
      ))}
    </main>
  );
}
