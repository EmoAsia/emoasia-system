import { BedDouble, Mail, MessageCircle } from "lucide-react";
import type { CoreDB as DB } from "@/lib/data/repo";
import { addDays, diffDays, vnDay } from "@/lib/domain/dates";
import { BLOCK_KIND_EN, parseDayImages, richBlocks, richInline, sleepsLastNight, stays, type BlockKind } from "@/lib/domain/program";
import { excludedList, includedFromLines, includedList, isWholeList } from "@/lib/domain/included";
import { canConfirmProgram, programStatus } from "@/lib/domain/program-state";
import { serviceNameEn } from "@/lib/domain/service-name";
import { itineraryLink, type Quote } from "@/lib/domain/quote";
import { LAND_INCL_OVERSEAS, cleanTiers, programPriceTable } from "@/lib/domain/quote-tiers";
import { catalogCurrency, fmtMoney, singleRow, singleUnit, type PriceRow } from "@/lib/domain/quote-price";
import { messageVars, whatsappLink } from "@/lib/domain/message";
import { sleepNights } from "@/lib/domain/tick-grid";
import { cn } from "@/lib/utils";
import { ConfirmBox, PrintButton, TierTable, type TierRow } from "./program-client";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dShort = (iso: string) => en(iso, { day: "numeric", month: "short" });
const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const usd = (n: number) => `${Math.round(n).toLocaleString("en-US")} USD`;
const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const perPerson = (v: string) => v.replace(/\s*\/\s*person$/, "");
const MEALS: [string, string][] = [["B", "Breakfast"], ["L", "Lunch"], ["D", "Dinner"]];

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

/** Dữ liệu khối giá (cột phải / bản in / thanh đáy mobile) */
interface PriceData {
  tiers: TierRow[];
  /** Giá cỡ nhóm đã gồm tour nước ngoài (không tách riêng được) */
  tiersInclOverseas?: boolean;
  extras: { label: string; value: string; sub?: string }[];
  total?: { label: string; value: string; perPerson: boolean; sub?: string };
  single?: string;
  equivalent?: string;
  notes: string[];
  valid?: { text: string; expired: boolean };
}

/**
 * Tách bảng giá gửi khách (programPriceTable) thành: bảng cỡ nhóm, các khoản cộng thêm, tổng của đoàn.
 * programPriceTable khi có cỡ nhóm: N dòng "Land tour – group of …" trước, rồi vé máy bay, rồi dòng Total.
 */
function splitPrice(rows: PriceRow[], tierCount: number, pax: number): Pick<PriceData, "tiers" | "extras" | "total"> {
  const tierMode = rows.some((r) => r.highlight);
  const tierRows = tierMode ? rows.slice(0, tierCount) : [];
  const rest = tierMode ? rows.slice(tierCount) : rows;
  const tiers: TierRow[] = tierRows.map((r) => {
    const n = Number(/(\d+)\s*$/.exec(r.label)?.[1] ?? 0);
    return { label: n ? plural(n, "traveller") : r.label, value: perPerson(r.value), me: !!r.highlight };
  });
  const totalRow = rest.find((r) => r.total) ?? (tierMode ? tierRows.find((r) => r.highlight) : rest.length === 1 ? rest[0] : undefined);
  const extras = rest.filter((r) => r !== totalRow).map((r) => ({ label: r.label, value: r.value, sub: r.sub }));
  const total = totalRow && {
    label: `Total · group of ${pax}`,
    value: perPerson(totalRow.value),
    perPerson: /\/\s*person$/.test(totalRow.value),
    sub: totalRow.sub?.replace(/^your group · /, "").replace(/^your group$/, ""),
  };
  return { tiers, extras, total: total || undefined };
}

/**
 * Chương trình gửi khách (link web + PDF in từ cùng trang) — bố cục A của docs/UI-REDESIGN.md (U3/U4):
 * thanh navy mỏng, tiêu đề + dải route, Day by day dạng timeline, cột phải cố định có khối giá nhiều cỡ nhóm.
 * Toàn bộ nội dung tiếng Anh; không có dữ liệu cá nhân ngoài tên khách.
 */
