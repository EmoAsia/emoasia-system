import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BedDouble, Car, Clock, MapPin, MessageCircle, Phone, Plane, UserRound } from "lucide-react";
import { PrintButton } from "@/components/program/program-client";
import { RichText } from "@/components/program/program-view";
import { programDocOf } from "@/app/(app)/_trip/docs-card";
import { bookingDocData, customerNames, docLinkUntil, emergencyPhone, findByToken, isSure, roomText } from "@/lib/booking-docs";
import { computeView, db, withQuotes } from "@/lib/data/repo";
import { serviceTime } from "@/lib/domain/board";
import { todayISO } from "@/lib/domain/dates";
import { messageVars, waDigits, whatsappLink } from "@/lib/domain/message";
import { bookingMoneyVars } from "@/lib/data/trip-message";
import { richBlocks } from "@/lib/domain/program";
import type { Booking, OpsService } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
const dShort = (iso: string) => en(iso, { day: "numeric", month: "short" });
const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const CAT_EN: Record<string, string> = { TRANSPORT: "Private transport", GUIDE: "Tour guide", JOIN_TOUR: "Tour", FLIGHT: "Flight / train", TICKET: "Entrance tickets", MEAL: "Meal", VISA: "Visa / fast track" };
const MEALS: [string, string][] = [["B", "Breakfast"], ["L", "Lunch"], ["D", "Dinner"]];
const clean = (n?: string) => n?.replace(/\s*\(.*?\)\s*/g, " ").trim();
const unsure = (s: OpsService) => `${/cruise|du thuyền/i.test(`${s.description} ${s.supplierName ?? ""}`) ? "Cruise cabin" : "Hotel"} to be confirmed`;
const card = "rounded-xl border bg-card p-4 sm:px-5";

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const b = findByToken(await db(), "voucher", (await params).token);
  return { title: { absolute: b ? `EmoAsia Travel - Final confirmation - ${b.bookingNo}` : "EmoAsia Travel" }, description: "Your final travel confirmation from EmoAsia Travel", robots: { index: false, follow: false } };
}

