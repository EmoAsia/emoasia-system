import { Mail, MessageCircle } from "lucide-react";
import { quoteParts, type CoreDB as DB } from "@/lib/data/repo";
import { addDays, diffDays, vnDay } from "@/lib/domain/dates";
import { accommodations, depositText, destinations, parseDayImages, richBlocks, richInline, sleepsLastNight, type BlockKind } from "@/lib/domain/program";
import { excludedList, includedFromLines, includedList, isWholeList } from "@/lib/domain/included";
import { canConfirmProgram, programStatus } from "@/lib/domain/program-state";
import { fillAges, headCount, partyEn } from "@/lib/domain/guests";
import { guestSplit, hasChildRate, itineraryLink, type Quote } from "@/lib/domain/quote";
import { programPriceTable } from "@/lib/domain/quote-tiers";
import { catalogCurrency, fmtMoney, singleRow, singleUnit } from "@/lib/domain/quote-price";
import { messageVars, whatsappLink } from "@/lib/domain/message";
import { clientName, greetingName } from "@/lib/domain/user-name";
import { cn } from "@/lib/utils";
import { ConfirmBox, PrintButton } from "./program-client";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dShort = (iso: string) => en(iso, { day: "numeric", month: "short" });
const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const MEALS: [string, string][] = [["B", "Breakfast"], ["L", "Lunch"], ["D", "Dinner"]];
const mealsOf = (v?: string) => { const on = new Set((v ?? "").split("/")); return MEALS.filter(([k]) => on.has(k)); };

export function programTitle(q: Quote, code?: string) {
  return ["EmoAsia Travel", q.title || "Your Vietnam itinerary", code, `RV${q.revision}`].filter(Boolean).join(" - ");
}

