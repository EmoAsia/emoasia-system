import { BedDouble, CalendarDays, Coffee, Mail, MapPin, MessageCircle, Moon, Users, Utensils, UtensilsCrossed } from "lucide-react";
import type { DB } from "@/lib/data/repo";
import { addDays, diffDays } from "@/lib/domain/dates";
import { BLOCK_KIND_EN, destinations, isExpired, quoteValidUntil, stays, type BlockKind } from "@/lib/domain/program";
import { itineraryLink, toUsd, type Quote } from "@/lib/domain/quote";
import { programPriceTable } from "@/lib/domain/quote-tiers";
import { fmtMoney, manualRate } from "@/lib/domain/quote-price";
import { cn } from "@/lib/utils";
import { quoteTrip, quotesOfOwner } from "@/lib/domain/quote-owner";
import { ConfirmBox, PrintButton } from "./program-client";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const usd = (n: number) => `USD ${Math.round(n).toLocaleString("en-US")}`;
const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;
const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "")}`;

export function programTitle(q: Quote, code?: string) {
  return ["EmoAsia Travel", q.title || "Your Vietnam itinerary", code, `RV${q.revision}`].filter(Boolean).join(" - ");
}

/**
 * Chương trình gửi khách (link web + PDF in từ cùng trang) — bố cục theo docs/DESIGN.md mục 6.1.
 * Toàn bộ nội dung tiếng Anh; không có dữ liệu cá nhân ngoài tên khách.
 */
export function ProgramView({ d, q, today, preview }: { d: DB; q: Quote; today: string; preview?: boolean }) {
  const { r, b } = quoteTrip(d, q);
  const salesUser = d.users.find((u) => u.id === (b?.salesId ?? r?.salesId));
  // Bỏ ghi chú nội bộ trong ngoặc khỏi tên hiển thị cho khách, vd "(đối tác)"
  const sales = salesUser ? { ...salesUser, name: salesUser.name.replace(/\s*\(.*?\)\s*/g, " ").trim() } : undefined;
  const days = d.quoteDays.filter((x) => x.quoteId === q.id).sort((a, c) => a.dayNo - c.dayNo);
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id);
  const blocks = d.quoteBlocks.filter((x) => x.quoteId === q.id);
  const pax = q.adults + q.children;
  const start = q.startDate;
  const end = start ? addDays(start, days.length - 1) : undefined;
  const nights = Math.max(0, days.length - 1);
  const stay = stays(days, start);
  const dests = destinations(days);
  const validUntil = quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14);
  const expired = isExpired(validUntil, today);
  const newer = quotesOfOwner(d.quotes, q).filter((x) => x.revision > q.revision && (x.status === "SENT" || x.status === "ACCEPTED")).at(-1);
  const whatsapp = sales?.whatsapp || d.settings.companyWhatsapp;
  const depositPct = q.depositPercent ?? d.settings.depositPercent ?? 30;
  const hotelOf = (fromDay: number, nightsN: number) =>
    [...new Set(lines.filter((l) => (l.category === "HOTEL" || l.category === "CRUISE") && l.dayNo && l.dayNo >= fromDay && l.dayNo < fromDay + nightsN).map((l) => l.name))];
  const byKind = (k: BlockKind) => blocks.filter((x) => x.kind === k).sort((a, c) => a.sort - c.sort);
  const priceRows = programPriceTable(q, lines);
  const manual = q.pricingMode === "MANUAL";
  const hasFlight = manual ? (q.priceLines ?? []).some((l) => l.category === "FLIGHT" && l.price > 0) : lines.some((l) => l.category === "FLIGHT");
  const customerName = b?.customerName ?? r?.customerName ?? "";
  const firstName = customerName.replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "").split(/\s+/)[0];

  return (
    <div className="program min-h-svh bg-[#f7f5f0] text-[#1d2a2b] print:bg-white">
      {preview && (
        <div className="no-print sticky top-0 z-20 bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
          Bản xem trước nội bộ — khách mở bằng link riêng; lượt xem của bạn không được tính.
        </div>
      )}
      {newer && (
        <div className="no-print bg-[#11656d] px-4 py-3 text-center text-sm text-white">
          This version (RV{q.revision}) has been updated.{" "}
          {newer.shareToken ? <a className="font-semibold underline" href={`/p/${newer.shareToken}`}>See the latest version (RV{newer.revision}) →</a> : "Please ask your travel consultant for the latest version."}
        </div>
      )}

      {/* 1. Cover */}
      <header className="cover relative isolate overflow-hidden text-white">
        {q.coverImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={q.coverImageUrl} alt="" className="absolute inset-0 -z-10 size-full object-cover" />
        ) : (
          <div
            className="absolute inset-0 -z-10"
            style={{ background: "radial-gradient(circle at 20% 20%, #1c8a94, transparent 55%), radial-gradient(circle at 80% 70%, #d9a441, transparent 45%), #0d4f56" }}
          />
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/30 to-black/10" />
        <div className="mx-auto flex min-h-[70svh] max-w-4xl flex-col px-5 py-8 print:min-h-[250mm]">
          <div className="flex items-center justify-between text-sm">
            <span className="font-serif text-xl tracking-wide">EmoAsia <span className="font-sans text-xs uppercase tracking-[0.3em] opacity-80">Travel</span></span>
            <span className="rounded-full bg-white/15 px-3 py-1 font-mono text-xs backdrop-blur">{[b?.bookingNo, `RV${q.revision}`].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="mt-auto space-y-4 pb-4">
            <p className="text-sm uppercase tracking-[0.25em] opacity-90">Prepared for {customerName}</p>
            <h1 className="font-serif text-4xl leading-tight sm:text-6xl">{q.title || "Your Vietnam journey"}</h1>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm opacity-95">
              {start && end && <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4" />{dFull(start)} – {dFull(end)}</span>}
              <span className="inline-flex items-center gap-1.5"><Moon className="size-4" />{days.length} days · {nights} nights</span>
              <span className="inline-flex items-center gap-1.5"><Users className="size-4" />{pax} traveller{pax > 1 ? "s" : ""}</span>
            </div>
            {sales && <p className="text-sm opacity-90">Your travel consultant: <b>{sales.name}</b>{whatsapp && <> · WhatsApp {whatsapp}</>}</p>}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-12 px-5 py-10">
        {/* 2. At a glance */}
        <section className="space-y-5">
          {q.introEn && <p className="whitespace-pre-line text-lg leading-relaxed">{q.introEn.replace(/\{\{first_name\}\}/g, firstName)}</p>}
          {dests.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {dests.map((x, i) => (
                <span key={`${x}-${i}`} className="inline-flex items-center gap-2">
                  <span className="rounded-full border border-[#11656d]/30 bg-white px-3 py-1 text-sm"><MapPin className="mr-1 inline size-3.5 text-[#11656d]" />{x}</span>
                  {i < dests.length - 1 && <span className="text-[#11656d]">→</span>}
                </span>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-3 text-center">
            {[[days.length, "days"], [nights, "nights"], [new Set(dests).size || "—", "destinations"]].map(([n, l]) => (
              <div key={String(l)} className="rounded-2xl bg-white p-4 shadow-sm print:border print:shadow-none">
                <div className="font-serif text-3xl text-[#11656d]">{n}</div>
                <div className="text-xs uppercase tracking-widest text-[#5b6b6c]">{l}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Price — cùng 1 kiểu bảng cho báo giá từ danh mục và giá tay */}
        {q.showPrice !== false && priceRows.length > 0 && (
          <section className="avoid-break space-y-4 rounded-3xl bg-[#11656d] p-6 text-white sm:p-8">
            <h2 className="font-serif text-2xl">Your price</h2>
            <table className="w-full overflow-hidden rounded-2xl bg-white text-[#1d2a2b]">
              <thead className="bg-[#0d4f56] text-left text-sm text-white">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Package</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Price{!priceRows.some((x) => x.highlight) && <span className="font-normal opacity-80"> · {pax} traveller{pax > 1 ? "s" : ""}</span>}</th>
                </tr>
              </thead>
              <tbody>
                {priceRows.map((row, i) => (
                  <tr key={i} className={cn("border-t border-[#e7e2d8] align-top", row.total && "bg-[#f7f5f0]", row.highlight && "bg-[#e8f3f2]")}>
                    <td className={cn("px-4 py-3 whitespace-pre-line", (row.total || row.highlight) && "font-semibold")}>{row.label}</td>
                    <td className="px-4 py-3 text-right">
                      <div className={cn("whitespace-nowrap tabular-nums", row.total ? "font-serif text-xl text-[#11656d] sm:text-2xl" : "font-medium")}>{row.value}</div>
                      {row.sub && <div className="whitespace-nowrap text-xs text-[#5b6b6c]">{row.sub}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="space-y-1 text-sm opacity-95">
              {!manual && <li>Equivalent to {vnd(q.pricePerPax)} per person.</li>}
              {q.singleSupplement ? <li>Single room supplement: {manual && (q.currency ?? "USD") !== "USD" && manualRate(q) > 0 ? fmtMoney(q.singleSupplement / manualRate(q), q.currency ?? "USD") : usd(toUsd(q.singleSupplement, q.usdRate, q.rounding))} per person</li> : null}
              <li>Payment: {depositPct}% deposit to confirm, balance on arrival in Vietnam.</li>
              {hasFlight ? <li>{manual ? "Airfares are subject to change until the deposit is made." : "Flights as listed are included."}</li> : <li>International flights are not included.</li>}
              {validUntil && <li className={cn(expired && "font-semibold text-amber-200")}>{expired ? "This quotation expired on" : "Valid until"} {dFull(validUntil)}{expired && " — please ask us to re-confirm prices."}</li>}
            </ul>
          </section>
        )}

        {/* 4. Day by day */}
        <section className="space-y-5">
          <h2 className="font-serif text-3xl">Day by day</h2>
          {itineraryLink(q) && (
            <a href={itineraryLink(q)} target="_blank" rel="noreferrer" className="no-print inline-flex items-center gap-2 rounded-full bg-[#11656d] px-5 py-2.5 text-sm font-medium text-white">
              View the full itinerary →
            </a>
          )}
          {!itineraryLink(q) && <ol className="space-y-5">
            {days.map((day) => {
              const date = start ? addDays(start, day.dayNo - 1) : undefined;
              const paras = (day.descriptionEn ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
              const tips = paras.filter((p) => /^tip:/i.test(p)).map((p) => p.replace(/^tip:\s*/i, ""));
              const text = paras.filter((p) => !/^tip:/i.test(p));
              const meals = new Set((day.meals ?? "").split("/").filter(Boolean));
              return (
                <li key={day.dayNo} className="avoid-break overflow-hidden rounded-3xl bg-white shadow-sm print:border print:shadow-none">
                  {day.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={day.imageUrl} alt="" className="h-48 w-full object-cover sm:h-64 print:h-40" />
                  )}
                  <div className="space-y-3 p-5 sm:p-6">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[#11656d]">Day {day.dayNo}{date && <> · {dLong(date)}</>}</span>
                    </div>
                    <h3 className="font-serif text-2xl leading-snug">{day.title || `Day ${day.dayNo}`}</h3>
                    {day.route && <p className="inline-block rounded-full bg-[#11656d]/10 px-3 py-1 text-sm text-[#0d4f56]">{day.route}</p>}
                    {text.map((p, i) => <p key={i} className="leading-relaxed text-[#2f3d3e]">{p}</p>)}
                    {tips.length > 0 && (
                      <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">
                        <b>Good to know</b>
                        {tips.map((t, i) => <p key={i} className="mt-1">{t}</p>)}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-sm text-[#5b6b6c]">
                      <span className="inline-flex items-center gap-1.5">
                        <UtensilsCrossed className="size-4" />
                        {meals.size ? [["B", "Breakfast", Coffee], ["L", "Lunch", Utensils], ["D", "Dinner", Utensils]].filter(([k]) => meals.has(k as string)).map(([, l]) => l as string).join(" · ") : "Meals at own expense"}
                      </span>
                      {day.overnight && <span className="inline-flex items-center gap-1.5"><BedDouble className="size-4" />Overnight: {day.overnight}</span>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>}
        </section>

        {/* 5. Where you'll stay */}
        {stay.length > 0 && (
          <section className="avoid-break space-y-4">
            <h2 className="font-serif text-3xl">Where you&apos;ll stay</h2>
            <div className="overflow-hidden rounded-3xl bg-white shadow-sm print:border print:shadow-none">
              {stay.map((s) => {
                const hotels = hotelOf(s.fromDay, s.nights);
                return (
                  <div key={`${s.place}-${s.fromDay}`} className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4 last:border-0">
                    <div>
                      <div className="font-medium">{s.place}</div>
                      {hotels.length > 0 && <div className="text-sm text-[#5b6b6c]">{hotels.join(" · ")}</div>}
                    </div>
                    <div className="text-right text-sm text-[#5b6b6c]">
                      {s.nights} night{s.nights > 1 ? "s" : ""}
                      {s.checkIn && s.checkOut && <div>{dLong(s.checkIn)} – {dLong(s.checkOut)}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 6–7. Included / Not included */}
        {(byKind("INCLUDED").length > 0 || byKind("EXCLUDED").length > 0) && (
          <section className="avoid-break grid gap-4 sm:grid-cols-2">
            {(["INCLUDED", "EXCLUDED"] as BlockKind[]).map((k) =>
              byKind(k).length ? (
                <div key={k} className="rounded-3xl bg-white p-6 shadow-sm print:border print:shadow-none">
                  <h2 className="mb-3 font-serif text-2xl">{BLOCK_KIND_EN[k]}</h2>
                  <ul className="space-y-2.5 text-sm">
                    {byKind(k).map((x) => (
                      <li key={x.id ?? x.title} className="flex gap-2">
                        <span className={cn("mt-0.5 font-bold", k === "INCLUDED" ? "text-[#11656d]" : "text-rose-600")}>{k === "INCLUDED" ? "✓" : "✕"}</span>
                        <span><b>{x.title}.</b> {x.bodyEn}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
          </section>
        )}

        {/* 8–9. Before you go / Policies */}
        {(["BEFORE_YOU_GO", "POLICY"] as BlockKind[]).map((k) =>
          byKind(k).length ? (
            <section key={k} className="space-y-3">
              <h2 className="font-serif text-3xl">{BLOCK_KIND_EN[k]}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {byKind(k).map((x) => (
                  <details key={x.id ?? x.title} className="avoid-break group rounded-2xl bg-white p-4 shadow-sm print:border print:shadow-none" open={k === "BEFORE_YOU_GO"}>
                    <summary className="cursor-pointer font-medium marker:text-[#11656d]">{x.title}</summary>
                    <p className="mt-2 text-sm leading-relaxed text-[#2f3d3e]">{x.bodyEn}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null,
        )}

        {/* 10. Next step */}
        <section className="avoid-break space-y-4 rounded-3xl border-2 border-[#11656d]/20 bg-white p-6 text-center sm:p-8">
          <h2 className="font-serif text-3xl">Ready to go?</h2>
          <p className="text-[#5b6b6c]">Tell us what you think — we are happy to adjust anything to make this trip perfect for you.</p>
          <ConfirmBox
            token={preview ? undefined : q.shareToken}
            confirmedAt={q.customerConfirmedAt}
            confirmedName={q.customerConfirmName}
            disabledReason={
              q.status === "ACCEPTED" && !q.customerConfirmedAt ? "✓ This itinerary is booked — thank you! Your travel consultant will keep you updated."
              : newer ? "A newer version of this itinerary is available — please review and confirm the latest version."
              : expired ? "This quotation has expired — please contact us to re-confirm prices before confirming."
              : q.status !== "SENT" && q.status !== "ACCEPTED" ? "This version is not available for confirmation — please contact your travel consultant."
              : undefined
            }
          />
          <div className="no-print flex flex-wrap justify-center gap-3">
            {whatsapp && (
              <a href={waLink(whatsapp)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full bg-[#25d366] px-5 py-3 font-medium text-white">
                <MessageCircle className="size-4" /> Chat on WhatsApp
              </a>
            )}
            {(sales?.email || d.settings.companyEmail) && (
              <a href={`mailto:${sales?.email ?? d.settings.companyEmail}?subject=${encodeURIComponent(`${q.title ?? "My trip"} - RV${q.revision}`)}`} className="inline-flex items-center gap-2 rounded-full border border-[#11656d] px-5 py-3 font-medium text-[#11656d]">
                <Mail className="size-4" /> Email us
              </a>
            )}
            <PrintButton className="inline-flex items-center gap-2 rounded-full border px-5 py-3 font-medium text-[#1d2a2b]" />
          </div>
          <p className="text-sm text-[#5b6b6c]">
            {sales && <>{sales.name} · </>}
            {[whatsapp && `WhatsApp ${whatsapp}`, sales?.email ?? d.settings.companyEmail, d.settings.companyWebsite].filter(Boolean).join(" · ")}
          </p>
        </section>
      </main>
      <footer className="pb-10 text-center text-xs text-[#5b6b6c]">
        EmoAsia Travel · {q.title} · RV{q.revision}{start && <> · prepared {dFull(q.sentAt?.slice(0, 10) ?? today)}</>}
        {start && diffDays(today, start) > 0 && <> · {diffDays(today, start)} days to go</>}
      </footer>
    </div>
  );
}