function Shell({ b, children, pdf }: { b: Booking; children: React.ReactNode; pdf?: boolean }) {
  return (
    <div lang="en" className="break-words">
      <div className="no-print bg-inverse text-inverse-foreground">
        <div className="mx-auto flex h-13 max-w-3xl items-center gap-3 px-4 text-sm sm:px-6">
          <span className="grid size-6 place-items-center rounded-md bg-gold text-xs font-semibold text-inverse">E</span>
          <span className="flex-1 font-semibold">EmoAsia Travel</span>
          {pdf && <PrintButton label="PDF" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-inverse-border px-3 font-medium hover:bg-inverse-accent" />}
        </div>
      </div>
      <main className="mx-auto max-w-3xl space-y-7 px-4 py-6 sm:px-6 print:p-0">
        <header>
          <p className="text-xs text-muted-foreground">EmoAsia Travel · Final confirmation · Booking No. <b className="font-semibold text-foreground">{b.bookingNo}</b></p>
          <h1 className="mt-1 text-[22px] leading-tight font-semibold sm:text-[26px]">{b.customerName}</h1>
          <div className="mt-2.5 flex flex-wrap gap-2 text-[13px]">
            <span className="rounded-lg border bg-card px-2.5 py-1 font-semibold">{dShort(b.startDate)} – {dFull(b.endDate)}</span>
            <span className="rounded-lg border bg-card px-2.5 py-1">{b.children ? `${plural(b.adults, "adult")} + ${b.children} ${b.children === 1 ? "child" : "children"}` : plural(b.adults, "traveller")}</span>
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}

/** Xác nhận cuối gửi khách (tiếng Anh): chương trình từng ngày, khách sạn mỗi đêm + mã đặt, chuyến bay, guide, lái xe, số gọi khẩn */
export default async function VoucherPage({ params }: { params: Promise<{ token: string }> }) {
  const d = await db();
  const b = findByToken(d, "voucher", (await params).token);
  if (!b) notFound();
  if (b.status === "CANCELLED" || docLinkUntil("voucher", b) < todayISO()) {
    const contact = d.users.find((u) => u.id === b.salesId);
    const wa = contact?.whatsapp || d.settings.companyWhatsapp;
    return (
      <Shell b={b}>
        <p className={card}>{b.status === "CANCELLED" ? <><b>This booking has been cancelled.</b> Hotels, transfers and tours are no longer reserved.</> : <><b>This link has expired.</b> We hope you enjoyed your trip.</>} Please contact your travel consultant{contact?.name ? `, ${clean(contact.name)},` : ""} if you have any questions{wa ? <>: <a className="text-primary underline" href={`https://wa.me/${waDigits(wa)}`}>WhatsApp {wa}</a></> : ""}.</p>
      </Shell>
    );
  }
  const { days, hotels, travellers, flights, owner, sales, hasProgram } = bookingDocData(await withQuotes(d, [b.acceptedQuoteId]), b);
  const nameOf = await customerNames(d, [...hotels.map((x) => x.s), ...days.flatMap((x) => x.entry?.services ?? [])]);
  const link = hasProgram ? undefined : programDocOf(b, d.documents, d.quotes)?.url;
  const f = computeView(d, b, todayISO()).finance;
  // Khoản khách đã trả, Kế toán chưa xác nhận tiền về: không đòi lại khách
  const owing = f.receivable - f.awaiting > 1000;
  // Cùng số, cùng tiền tệ với invoice khách đang giữ
  const balance = owing ? messageVars({ customer: b.customerName, ...(await bookingMoneyVars(d, b, todayISO())) }).balance : undefined;
  const phone = emergencyPhone(d, b);
  // Giờ đón, lái xe luôn hiện; không có chương trình trong app thì liệt kê thêm dịch vụ của ngày (chỉ tên tiếng Anh, bỏ chi phí nội bộ)
  const shown = (s: OpsService) => s.category !== "HOTEL" && s.category !== "OTHER" && (hasProgram ? s.category === "TRANSPORT" && !!(s.driverInfo || serviceTime(s)) : true);
  const line = (s: OpsService) => {
    const named = s.category === "JOIN_TOUR" || s.category === "FLIGHT" ? nameOf(s).name : undefined;
    return [named ?? CAT_EN[s.category], s.driverInfo && `driver ${s.driverInfo}`, s.selfBooked ? "booked by yourself" : !isSure(s) && "to be confirmed"].filter(Boolean).join(" · ");
  };
  return (
    <Shell b={b} pdf>
      {(travellers.length > 0 || flights.length > 0) && (
        <section className={`avoid-break space-y-1.5 text-sm ${card}`}>
          {travellers.length > 0 && <p><span className="text-muted-foreground">Guests:</span> {travellers.map((t) => t.name).join(", ")}</p>}
          {flights.map((x) => <p key={x.id} className="flex gap-2"><Plane className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span><b>{x.flightNo}</b> · {x.depAirport} {x.depTime} ({dShort(x.depDate)}) → {x.arrAirport} {x.arrTime} ({dShort(x.arrDate)})</span></p>)}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-[17px] font-semibold">Day by day</h2>
        {link && <p className="mb-3 text-sm"><a href={link} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-lg bg-primary px-4 font-medium text-primary-foreground print:h-auto print:bg-transparent print:p-0 print:text-foreground">View full itinerary</a><span className="hidden print:inline">: {link}</span></p>}
        <ol className="space-y-3">
          {days.map(({ day, dayNo, program, entry, stays, flights: fl }) => {
            const meals = MEALS.filter(([k]) => (program?.meals ?? "").split("/").includes(k)).map(([, l]) => l).join(" · ");
            const rows = (entry?.services ?? []).filter(shown);
            return (
              <li key={day} className="avoid-break grid grid-cols-[36px_1fr] gap-2.5 sm:grid-cols-[44px_1fr] sm:gap-3.5">
                <div className="grid size-9 place-items-center rounded-[10px] bg-primary text-center leading-[1.05] font-semibold text-primary-foreground sm:size-11 sm:text-base">
                  <span><small className="block text-[9.5px] font-medium uppercase opacity-75">Day</small>{dayNo}</span>
                </div>
                <div className={`min-w-0 text-sm ${card}`}>
                  <div className="text-xs text-muted-foreground">{dLong(day)}</div>
                  {program?.title && <h3 className="text-base font-semibold">{program.title}</h3>}
                  {meals && <div className="mt-1.5"><span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">{meals}</span></div>}
                  {program?.descriptionEn && <div className="mt-1 text-foreground/85"><RichText blocks={richBlocks(program.descriptionEn).filter((x) => x.kind !== "tip")} /></div>}
                  {rows.length > 0 && <ul className="mt-2 space-y-0.5">{rows.map((s) => <li key={s.id} className="flex gap-1.5">{serviceTime(s) ? <><Clock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /><span><b>{serviceTime(s)}</b> · {line(s)}</span></> : <span>{line(s)}</span>}</li>)}</ul>}
                  {!program && rows.length === 0 && fl.length === 0 && <p className="text-muted-foreground">{link ? "As per itinerary" : "Free time"}</p>}
                  {(!!entry?.staff.length || stays.length > 0 || fl.length > 0 || program?.overnight) && (
                    <div className="mt-3 flex flex-col gap-1 border-t pt-2.5 text-[13px]">
                      {fl.map((x) => <span key={x.id} className="flex gap-1.5"><Plane className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />{x.flightNo} · {x.depAirport} {x.depTime} → {x.arrAirport} {x.arrTime}</span>)}
                      {entry?.staff.map(({ resource: r }) => (
                        <span key={r.id} className="flex flex-wrap gap-x-1.5">{r.kind === "GUIDE" ? <UserRound className="mt-0.5 size-3.5 text-muted-foreground" /> : <Car className="mt-0.5 size-3.5 text-muted-foreground" />}{r.kind === "GUIDE" ? "Guide" : "Driver"}: <b>{clean(r.name)}</b>{r.phone && <a className="text-primary" href={`tel:${r.phone.replace(/\s/g, "")}`}>{r.phone}</a>}</span>
                      ))}
                      {stays.map((s) => {
                        const n = nameOf(s);
                        return <span key={s.id} className="flex gap-1.5"><BedDouble className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />{isSure(s) ? <span><b>{n.name}</b>{n.option && ` · ${n.option}`}{s.bookingRef && ` · ref ${s.bookingRef}`}</span> : <span className="text-muted-foreground">{unsure(s)}</span>}</span>;
                      })}
                      {!stays.length && program?.overnight && dayNo < days.length && <span className="flex gap-1.5"><BedDouble className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />Overnight: {program.overnight}</span>}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {hotels.length > 0 && (
        <section>
          <h2 className="mb-3 text-[17px] font-semibold">Hotels</h2>
          <div className="divide-y rounded-xl border bg-card">
            {hotels.map(({ s, supplier }) => {
              const n = nameOf(s);
              const rooms = roomText(s, n.option);
              return (
                <div key={s.id} className="avoid-break flex flex-wrap justify-between gap-x-6 gap-y-1 px-4 py-3 text-sm sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div>{isSure(s) ? <b>{n.name}</b> : <span className="text-muted-foreground">{unsure(s)}</span>}{s.selfBooked && <span className="text-muted-foreground"> · booked by yourself</span>}</div>
                    {isSure(s) && rooms && <div>{rooms}</div>}
                    {isSure(s) && supplier?.address && <div className="flex gap-1 text-muted-foreground"><MapPin className="mt-0.5 size-3.5 shrink-0" />{supplier.address}</div>}
                    {isSure(s) && supplier?.phone && !s.selfBooked && <div className="flex gap-1 text-muted-foreground"><Phone className="mt-0.5 size-3.5 shrink-0" />{supplier.phone}</div>}
                  </div>
                  <div className="text-right">
                    <div>{s.date && `Check-in ${dLong(s.date)}`}</div>
                    <div>{s.checkOut && `Check-out ${dLong(s.checkOut)}`}</div>
                    {isSure(s) && s.bookingRef && <div className="text-muted-foreground">Ref <b className="text-foreground">{s.bookingRef}</b></div>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className={`avoid-break space-y-2 text-sm ${card}`}>
        <h2 className="text-[17px] font-semibold">During your trip</h2>
        {(owner || phone) && <p>Emergency (24/7): {owner && <b>{clean(owner.name)}</b>}{phone && <>{owner && " · "}<a className="font-medium text-primary" href={`tel:${phone.replace(/\s/g, "")}`}>{phone}</a></>}</p>}
        {sales && <p>Your travel consultant: <b>{clean(sales.name)}</b>{sales.whatsapp && <> · WhatsApp {sales.whatsapp}</>} · {sales.email}</p>}
        {balance && <p className="font-medium">Balance due: {balance}, payable on arrival unless agreed otherwise.</p>}
        {phone && (
          <a href={whatsappLink(phone, `Hi, this is ${b.customerName}, booking ${b.bookingNo}. `, "VN")} target="_blank" rel="noreferrer" className="no-print inline-flex items-center gap-2 rounded-lg bg-[#1f9d55] px-4 py-2 font-medium text-white"><MessageCircle className="size-4" /> WhatsApp us</a>
        )}
      </section>
    </Shell>
  );
}