export function ProgramView({ d, q, today, preview, names, url }: {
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
  const sales = salesUser ? { ...salesUser, name: salesUser.name.replace(/\s*\(.*?\)\s*/g, " ").trim() } : undefined;
  const days = d.quoteDays.filter((x) => x.quoteId === q.id).sort((a, c) => a.dayNo - c.dayNo);
  const lines = d.quoteLines.filter((x) => x.quoteId === q.id);
  const blocks = d.quoteBlocks.filter((x) => x.quoteId === q.id);
  const pax = q.adults + q.children;
  const start = q.startDate;
  const end = start ? addDays(start, days.length - 1) : undefined;
  const lateStay = sleepsLastNight(days.length, lines);
  const nights = Math.max(0, days.length - (lateStay ? 0 : 1));
  const stay = stays(days, start, lateStay);
  const expired = state === "EXPIRED";
  const whatsapp = sales?.whatsapp || d.settings.companyWhatsapp;
  const email = sales?.email ?? d.settings.companyEmail;
  const depositPct = q.depositPercent ?? d.settings.depositPercent ?? 30;
  const nameEn = (id: string) => names.get(id);
  const hotelsOn = (dayNo: number) => [...new Set(lines.filter((l) => sleepNights(l, days.length).includes(dayNo)).map((l) => {
    const n = serviceNameEn(l, l.productId ? nameEn(l.productId) : undefined);
    return n.option ? `${n.name} – ${n.option}` : n.name;
  }))];
  const byKind = (k: BlockKind) => blocks.filter((x) => x.kind === k).sort((a, c) => a.sort - c.sort);
  const manual = q.pricingMode === "MANUAL";
  const hasFlight = manual ? (q.priceLines ?? []).some((l) => l.category === "FLIGHT" && l.price > 0) : lines.some((l) => l.category === "FLIGHT");
  const customerName = b?.customerName ?? r?.customerName ?? "";
  // Lời mở đầu có thể dùng biến như mẫu tin; biến không có dữ liệu thì bỏ, không để khách thấy {{…}}
  const introVars = messageVars({ customer: customerName, sales: sales?.name, bookingNo: b?.bookingNo, startDate: start, endDate: end, pax, days: days.length, validUntil, revision: q.revision });
  const intro = q.introEn?.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => introVars[k.toLowerCase()] ?? "");
  const link = itineraryLink(q);
  // Bao gồm suy từ dịch vụ; Không bao gồm bỏ mục đã có trong giá (tips, e-visa, bảo hiểm)
  const included = includedList(byKind("INCLUDED"), includedFromLines(q.pricingMode === "MANUAL" ? [] : lines, days, nameEn));
  const excluded = excludedList(byKind("EXCLUDED"), included.flatMap((x) => (x.autoKey ? [x.autoKey] : [])));
  const incRows = [["INCLUDED", included.flatMap((x) => blockRows(x))], ["EXCLUDED", excluded.flatMap((x) => blockRows(x))]] as const;
  const beforeGo = [...byKind("BEFORE_YOU_GO"), ...byKind("POLICY")];

  // ---- Giá ----
  const priceRows = programPriceTable(q, lines);
  const single = singleRow(q);
  const catalogVnd = catalogCurrency(q) === "VND";
  const showPrice = q.showPrice !== false && priceRows.length > 0;
  const tierCount = cleanTiers(q.paxTiers ?? [], Math.max(1, pax)).filter((t) => t.price > 0).length + 1;
  const daysLeft = validUntil ? diffDays(validUntil, today) : undefined;
  const price: PriceData = {
    ...splitPrice(priceRows, tierCount, Math.max(1, pax)),
    tiersInclOverseas: priceRows.some((r) => r.label.startsWith(LAND_INCL_OVERSEAS)),
    // Có khách ở phòng đơn: đã là 1 dòng cộng vào tổng; không có thì ghi mức phụ thu để tham khảo
    single: single || !singleUnit(q) ? undefined : `+ ${fmtMoney(singleUnit(q), q.currency ?? "USD")}`,
    // Báo khách bằng USD: kèm số VND tương đương; báo VND thì không cần
    equivalent: !manual && !catalogVnd && q.pricePerPax ? (single ? `≈ ${vnd(q.totalPrice)}` : `≈ ${vnd(q.pricePerPax)} / person`) : undefined,
    notes: [
      hasFlight
        ? `Deposit ${depositPct}% of land tour + 100% of airfare to confirm · balance on arrival`
        : `Deposit ${depositPct}% to confirm · balance on arrival`,
      hasFlight ? (manual ? "Airfares are subject to change until the deposit is made." : "Flights as listed are included.") : "International flights are not included.",
    ],
    // Đã đồng ý / đã đặt thì hạn giữ giá không còn ý nghĩa với khách
    valid: validUntil && (state === "OPEN" || expired)
      ? expired
        ? { text: `Price expired on ${dFull(validUntil)}`, expired: true }
        : { text: `Price held until ${dShort(validUntil)}${daysLeft === 0 ? " · last day" : daysLeft !== undefined ? ` · ${plural(-daysLeft, "day")} left` : ""}`, expired: false }
      : undefined,
  };

  // ---- Xác nhận ----
  const canConfirm = canConfirmProgram(state);
  const agreed = state === "CONFIRMED" || state === "BOOKED";
  const ctaLabel = canConfirm ? "Confirm this trip" : expired ? "Ask for an updated price" : undefined;
  const initials = (sales?.name ?? "EmoAsia").split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const mailHref = email ? `mailto:${email}?subject=${encodeURIComponent([q.title ?? "My trip", b?.bookingNo ?? `RV${q.revision}`].join(" - "))}` : undefined;
  // Tin WhatsApp ghi sẵn đang nói về chương trình nào
  const waHref = whatsapp ? whatsappLink(whatsapp, `Hi${sales ? ` ${sales.name.split(/\s+/).at(-1)}` : ""}, I have a question about my trip "${q.title || "Vietnam itinerary"}" (${[b?.bookingNo, `RV${q.revision}`, start && dFull(start)].filter(Boolean).join(", ")}): `, "VN") : undefined;
  const company = d.settings;

  const navLink = "rounded-md px-2.5 py-1.5 text-inverse-muted hover:bg-inverse-accent hover:text-gold";
  const btnOutline = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted";

  return (
    <div lang="en" className="program min-h-svh break-words bg-background text-foreground print:bg-white">
      <div className="no-print sticky top-0 z-30">
        {preview && (
          <div className="bg-amber-100 px-4 py-1.5 text-center text-sm text-amber-900">
            Bản xem trước nội bộ — khách mở bằng link riêng; lượt xem của bạn không được tính.
          </div>
        )}
        <div className="bg-inverse text-inverse-foreground">
          <div className="mx-auto flex h-13 max-w-[1180px] items-center gap-5 px-4 text-sm sm:h-14 sm:px-7">
            <a href="#top" className="flex items-center gap-2 font-semibold">
              <span className="grid size-6 place-items-center rounded-md bg-gold text-xs text-inverse">E</span>
              EmoAsia Travel
            </a>
            <nav className="hidden gap-1 md:flex" aria-label="Sections">
              {(days.length > 0 || link) && <a href="#itinerary" className={navLink}>Itinerary</a>}
              {(included.length > 0 || excluded.length > 0) && <a href="#included" className={navLink}>Included</a>}
              {beforeGo.length > 0 && <a href="#before" className={navLink}>Before you go</a>}
            </nav>
            <span className="flex-1" />
            <PrintButton label="PDF" className="hidden h-8 items-center gap-1.5 rounded-lg border border-inverse-border px-3 text-sm font-medium hover:bg-inverse-accent sm:inline-flex" />
            {ctaLabel && (
              <a href="#confirm" className="inline-flex h-8 items-center rounded-lg bg-gold px-3 text-sm font-medium text-inverse hover:opacity-90">{ctaLabel}</a>
            )}
            {agreed && <span className="inline-flex h-8 items-center rounded-lg bg-inverse-accent px-3 text-sm font-medium text-gold">✓ {state === "BOOKED" ? "Booked" : "Confirmed"}</span>}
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

      <div id="top" className="mx-auto grid max-w-[1180px] items-start gap-8 px-4 pt-5 pb-28 sm:px-7 sm:pt-7 lg:grid-cols-[minmax(0,1fr)_320px] lg:pb-14 print:block print:p-0">
        <main className="min-w-0">
          {/* Đầu trang công ty — chỉ ở bản in (thanh navy không in) */}
          <div className="mb-5 hidden items-start justify-between gap-6 border-b-2 border-gold pb-3 text-xs print:flex">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-lg bg-inverse text-base font-semibold text-gold">E</span>
              <div>
                <div className="text-base font-semibold">EmoAsia Travel</div>
                <div className="text-muted-foreground">{[company.companyWebsite, company.companyEmail, company.companyPhone].filter(Boolean).join(" · ")}</div>
              </div>
            </div>
            {url && <div className="max-w-[45%] text-right text-muted-foreground">Online version<br /><a href={url} className="break-all">{url}</a></div>}
          </div>
          {/* Tiêu đề */}
          <header className="avoid-break">
            <p className="text-xs text-muted-foreground">
              {[customerName && `Prepared for ${customerName}`, `Proposal RV${q.revision}`, b?.bookingNo].filter(Boolean).join(" · ")}
            </p>
            <h1 className="mt-1 mb-1.5 text-[22px] leading-tight font-semibold sm:text-[26px]">{q.title || "Your Vietnam journey"}</h1>
            <div className="mt-2.5 flex flex-wrap gap-2 text-[13px]">
              {start && end && <span className="rounded-lg border bg-card px-2.5 py-1 font-semibold">{dateRange(start, end)}</span>}
              {days.length > 0 && <span className="rounded-lg border bg-card px-2.5 py-1">{plural(days.length, "day")} · {plural(nights, "night")}</span>}
              {pax > 0 && (
                <span className="rounded-lg border bg-card px-2.5 py-1">
                  {q.children ? `${plural(q.adults, "adult")} + ${q.children} ${q.children === 1 ? "child" : "children"}` : plural(pax, "traveller")}
                </span>
              )}
            </div>
            {intro && <p className="mt-4 max-w-[680px] whitespace-pre-line text-foreground/80">{intro}</p>}
          </header>

          {/* Dải route: nơi nghỉ đêm theo thứ tự */}
          {stay.length > MAX_ROW_STAYS && (
            <ol className="avoid-break mt-5 grid gap-x-6 rounded-xl border bg-card px-3.5 py-2 sm:grid-cols-2 sm:px-5 sm:py-3 md:grid-cols-3 print:grid-cols-3">
              {stay.map((s, i) => (
                <li key={`${s.place}-${s.fromDay}`} className="flex items-baseline gap-2.5 py-1.5">
                  <span className="grid size-5 shrink-0 place-items-center self-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground tabular-nums">{i + 1}</span>
                  <span className="min-w-0"><b className="text-[13.5px] font-semibold">{s.place}</b> <span className="text-xs whitespace-nowrap text-muted-foreground">{plural(s.nights, "night")}{s.checkIn && <> · {dShort(s.checkIn)}</>}</span></span>
                </li>
              ))}
            </ol>
          )}
          {stay.length > 0 && stay.length <= MAX_ROW_STAYS && (
            <div className="avoid-break mt-5 flex flex-col rounded-xl border bg-card px-3.5 py-2 md:flex-row md:items-start md:px-5 md:py-4 print:flex-row print:items-start print:px-5 print:py-4">
              {stay.map((s, i) => (
                <div key={`${s.place}-${s.fromDay}`} className="contents">
                  {i > 0 && <div aria-hidden className="mt-[5px] hidden h-0.5 min-w-6 flex-1 bg-[repeating-linear-gradient(90deg,var(--gold)_0_5px,transparent_5px_10px)] md:block print:block" />}
                  <div className={cn("grid grid-cols-[16px_1fr_auto] items-center gap-2.5 py-1.5 md:flex md:min-w-[86px] md:flex-col md:gap-0 md:py-0 md:text-center print:flex print:min-w-[86px] print:flex-col print:gap-0 print:py-0 print:text-center", i > 0 && "border-t md:border-0 print:border-0")}>
                    <span className={cn("size-2.5 rounded-full md:mb-1.5 print:mb-1.5", i === 0 || i === stay.length - 1 ? "border-2 border-primary bg-card" : "bg-primary")} />
                    <b className="text-[13.5px] font-semibold">{s.place}</b>
                    <span className="text-xs text-muted-foreground">
                      {plural(s.nights, "night")}{s.checkIn && <> · {dShort(s.checkIn)}</>}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Giá — chỉ ở bản in (màn hình dùng cột phải) */}
          {showPrice && (
            <div className="avoid-break mt-6 hidden rounded-xl border p-4 print:block">
              <PriceBlock price={price} printAll />
            </div>
          )}

          {/* Day by day */}
          {(days.length > 0 || link) && <section id="itinerary" className="scroll-mt-20">
            <h2 className="mt-8 mb-3 flex items-baseline gap-2 text-[17px] font-semibold">
              Day by day {days.length > 0 && !link && <span className="text-[13px] font-normal text-muted-foreground">{plural(days.length, "day")}</span>}
            </h2>
            {link && (
              <a href={link} target="_blank" rel="noreferrer" className="no-print inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                View the full itinerary →
              </a>
            )}
            {link && <p className="hidden text-sm print:block">Full itinerary: {link}</p>}
            {!link && (
              <ol>
                {days.map((day, idx) => {
                  const date = start ? addDays(start, day.dayNo - 1) : undefined;
                  const blocks = richBlocks(day.descriptionEn);
                  const tips = blocks.filter((b) => b.kind === "tip").map((b) => (b as { text: string }).text);
                  const text = blocks.filter((b) => b.kind !== "tip");
                  const imgs = parseDayImages(day.imageUrl);
                  const meals = new Set((day.meals ?? "").split("/").filter(Boolean));
                  const mealText = MEALS.filter(([k]) => meals.has(k)).map(([, l]) => l).join(" · ");
                  const hotels = hotelsOn(day.dayNo);
                  const overnight = hotels.length ? hotels.join(" · ") : idx < days.length - 1 ? day.overnight : undefined;
                  const hasText = !!day.title || text.length > 0;
                  return (
                    <li key={day.dayNo} className="avoid-break relative grid grid-cols-[36px_1fr] gap-2.5 pb-3.5 sm:grid-cols-[44px_1fr] sm:gap-3.5">
                      {idx < days.length - 1 && <span aria-hidden className="absolute top-9 bottom-0 left-[17px] w-px bg-border sm:top-11 sm:left-[21px]" />}
                      <div className="grid size-9 place-items-center rounded-[10px] bg-primary text-center leading-[1.05] font-semibold text-primary-foreground sm:size-11 sm:text-base">
                        <span><small className="block text-[9.5px] font-medium uppercase opacity-75">Day</small>{day.dayNo}</span>
                      </div>
                      <div className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-3.5 sm:flex-row sm:px-[18px]">
                        {imgs.length > 0 && (
                          <div className="grid shrink-0 gap-1.5 sm:order-last sm:w-[150px]">
                            {imgs.map((im, i) => (
                              <figure key={i} className="relative">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={im.url} alt={im.caption ?? ""} className={cn("w-full rounded-lg object-cover", i === 0 ? "h-32 sm:h-[104px]" : "h-20 sm:h-[72px]")} />
                                {im.caption && <figcaption className="absolute inset-x-0 bottom-0 rounded-b-lg bg-black/45 px-2 py-0.5 text-[11px] text-white">{im.caption}</figcaption>}
                              </figure>
                            ))}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          {date && <div className="text-xs text-muted-foreground">{dLong(date)}</div>}
                          <h3 className="text-base font-semibold">{day.title || `Day ${day.dayNo}`}</h3>
                          {mealText && (
                            <div className="my-2 flex flex-wrap gap-1.5 text-xs font-medium">
                              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-700">{mealText}</span>
                            </div>
                          )}
                          <div className="text-foreground/85"><RichText blocks={text} /></div>
                          {tips.map((t, i) => (
                            <div key={i} className="mt-2.5 rounded-md border-l-[3px] border-gold bg-muted px-3 py-1.5 text-[13px]">
                              <b>Good to know ·</b> <Rich text={t} />
                            </div>
                          ))}
                          {(overnight || (!meals.size && hasText)) && (
                            <div className="mt-2.5 flex flex-col gap-0.5 text-[12.5px] text-muted-foreground sm:flex-row sm:gap-4">
                              {overnight && <span className="inline-flex items-center gap-1.5"><BedDouble className="size-3.5" />{overnight}</span>}
                              {!meals.size && hasText && <span>Meals at own expense</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>}

          {/* Included / Not included */}
          {(included.length > 0 || excluded.length > 0) && (
            <section id="included" className="avoid-break scroll-mt-20">
              <h2 className="mt-8 mb-3 text-[17px] font-semibold">What&apos;s included</h2>
              <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-2">
                {incRows.map(([k, list]) =>
                  list.length ? (
                    <div key={k} className="rounded-xl border bg-card px-[18px] py-3.5">
                      <h3 className="mb-1.5 text-sm font-semibold">{k === "INCLUDED" ? "Included" : BLOCK_KIND_EN[k]}</h3>
                      <ul className="text-[13.5px]">
                        {list.map((x, i) => (
                          <li key={i} className="flex gap-2 py-1">
                            <span className={cn("w-3.5 shrink-0 font-bold", k === "INCLUDED" ? "text-emerald-700" : "text-destructive")}>{k === "INCLUDED" ? "✓" : "✕"}</span>
                            <span className="min-w-0">{x.title && <b className="font-medium">{x.title}</b>}{x.text && <span className={cn(x.title && "text-foreground/75")}>{x.title && " — "}<Rich text={x.text} /></span>}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </div>
            </section>
          )}

          {/* Before you go + Policies */}
          {beforeGo.length > 0 && (
            <section id="before" className="scroll-mt-20">
              <h2 className="mt-8 mb-3 text-[17px] font-semibold">Before you go</h2>
              <div className="divide-y rounded-xl border bg-card">
                {beforeGo.map((x) => (
                  <details key={x.id ?? x.title} className="avoid-break group">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-[18px] py-2.5 text-[13.5px] font-medium [&::-webkit-details-marker]:hidden">
                      {x.title}
                      <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90 print:hidden">›</span>
                    </summary>
                    <div className="px-[18px] pb-3 text-[13.5px] text-foreground/80"><RichText text={x.bodyEn} /></div>
                  </details>
                ))}
              </div>
            </section>
          )}

          {/* Liên hệ — chỉ ở bản in */}
          <div className="avoid-break mt-8 hidden border-t pt-3 text-sm print:block">
            <p>
              {sales && <><b>{sales.name}</b> · Your travel consultant · </>}
              {[whatsapp && `WhatsApp ${whatsapp}`, email].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{[company.companyName ?? "EmoAsia Travel", company.companyAddress, company.companyBranch].filter(Boolean).join(" · ")}</p>
          </div>
        </main>

        {/* Cột phải: giá · xác nhận · người tư vấn (mobile: nằm cuối trang) */}
        <aside id="confirm" className="scroll-mt-24 lg:sticky lg:top-[76px] print:hidden">
          <div className="rounded-xl border bg-card p-[18px]">
            {showPrice && <PriceBlock price={price} />}
            <div className={cn(showPrice && "mt-3.5")}>
              <ConfirmBox
                token={preview ? undefined : q.shareToken}
                state={state}
                confirmedAt={q.customerConfirmedAt}
                confirmedName={q.customerConfirmName}
                bookingNo={b?.bookingNo}
              />
            </div>
            <div className="mt-3.5 flex items-center gap-2.5 border-t pt-3.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gold text-xs font-semibold text-inverse">{initials}</span>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-semibold">{sales?.name ?? "EmoAsia Travel"}</div>
                <div className="text-xs text-muted-foreground">Your travel consultant</div>
              </div>
            </div>
            <div className="mt-2.5 flex gap-1.5">
              {waHref && (
                <a href={waHref} target="_blank" rel="noreferrer" className={cn(btnOutline, "h-8 flex-1 text-[13px]")}>
                  <MessageCircle className="size-3.5" /> WhatsApp
                </a>
              )}
              {mailHref && (
                <a href={mailHref} className={cn(btnOutline, "h-8 flex-1 text-[13px]")}>
                  <Mail className="size-3.5" /> Email
                </a>
              )}
              <PrintButton label="PDF" className={cn(btnOutline, "h-8 text-[13px]")} />
            </div>
          </div>
        </aside>
      </div>

      <footer className="px-4 pb-24 text-center text-xs text-muted-foreground lg:pb-10 print:pb-0">
        EmoAsia Travel · proposal RV{q.revision}{q.title && <> · {q.title}</>}{start && <> · prepared {dFull(q.sentAt ? vnDay(q.sentAt) : today)}</>}
        {start && diffDays(today, start) > 0 && <> · {diffDays(today, start)} days to go</>}
      </footer>

      {/* Mobile: thanh đáy giá + WhatsApp + Confirm */}
      <div className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t bg-card px-3.5 pt-2.5 pb-[max(14px,env(safe-area-inset-bottom))] lg:hidden">
        <div className="min-w-0 flex-1">
          {showPrice && price.total ? (
            <>
              <div className="truncate text-xl leading-tight font-semibold">{price.total.value}</div>
              <small className="block truncate text-[11.5px] text-muted-foreground">{price.total.perPerson ? "/ person · " : ""}group of {Math.max(1, pax)}</small>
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

/** Khối giá: bảng cỡ nhóm (dòng "your group" nổi bật), khoản cộng thêm, tổng đoàn, phụ thu phòng đơn (không cộng tổng), cọc, hạn giữ giá */
function PriceBlock({ price, printAll }: { price: PriceData; printAll?: boolean }) {
  const { tiers, extras, total, single, equivalent, notes, valid } = price;
  return (
    <div>
      <div className="text-xs text-muted-foreground">Your price{tiers.length > 0 && (price.tiersInclOverseas ? " · land tour incl. overseas" : " · land tour")}</div>
      {valid && (
        <div className={cn("mt-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium", valid.expired ? "bg-red-50 text-destructive" : "bg-amber-50 text-amber-700")}>
          {valid.text}
        </div>
      )}
      {tiers.length > 0 && <TierTable rows={tiers} showAll={printAll} />}
      {extras.length > 0 && (
        <div className="mt-2 text-[12.5px]">
          {extras.map((x, i) => (
            <div key={i} className="flex justify-between gap-3 px-0.5 py-[3px] text-muted-foreground">
              <span className="min-w-0">{x.label}{x.sub && ` ${x.sub}`}</span>
              <b className="shrink-0 font-medium whitespace-nowrap text-foreground">{tiers.length ? "+ " : ""}{x.value}</b>
            </div>
          ))}
        </div>
      )}
      {total && (
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-3 border-t pt-2 text-[13px]">
          <span className="whitespace-nowrap">{total.label}</span>
          <span className="ml-auto text-right">
            <b className="text-xl font-semibold whitespace-nowrap">{total.value}</b>{total.perPerson && " / person"}
            {total.sub && <small className="block text-[11.5px] text-muted-foreground">{total.sub}</small>}
            {equivalent && <small className="block text-[11.5px] text-muted-foreground">{equivalent}</small>}
          </span>
        </div>
      )}
      {single && (
        <div className="mt-1.5 flex justify-between gap-3 px-0.5 text-[12.5px] text-muted-foreground">
          <span>Single room supplement</span>
          <b className="font-medium whitespace-nowrap text-foreground">{single} / person</b>
        </div>
      )}
      <div className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        {notes.map((n) => <p key={n}>{n}</p>)}
      </div>
    </div>
  );
}

/** Nhiều chặng nghỉ hơn mức này thì xếp lưới (một hàng ngang sẽ tràn khung) */
const MAX_ROW_STAYS = 5;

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
