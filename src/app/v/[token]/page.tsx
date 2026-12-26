import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BedDouble, Car, MessageCircle, Phone, UserRound } from "lucide-react";
import { PrintButton } from "@/components/program/program-client";
import { bookingDocData, docLinkUntil, findByToken } from "@/lib/booking-docs";
import { computeView, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { customerMoney, waDigits } from "@/lib/domain/message";

/** "9 Dec" */
const dShort = (d: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export const dynamic = "force-dynamic";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const CAT_EN: Record<string, string> = { HOTEL: "Hotel", TRANSPORT: "Private transport", GUIDE: "Guide", JOIN_TOUR: "Tour", FLIGHT: "Flight / train", TICKET: "Tickets", MEAL: "Meal", VISA: "Visa / fast track", OTHER: "Service" };
const clean = (n?: string) => n?.replace(/\s*\(.*?\)\s*/g, " ").trim();

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const b = findByToken(await db(), "voucher", (await params).token);
  return { title: { absolute: b ? `EmoAsia Travel - Final confirmation - ${b.bookingNo}` : "EmoAsia Travel" }, description: "Your final travel confirmation from EmoAsia Travel", robots: { index: false, follow: false } };
}

/** Xác nhận cuối / voucher gửi khách (tiếng Anh): lịch, khách sạn + mã đặt, guide / tài xế, liên hệ khẩn */
export default async function VoucherPage({ params }: { params: Promise<{ token: string }> }) {
  const d = await db();
  const b = findByToken(d, "voucher", (await params).token);
  if (!b) notFound();
  const expired = docLinkUntil("voucher", b) < todayISO();
  if (b.status === "CANCELLED" || expired) {
    const contact = d.users.find((u) => u.id === b.salesId);
    const wa = contact?.whatsapp || d.settings.companyWhatsapp;
    return (
      <main lang="en" className="mx-auto max-w-3xl px-5 py-8">
        <header className="space-y-2 rounded-3xl bg-[#11656d] p-6 text-white">
          <p className="text-xs uppercase tracking-[0.3em] opacity-80">EmoAsia Travel</p>
          <h1 className="font-serif text-3xl">{b.customerName}</h1>
          <p className="opacity-90">{dFull(b.startDate)} – {dFull(b.endDate)} · Booking No. <span className="font-mono">{b.bookingNo}</span></p>
        </header>
        <p className="mt-6 rounded-2xl bg-white p-5 shadow-sm">{b.status === "CANCELLED" ? <><b>This booking has been cancelled.</b> Hotels, transfers and tours are no longer reserved.</> : <><b>This link has expired.</b> We hope you enjoyed your trip.</>} Please contact your travel consultant{contact?.name ? `, ${clean(contact.name)},` : ""} if you have any questions{wa ? <>: <a className="text-[#11656d] underline" href={`https://wa.me/${waDigits(wa)}`}>WhatsApp {wa}</a></> : ""}.</p>
      </main>
    );
  }
  const { days, hotels, travellers, flights, owner, sales } = bookingDocData(d, b);
  const f = computeView(d, b, todayISO()).finance;
  const wa = owner?.whatsapp || d.settings.companyWhatsapp;
  return (
    <main lang="en" className="mx-auto [overflow-wrap:anywhere] max-w-3xl space-y-8 px-5 py-8">
      <header className="space-y-2 rounded-3xl bg-[#11656d] p-6 text-white">
        <p className="text-xs uppercase tracking-[0.3em] opacity-80">EmoAsia Travel · Final confirmation</p>
        <h1 className="font-serif text-3xl">{b.customerName}</h1>
        <p className="opacity-90">{dFull(b.startDate)} – {dFull(b.endDate)} · {b.adults + b.children} traveller{b.adults + b.children > 1 ? "s" : ""} · Booking No. <span className="font-mono">{b.bookingNo}</span></p>
        {travellers.length > 0 && <p className="text-sm opacity-90">Guests: {travellers.map((t) => t.name).join(", ")}</p>}
        {flights.map((f) => <p key={f.id} className="text-sm opacity-90">✈ {f.flightNo} · {f.depAirport} {f.depTime} ({dShort(f.depDate)}) → {f.arrAirport} {f.arrTime} ({dShort(f.arrDate)})</p>)}
      </header>

      <section className="space-y-3">
        <h2 className="font-serif text-2xl">Your trip day by day</h2>
        {days.map(({ day, entry, stays }, i) => (
          <div key={day} className="break-inside-avoid rounded-2xl bg-white p-5 shadow-sm print:border print:shadow-none">
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-[#11656d]">Day {i + 1} · {dLong(day)}</div>
            <ul className="mt-2 space-y-1 text-sm">
              {entry?.services.filter((s) => s.category !== "HOTEL").map((s) => <li key={s.id}>• <b>{CAT_EN[s.category]}:</b> {s.description}{s.detail ? ` (${s.detail})` : ""}{s.selfBooked && " — booked by yourself"}</li>)}
              {entry?.services.filter((s) => s.category !== "HOTEL").length === 0 && <li className="text-[#5b6b6c]">Free time / as per program</li>}
            </ul>
            {(!!entry?.staff.length || stays.length > 0) && <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t pt-2 text-sm text-[#5b6b6c]">
              {entry?.staff.map(({ resource: r }) => (
                <span key={r.id} className="inline-flex items-center gap-1">{r.kind === "GUIDE" ? <UserRound className="size-4" /> : <Car className="size-4" />}{r.kind === "GUIDE" ? "Guide" : "Driver"}: <b className="text-[#1d2a2b]">{r.name}</b>{r.phone && <a className="text-[#11656d]" href={`tel:${r.phone.replace(/\s/g, "")}`}>{r.phone}</a>}</span>
              ))}
              {stays.map((s) => (
                <span key={s.id}>
                  <BedDouble className="mr-1 inline size-4 align-text-bottom" />Overnight: <b className="text-[#1d2a2b]">{s.supplierName || s.description}</b>
                  {s.bookingRef && <> · ref {s.bookingRef}</>}
                </span>
              ))}
            </div>}
          </div>
        ))}
      </section>

      {hotels.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-serif text-2xl">Your hotels</h2>
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm print:border print:shadow-none">
            {hotels.map(({ s, supplier }) => (
              <div key={s.id} className="flex break-inside-avoid flex-wrap justify-between gap-2 border-b px-5 py-3 text-sm last:border-0">
                <div>
                  <b>{s.supplierName || s.description}</b>{s.selfBooked && <span className="text-[#5b6b6c]"> · booked by yourself</span>}
                  <div className="text-[#5b6b6c]">{[s.supplierName ? s.description : null, s.detail, supplier?.phone].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="text-right text-[#5b6b6c]">{[s.date, s.checkOut].filter((x) => !!x).map((x) => dLong(x!)).join(" – ")}{s.bookingRef && <div>Ref: <b className="text-[#1d2a2b]">{s.bookingRef}</b></div>}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="break-inside-avoid space-y-2 rounded-2xl border-2 border-[#11656d]/20 bg-white p-5 text-sm">
        <h2 className="font-serif text-2xl">Contacts during your trip</h2>
        {owner && <p><Phone className="mr-1 inline size-4" />Operations (24/7): <b>{clean(owner.name)}</b>{owner.whatsapp && <> · WhatsApp {owner.whatsapp}</>}</p>}
        {sales && <p>Your travel consultant: <b>{clean(sales.name)}</b>{sales.whatsapp && <> · WhatsApp {sales.whatsapp}</>} · {sales.email}</p>}
        {f.receivable > 0 && <p className="font-medium">Balance due: {customerMoney(f.receivable, b)} — payable on arrival unless agreed otherwise.</p>}
        <div className="no-print flex flex-wrap gap-2 pt-2 print:hidden">
          {wa && <a href={`https://wa.me/${waDigits(wa, "VN")}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full bg-[#25d366] px-4 py-2 font-medium text-white"><MessageCircle className="size-4" /> WhatsApp us</a>}
          <PrintButton className="inline-flex items-center gap-2 rounded-full border px-4 py-2 font-medium" />
        </div>
      </section>
    </main>
  );
}