function dateRange(start: string, end: string) {
  if (start === end) return dFull(start);
  const [s, e] = [new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`)];
  if (s.getUTCFullYear() !== e.getUTCFullYear()) return `${dFull(start)} – ${dFull(end)}`;
  if (s.getUTCMonth() !== e.getUTCMonth()) return `${dShort(start)} – ${dFull(end)}`;
  return `${s.getUTCDate()} – ${dFull(end)}`;
}

/**
 * Chương trình gửi khách (link web + PDF in từ cùng trang) — bố cục như file chương trình sales vẫn gửi (Google Docs):
 * logo giữa trang, bảng thông tin đoàn, Brief itinerary, Detailed itinerary, Tour prices, Selected accommodations,
 * Inclusion & exclusion, chính sách; thêm khối xác nhận chỉ có ở bản web.
 * Toàn bộ nội dung tiếng Anh; không có dữ liệu cá nhân ngoài tên khách.
 */
export async function ProgramView({ d, q, today, preview, names, url }: {
  d: DB;
  q: Quote;
  today: string;
  preview?: boolean;
  /** Tên tiếng Anh ở danh mục theo id dịch vụ (`serviceNamesEn`) */
  names: Map<string, string>;
  /** Địa chỉ link này — in ở đầu bản PDF */
  url?: string;
}) {
  const { state, r, b, validUntil, newer } = programStatus(d, q, today);
  const salesUser = d.users.find((u) => u.id === (b?.salesId ?? r?.salesId));
  // Bỏ ghi chú nội bộ trong ngoặc khỏi tên hiển thị cho khách, vd "(đối tác)"
  const sales = salesUser ? { ...salesUser, name: clientName(salesUser) } : undefined;
  const { quoteDays: days, quoteLines: lines, quoteBlocks: blocks } = await quoteParts([q.id]);
  const pax = q.adults + q.children;
  const start = q.startDate;
  const end = start ? addDays(start, days.length - 1) : undefined;
  const lateStay = sleepsLastNight(days.length, lines);
  const nights = Math.max(0, days.length - (lateStay ? 0 : 1));
  const route = destinations(days, lateStay).join(" – ");
  const expired = state === "EXPIRED";
  const whatsapp = sales?.whatsapp || d.settings.companyWhatsapp;
  const email = sales?.email ?? d.settings.companyEmail;
  const depositPct = q.depositPercent ?? d.settings.depositPercent ?? 30;
  const nameEn = (id: string) => names.get(id);
  const rooms = accommodations(days, lines, nameEn);
  const byKind = (k: BlockKind) => blocks.filter((x) => x.kind === k).sort((a, c) => a.sort - c.sort).map((x) => ({ ...x, bodyEn: fillAges(x.bodyEn, q) }));
  const manual = q.pricingMode === "MANUAL";
  const hasFlight = manual ? (q.priceLines ?? []).some((l) => l.category === "FLIGHT" && l.price > 0) : lines.some((l) => l.category === "FLIGHT");
  const customerName = b?.customerName ?? r?.customerName ?? "";
  // Lời mở đầu có thể dùng biến như mẫu tin; biến không có dữ liệu thì bỏ, không để khách thấy {{…}}
  const introVars = messageVars({ customer: customerName, sales: sales?.name, bookingNo: b?.bookingNo, startDate: start, endDate: end, pax: headCount(q), days: days.length, validUntil, revision: q.revision });
  const intro = q.introEn?.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => introVars[k.toLowerCase()] ?? "");
  const link = itineraryLink(q);
  // Bao gồm suy từ dịch vụ; Không bao gồm bỏ mục đã có trong giá (tips, e-visa, bảo hiểm)
  const included = includedList(byKind("INCLUDED"), includedFromLines(q.pricingMode === "MANUAL" ? [] : lines, days, nameEn));
  const excluded = excludedList(byKind("EXCLUDED"), included.flatMap((x) => (x.autoKey ? [x.autoKey] : [])));
  const incRows = [["INCLUDED", included.flatMap((x) => blockRows(x))], ["EXCLUDED", excluded.flatMap((x) => blockRows(x))]] as const;
  const [policies, beforeGo] = [byKind("POLICY"), byKind("BEFORE_YOU_GO")];

  // ---- Giá ----
  const priceRows = programPriceTable(q, lines);
  const single = singleRow(q);
  const catalogVnd = catalogCurrency(q) === "VND";
  const showPrice = q.showPrice !== false && priceRows.length > 0;
  const daysLeft = validUntil ? diffDays(validUntil, today) : undefined;
  // Dòng đại diện cho thanh đáy điện thoại: tổng, hoặc giá của đoàn
  const mainPrice = priceRows.find((r) => r.total) ?? priceRows.find((r) => r.highlight) ?? (priceRows.length === 1 ? priceRows[0] : undefined);
  // Có khách ở phòng đơn: đã là 1 dòng trong bảng giá; không có thì ghi mức phụ thu để tham khảo
  const supplement = single || !singleUnit(q) ? undefined : `+ ${fmtMoney(singleUnit(q), q.currency ?? "USD")} / person`;
  // Báo khách bằng USD: kèm số VND tương đương; báo VND thì không cần
  const equivalent = !manual && !catalogVnd && q.pricePerPax ? (single || hasChildRate(guestSplit(q)) ? `≈ ${vnd(q.totalPrice)}` : `≈ ${vnd(q.pricePerPax)} / person`) : undefined;
  const priceNotes = [
    depositText(depositPct, hasFlight),
    hasFlight ? (manual ? "Airfares are subject to change until the deposit is made." : "Flights as listed are included.") : "International flights are not included.",
  ];
  // Đã đồng ý / đã đặt thì hạn giữ giá không còn ý nghĩa với khách
  const valid = validUntil && (state === "OPEN" || expired)
    ? expired
      ? `Price expired on ${dFull(validUntil)}`
      : `Price held until ${dShort(validUntil)}${daysLeft === 0 ? " · last day" : daysLeft !== undefined ? ` · ${plural(-daysLeft, "day")} left` : ""}`
    : undefined;

  // ---- Xác nhận ----
  const canConfirm = canConfirmProgram(state);
  const agreed = state === "CONFIRMED" || state === "BOOKED";
  const ctaLabel = canConfirm ? "Confirm this trip" : expired ? "Ask for an updated price" : undefined;
  const initials = (sales?.name ?? "EmoAsia").split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const mailHref = email ? `mailto:${email}?subject=${encodeURIComponent([q.title ?? "My trip", b?.bookingNo ?? `RV${q.revision}`].join(" - "))}` : undefined;
  // Tin WhatsApp ghi sẵn đang nói về chương trình nào
  const waHref = whatsapp ? whatsappLink(whatsapp, `Hi${salesUser ? ` ${greetingName(salesUser)}` : ""}, I have a question about my trip "${q.title || "Vietnam itinerary"}" (${[b?.bookingNo, `RV${q.revision}`, start && dFull(start)].filter(Boolean).join(", ")}): `, "VN") : undefined;
  const company = d.settings;

  const navLink = "rounded-md px-2.5 py-1.5 text-inverse-muted hover:bg-inverse-accent hover:text-gold";
  const btnOutline = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted";

  return (
    <div lang="en" className="program program-doc min-h-svh break-words bg-background text-foreground print:bg-white">
      <div className="no-print sticky top-0 z-30">
        {preview && (
          <div className="bg-amber-100 px-4 py-1.5 text-center text-sm text-amber-900">
            Bản xem trước nội bộ — khách mở bằng link riêng; lượt xem của bạn không được tính.
          </div>
        )}
        {/* Điện thoại: thanh đáy đã có giá + nút, không cần thanh này */}
        <div className="hidden bg-inverse text-inverse-foreground md:block">
          <div className="mx-auto flex h-12 max-w-[900px] items-center gap-4 px-10 text-sm">
            <nav className="-ml-2.5 flex gap-1" aria-label="Sections">
              {(days.length > 0 || link) && <a href="#itinerary" className={navLink}>Itinerary</a>}
              {showPrice && <a href="#prices" className={navLink}>Prices</a>}
              {(included.length > 0 || excluded.length > 0) && <a href="#included" className={navLink}>Included</a>}
              {policies.length > 0 && <a href="#policies" className={navLink}>Policies</a>}
              {beforeGo.length > 0 && <a href="#before" className={navLink}>Before you go</a>}
            </nav>
            <span className="flex-1" />
            <PrintButton label="PDF" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-inverse-border px-3 text-sm font-medium hover:bg-inverse-accent" />
            {ctaLabel && (
              <a href="#confirm" className="hidden h-8 items-center rounded-lg bg-gold px-3 text-sm font-medium text-inverse hover:opacity-90 lg:inline-flex">{ctaLabel}</a>
            )}
            {agreed && <span className="hidden h-8 items-center rounded-lg bg-inverse-accent px-3 text-sm font-medium text-gold lg:inline-flex">✓ {state === "BOOKED" ? "Booked" : "Confirmed"}</span>}
          </div>
        </div>
        {state === "CANCELLED" && <div className="bg-rose-50 px-4 py-2 text-center text-sm font-medium text-rose-800">This booking has been cancelled. Please contact your travel consultant if you have any questions.</div>}
        {state === "RECONFIRM" && start && end && (
          <div className="bg-gold px-4 py-2 text-center text-sm text-inverse">
            Your travel dates are now <b>{dateRange(start, end)}</b>. <a className="font-semibold underline" href="#confirm">Please review and confirm</a>
          </div>
        )}
        {newer && state === "REPLACED" && (
          <div className="bg-gold px-4 py-2 text-center text-sm text-inverse">
            This version (RV{q.revision}) has been updated.{" "}
            {newer.shareToken ? <a className="font-semibold underline" href={`/p/${newer.shareToken}`}>See the latest version (RV{newer.revision}) →</a> : "Please ask your travel consultant for the latest version."}
          </div>
        )}
      </div>

      <div id="top" className="mx-auto max-w-[900px] bg-card px-4 pt-6 pb-10 text-[14px] sm:px-10 md:my-6 md:rounded-sm md:border print:m-0 print:max-w-none print:border-0 print:p-0 print:text-[12px]">
        <main className="min-w-0">
          <header className="border-b-2 pb-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-emoasia.png" alt="EmoAsia Travel" width={520} height={275} className="mx-auto h-20 w-auto sm:h-24" />
          </header>

          <div className="mt-6 text-center">
            <h1 className="text-[22px] leading-tight font-bold text-primary uppercase sm:text-[28px]">{q.title || "Your Vietnam journey"}</h1>
            {days.length > 0 && <p className="mt-1.5 font-semibold">{plural(days.length, "day")} | {plural(nights, "night")}</p>}
          </div>

          {/* Thông tin đoàn */}
          <dl className="avoid-break mt-5 grid border-t border-l sm:grid-cols-2 print:grid-cols-2">
            {([
              ["Guest name", customerName],
              ["Proposal", [`RV${q.revision}`, b?.bookingNo].filter(Boolean).join(" · ")],
              ["Travel date", start && end ? dateRange(start, end) : "To be confirmed"],
              ["Group size", pax > 0 ? partyEn(q) : ""],
              ["Routes", route],
            ] as const).filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className={cn("grid grid-cols-[104px_1fr] gap-2 border-r border-b px-3 py-2 font-semibold", k === "Routes" && "sm:col-span-2 print:col-span-2")}>
                <dt>{k}:</dt>
                <dd className="min-w-0">{v}</dd>
              </div>
            ))}
          </dl>
          {intro && <p className="mt-5 whitespace-pre-line">{intro}</p>}

          {(days.length > 0 || link) && (
            <section id="itinerary" className="scroll-mt-16">
              {days.length > 0 && !link && (
                <>
                  <H2 red>Brief itinerary</H2>
                  <table className="w-full border-collapse text-[12.5px] sm:text-[13.5px] print:text-[11.5px]">
                    <thead className="bg-inverse text-center text-inverse-foreground">
                      <tr>
                        <th scope="col" className={cn(thCls, "w-[80px] sm:w-[110px]")}>DAY</th>
                        <th scope="col" className={thCls}>ITINERARY</th>
                        <th scope="col" className={cn(thCls, "w-[60px] sm:w-[130px]")}>MEALS</th>
                        <th scope="col" className={cn(thCls, "w-[76px] sm:w-[110px]")}>STAY</th>
                      </tr>
                    </thead>
                    <tbody>
                      {days.map((day, idx) => (
                        <tr key={day.dayNo} className="align-top">
                          <td className={tdCls}>
                            <span className="whitespace-nowrap">Day {day.dayNo}</span>
                            {start && <span className="block text-[0.92em] text-muted-foreground">{dLong(addDays(start, day.dayNo - 1))}</span>}
                          </td>
                          <td className={cn(tdCls, "font-semibold")}>{day.title || `Day ${day.dayNo}`}</td>
                          <td className={tdCls}>
                            <span className="sm:hidden print:hidden">{mealsOf(day.meals).map(([k]) => k).join(", ") || "None"}</span>
                            <span className="hidden sm:inline print:inline">{mealsOf(day.meals).map(([, l]) => l).join(", ") || "None"}</span>
                          </td>
                          <td className={tdCls}>{((idx < days.length - 1 || lateStay) && day.overnight) || "None"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              <H2 red>Detailed itinerary</H2>
              {link ? (
                <>
                  <a href={link} target="_blank" rel="noreferrer" className="no-print inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                    View the full itinerary →
                  </a>
                  <p className="hidden print:block">Full itinerary: {link}</p>
                </>
              ) : days.map((day) => {
                const parts = richBlocks(day.descriptionEn);
                const tips = parts.flatMap((x) => (x.kind === "tip" ? [x.text] : []));
                const imgs = parseDayImages(day.imageUrl);
                const meals = mealsOf(day.meals).map(([k]) => k).join(", ");
                return (
                  <article key={day.dayNo} className="mb-7">
                    <h3 className="keep-next flex items-start justify-between gap-4 bg-inverse px-3 py-2.5 font-semibold text-inverse-foreground">
                      <span className="min-w-0">Day {day.dayNo}{day.title && ` | ${day.title}`}</span>
                      {meals && <span className="shrink-0">({meals})</span>}
                    </h3>
                    {imgs.length > 0 && (
                      <div className={cn("avoid-break keep-next mt-4 grid gap-2 sm:gap-4", imgs.length === 2 ? "grid-cols-2" : imgs.length > 2 && "grid-cols-3")}>
                        {imgs.map((im, i) => (
                          <figure key={i} className="min-w-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={im.url} alt={im.caption ?? ""} className={cn("w-full object-cover", imgs.length === 1 ? "h-48 sm:h-72 print:h-56" : "h-24 sm:h-44 print:h-36")} />
                            {im.caption && <figcaption className="mt-1 text-center text-xs text-muted-foreground">{im.caption}</figcaption>}
                          </figure>
                        ))}
                      </div>
                    )}
                    <div className="mt-3"><RichText blocks={parts.filter((x) => x.kind !== "tip")} /></div>
                    {tips.length > 0 && (
                      <div className="avoid-break mt-3">
                        <b className="font-semibold underline">Notes:</b>
                        <ul className="mt-1 list-disc space-y-0.5 pl-8 leading-relaxed">{tips.map((t, i) => <li key={i}><Rich text={t} /></li>)}</ul>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          )}

          {showPrice && (
            <section id="prices" className="avoid-break scroll-mt-16">
              <H2>Tour prices</H2>
              <table className="w-full border-collapse">
                <thead className="bg-inverse text-inverse-foreground">
                  <tr>
                    <th scope="col" className={thCls}>Package</th>
                    <th scope="col" className={cn(thCls, "w-[42%]")}>Tour price</th>
                  </tr>
                </thead>
                <tbody>
                  {priceRows.map((r, i) => {
                    const main = r === mainPrice || r.highlight;
                    return (
                      <tr key={i} className={cn("align-top", main && "font-bold text-[#c00000]")}>
                        <td className={tdCls}>
                          {r.label}
                          {r.highlight && <span className="block text-xs font-medium">Your group{r.who && ` · ${r.who}`}</span>}
                        </td>
                        <td className={cn(tdCls, "text-center")}>
                          {r.value}
                          {r.sub && r.sub !== "your group" && <span className="block text-xs font-normal text-muted-foreground">{r.sub.replace(/^your group · /, "")}</span>}
                          {r === mainPrice && equivalent && <span className="block text-xs font-normal text-muted-foreground">{equivalent}</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {supplement && (
                    <tr>
                      <td className={tdCls}>Single room supplement</td>
                      <td className={cn(tdCls, "text-center")}>{supplement}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="mt-2.5 space-y-0.5 text-[13px]">
                {valid && <p className={cn("font-semibold", expired && "text-destructive")}>{valid}</p>}
                {priceNotes.map((n) => <p key={n}>{n}</p>)}
              </div>
            </section>
          )}

          {rooms.length > 0 && (
            <section className="avoid-break">
              <H2>Selected accommodations</H2>
              <table className="w-full border-collapse text-center text-[13px] sm:text-[14px] print:text-[12px]">
                <thead className="bg-inverse text-inverse-foreground">
                  <tr>
                    <th scope="col" className={cn(thCls, "w-[30%]")}>Location</th>
                    <th scope="col" className={thCls}>Accommodation</th>
                    <th scope="col" className={cn(thCls, "w-[28%]")}>Room type</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms.map((x, i) => (
                    <tr key={i}>
                      <td className={cn(tdCls, "font-semibold uppercase")}>{x.place && `${x.place} – `}<span className="whitespace-nowrap">{plural(x.nights, "night")}</span></td>
                      <td className={tdCls}><b className="font-semibold">{x.name}</b>{x.hotel && !agreed && <i> or similar</i>}</td>
                      <td className={tdCls}>{x.room ?? "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {(included.length > 0 || excluded.length > 0) && (
            <section id="included" className="avoid-break scroll-mt-16">
              <H2>Inclusion &amp; exclusion</H2>
              <div className="grid border-t border-l sm:grid-cols-2 print:grid-cols-2">
                {incRows.map(([k, list]) =>
                  list.length ? (
                    <div key={k} className="border-r border-b bg-[#cfe2f3]">
                      <h3 className="bg-inverse px-3 py-2 font-semibold text-inverse-foreground">{k === "INCLUDED" ? "Inclusive of above prices" : "Exclusive of above prices"}</h3>
                      <ul className="px-3 py-2.5">
                        {list.map((x, i) => (
                          <li key={i} className="flex gap-2 py-0.5">
                            <span aria-hidden>-</span>
                            <span className="min-w-0">{x.title && <b className="font-semibold">{x.title}</b>}{x.text && <>{x.title && ": "}<Rich text={x.text} /></>}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </div>
            </section>
          )}

          {/* Xác nhận + người tư vấn — chỉ ở bản web */}
          <section id="confirm" className="no-print mt-9 grid scroll-mt-20 gap-5 rounded-lg border-2 border-gold p-4 sm:grid-cols-2 sm:p-5">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gold text-xs font-semibold text-inverse">{initials}</span>
                <div className="min-w-0">
                  <div className="truncate font-semibold">{sales?.name ?? "EmoAsia Travel"}</div>
                  <div className="text-xs text-muted-foreground">Your travel consultant</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {waHref && <a href={waHref} target="_blank" rel="noreferrer" className={btnOutline}><MessageCircle className="size-3.5" /> WhatsApp</a>}
                {mailHref && <a href={mailHref} className={btnOutline}><Mail className="size-3.5" /> Email</a>}
                <PrintButton label="PDF" className={btnOutline} />
              </div>
            </div>
            <ConfirmBox
              token={preview ? undefined : q.shareToken}
              state={state}
              startDate={q.startDate}
              confirmedAt={q.customerConfirmedAt}
              confirmedName={q.customerConfirmName}
              bookingNo={b?.bookingNo}
            />
          </section>

          <Blocks id="policies" list={policies} />
          <Blocks id="before" list={beforeGo} />
        </main>

        <footer className="avoid-break mt-10 border-t-2 print:mt-6 pt-3 text-xs leading-relaxed">
          {sales && (
            <p className="mb-2 hidden print:block">
              <b>{sales.name}</b> · Your travel consultant{[whatsapp && `WhatsApp ${whatsapp}`, email].filter(Boolean).map((x) => ` · ${x}`)}
            </p>
          )}
          <div className="grid gap-x-8 sm:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
            <div>
              <p className="font-bold uppercase">{company.companyName ?? "EmoAsia Travel"}</p>
              {company.companyAddress && <p>Head office: {company.companyAddress}</p>}
              {company.companyBranch && <p>Branch office: {company.companyBranch}</p>}
            </div>
            <div>
              {company.companyPhone && <p>Tel: {company.companyPhone}</p>}
              {company.companyEmail && <p>Email: {company.companyEmail}</p>}
              {company.companyWebsite && <p>Web: {company.companyWebsite}</p>}
            </div>
          </div>
          <p className="mt-2 text-muted-foreground">
            Proposal RV{q.revision}{start && <> · prepared {dFull(q.sentAt ? vnDay(q.sentAt) : today)}</>}
            {url && <span className="hidden print:inline"> · Online version: {url}</span>}
          </p>
        </footer>
      </div>
      {/* Chừa chỗ cho thanh đáy */}
      <div aria-hidden className="no-print h-24 lg:hidden" />

      {/* Mobile: thanh đáy giá + WhatsApp + Confirm */}
      <div className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t bg-card px-3.5 pt-2.5 pb-[max(14px,env(safe-area-inset-bottom))] lg:hidden">
        <div className="min-w-0 flex-1">
          {showPrice && mainPrice ? (
            <>
              <div className="truncate text-xl leading-tight font-semibold">{mainPrice.value.replace(/\s*\/\s*person$/, "")}</div>
              <small className="block truncate text-[11.5px] text-muted-foreground">{/\/\s*person$/.test(mainPrice.value) ? "/ person · " : ""}group of {Math.max(1, pax)}</small>
            </>
          ) : (
            <div className="truncate text-sm font-semibold">{q.title || "Your Vietnam journey"}</div>
          )}
        </div>
        {waHref && (
          <a href={waHref} target="_blank" rel="noreferrer" className={cn(btnOutline, "h-10")}>WhatsApp</a>
        )}
        {ctaLabel ? (
          <a href="#confirm" className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">{canConfirm ? "Confirm" : "Update price"}</a>
        ) : agreed ? (
          <span className="inline-flex h-10 items-center rounded-lg bg-emerald-50 px-3 text-sm font-medium text-emerald-700">✓ {state === "BOOKED" ? "Booked" : "Confirmed"}</span>
        ) : null}
      </div>
    </div>
  );
}

const thCls = "border border-inverse px-2 py-2 font-semibold sm:px-3";
const tdCls = "border px-2 py-2 sm:px-3";

/** Tiêu đề phần: chữ hoa navy; hai phần lịch trình màu đỏ như file chương trình */
function H2({ children, red }: { children: React.ReactNode; red?: boolean }) {
  return <h2 className={cn("mt-9 mb-3 text-[17px] font-bold uppercase print:mt-6 print:mb-2 print:text-[15px]", red ? "text-[#c00000]" : "text-primary")}>{children}</h2>;
}

/** Các đoạn chính sách / chuẩn bị: mỗi đoạn 1 tiêu đề, luôn mở */
function Blocks({ id, list }: { id: string; list: { id?: string; title: string; bodyEn: string }[] }) {
  if (!list.length) return null;
  return (
    <section id={id} className="scroll-mt-16">
      {list.map((x) => (
        <div key={x.id ?? x.title}>
          <H2>{x.title}</H2>
          <div className="text-foreground/85"><RichText text={x.bodyEn} /></div>
        </div>
      ))}
    </section>
  );
}

/** 1 đoạn Bao gồm / Không bao gồm → các dòng ✓ / ✕: đoạn nhiều dòng thành nhiều mục, tiêu đề trùng tên khối thì bỏ */
function blockRows(x: { title: string; bodyEn: string }): { title?: string; text?: string }[] {
  const lines = x.bodyEn.split("\n").map((s) => s.replace(/^\s*[-•✓✕*]\s+/, "").trim()).filter(Boolean);
  if (lines.length <= 1) return [{ title: x.title, text: lines[0] }];
  const heading = isWholeList({ kind: "INCLUDED", title: x.title }) || /^(not included|excluded|exclusions?)$/i.test(x.title.trim());
  return [...(heading || !x.title ? [] : [{ title: x.title }]), ...lines.map((text) => ({ text }))];
}

/** Đoạn văn + danh sách gạch đầu dòng */
export function RichText({ text, blocks }: { text?: string; blocks?: ReturnType<typeof richBlocks> }) {
  return <>{(blocks ?? richBlocks(text)).map((b, i) => b.kind === "ul" ? (
    <ul key={i} className="mt-1 list-disc space-y-0.5 pl-5 leading-relaxed">{b.items.map((it, j) => <li key={j}><Rich text={it} /></li>)}</ul>
  ) : (
    <p key={i} className="mt-1 leading-relaxed"><Rich text={b.text} /></p>
  ))}</>;
}

/** **đậm** / *nghiêng* trong nội dung ngày */
function Rich({ text }: { text: string }) {
  return <>{richInline(text).map((x, i) => (x.b ? <b key={i} className="font-semibold">{x.text}</b> : x.i ? <i key={i}>{x.text}</i> : <span key={i}>{x.text}</span>))}</>;
}
