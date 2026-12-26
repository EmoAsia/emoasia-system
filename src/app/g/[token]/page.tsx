import { partyShort } from "@/lib/domain/guests";
import { FLIGHT_DIRECTION_LABEL, flightLabel, flightTravellers } from "@/lib/domain/flights";
import { notFound } from "next/navigation";
import { ServiceStatusBadge } from "@/components/status-badge";
import { bookingDocData, docLinkUntil, findByToken } from "@/lib/booking-docs";
import { db } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";

export const metadata = { title: "Phiếu guide", robots: { index: false } };
export const dynamic = "force-dynamic";

const tel = (p?: string) => (p ? <a className="text-primary underline" href={`tel:${p.replace(/\s/g, "")}`}>{p}</a> : null);

/** Phiếu cho guide / tài xế (tiếng Việt, xem trên điện thoại): đoàn, liên hệ, lịch từng ngày, mã đặt chỗ — không có giá */
export default async function GuideSheetPage({ params }: { params: Promise<{ token: string }> }) {
  const d = await db();
  const b = findByToken(d, "guide", (await params).token);
  if (!b) notFound();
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
  const { days, travellers, flights, owner } = bookingDocData(d, b);
  const supplierPhone = (id?: string) => (id ? d.suppliers.find((x) => x.id === id)?.phone : undefined);
  return (
    <main className="mx-auto [overflow-wrap:anywhere] max-w-2xl space-y-4 px-4 py-6 text-sm">
      <header className="space-y-1">
        <p className="font-semibold text-primary">EmoAsia Travel · Phiếu guide</p>
        <h1 className="text-xl font-semibold">{b.customerName} · <span className="font-mono">{b.code}</span></h1>
        <p className="text-muted-foreground">{fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {partyShort(b)}{b.nationality && <> · {b.nationality}</>}</p>
        {owner && <p>Điều hành: <b>{owner.name}</b> {tel(owner.whatsapp)}</p>}
        <p>Khách: {b.phone ? tel(b.phone) : "—"}</p>
      </header>
      {(flights.length > 0 || b.flightsInfo || b.dietary || b.otherNotes || b.visaInfo) && <section className="space-y-1 rounded-xl border bg-background p-4">
        {flights.map((f) => <p key={f.id}>✈ <b>{FLIGHT_DIRECTION_LABEL[f.direction]}:</b> {flightLabel(f)}{f.travellerIds.length > 0 && ` · ${flightTravellers(f, travellers).length} khách`}</p>)}
        {b.flightsInfo && <p>✈ <b>Ghi chú chuyến bay:</b> {b.flightsInfo}</p>}
        {b.dietary && <p>🍽 <b>Ăn uống:</b> {b.dietary}</p>}
        {b.otherNotes && <p>📌 <b>Lưu ý:</b> {b.otherNotes}</p>}
        {b.visaInfo && <p>🛂 <b>Visa:</b> {b.visaInfo}</p>}
      </section>}
      {travellers.length > 0 && (
        <section className="rounded-xl border bg-background p-4">
          <h2 className="mb-1 font-medium">Danh sách đoàn ({travellers.length})</h2>
          <ol className="list-decimal space-y-0.5 pl-5">{travellers.map((t) => <li key={t.id}>{t.name}{t.room && <span className="text-muted-foreground"> · {t.room}</span>}{t.passportNo && <span className="font-mono text-xs text-muted-foreground"> · {t.passportNo}</span>}{t.note && <span className="italic text-muted-foreground"> · {t.note}</span>}</li>)}</ol>
        </section>
      )}
      {days.map(({ day, entry, stays }, i) => (
        <section key={day} className="space-y-2 rounded-xl border bg-background p-4">
          <h2 className="font-medium">Ngày {i + 1} · {fmtDate(day)}{entry?.arriving && " · ĐÓN KHÁCH"}{entry?.departing && " · TIỄN KHÁCH"}</h2>
          <ul className="space-y-1.5">
            {entry?.services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-2">
                <span className="rounded bg-muted px-1.5 text-[11px]">{SERVICE_CATEGORY_LABEL[s.category]}</span>
                <span>{s.description}{s.detail && ` – ${s.detail}`}</span>
                {s.supplierName && <span className="text-muted-foreground">· {s.supplierName} {tel(supplierPhone(s.supplierId))}</span>}
                {s.bookingRef && <span className="font-mono text-xs">#{s.bookingRef}</span>}
                {s.contactInfo && <span className="text-xs text-muted-foreground">· {s.contactInfo}</span>}
                {s.selfBooked ? <span className="text-xs text-muted-foreground">Khách tự đặt</span> : <ServiceStatusBadge s={s.status} />}
                {s.note && <span className="w-full whitespace-pre-line">📝 {s.note}</span>}
              </li>
            ))}
            {entry?.services.length === 0 && <li className="text-muted-foreground">Không có dịch vụ đặt trước.</li>}
          </ul>
          <div className="flex flex-wrap gap-x-4 text-xs">
            {entry?.staff.map(({ resource: r }) => <span key={r.id}><b>{r.kind === "GUIDE" ? "Guide" : "Tài xế"}:</b> {r.name} {tel(r.phone)}{r.vehicle && ` · ${r.vehicle}`}</span>)}
            {stays.map((s) => <span key={s.id}>🛏 {s.supplierName ? `${s.supplierName} (${s.description})` : s.description}{s.bookingRef && ` · #${s.bookingRef}`}</span>)}
          </div>
        </section>
      ))}
    </main>
  );
}
