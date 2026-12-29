import { Poppins } from "next/font/google";
import { FileText, Mail, MessageCircle } from "lucide-react";
import type { CoreDB as DB } from "@/lib/data/repo";
import { dFull, dLong, dateRange, mealsOf, plural, programData } from "@/lib/data/program-doc";
import { addDays, vnDay } from "@/lib/domain/dates";
import { parseDayImages, richBlocks, richInline } from "@/lib/domain/program";
import { canConfirmProgram } from "@/lib/domain/program-state";
import type { Quote } from "@/lib/domain/quote";
import { whatsappLink } from "@/lib/domain/message";
import { greetingName } from "@/lib/domain/user-name";
import { cn } from "@/lib/utils";
import { ConfirmBox, PrintButton } from "./program-client";

/**
 * Font của file chương trình (như bản Word). Poppins không có chữ tiếng Việt có dấu (ạ, ế, ộ…): chữ thiếu lấy từ Be Vietnam Pro
 * (`.program` ở globals.css), nên tắt font dự phòng tự sinh (Arial) để nó không chen vào trước.
 */
const poppins = Poppins({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], variable: "--font-program", adjustFontFallback: false });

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
  const { state, b, newer, salesUser, sales, days, pax, start, end, nights, expired, agreed, whatsapp, email, rooms, intro, link, included, excluded, incRows, policies, beforeGo, priceRows, showPrice, mainPrice, supplement, equivalent, priceNotes, valid, facts, stayOf } = await programData(d, q, today, names);

  // ---- Xác nhận ----
  const canConfirm = canConfirmProgram(state);
  const ctaLabel = canConfirm ? "Confirm this trip" : expired ? "Ask for an updated price" : undefined;
  const initials = (sales?.name ?? "EmoAsia").split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const mailHref = email ? `mailto:${email}?subject=${encodeURIComponent([q.title ?? "My trip", b?.bookingNo ?? `RV${q.revision}`].join(" - "))}` : undefined;
  // Tin WhatsApp ghi sẵn đang nói về chương trình nào
  const waHref = whatsapp ? whatsappLink(whatsapp, `Hi${salesUser ? ` ${greetingName(salesUser)}` : ""}, I have a question about my trip "${q.title || "Vietnam itinerary"}" (${[b?.bookingNo, `RV${q.revision}`, start && dFull(start)].filter(Boolean).join(", ")}): `, "VN") : undefined;
  const company = d.settings;

  const navLink = "rounded-md px-2.5 py-1.5 text-inverse-muted hover:bg-inverse-accent hover:text-gold";
  const btnOutline = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted";

  return (
    <div lang="en" className={cn(poppins.variable, "program program-doc min-h-svh break-words bg-background text-foreground print:bg-white")}>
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
            {preview && <a href={`/api/quotes/${q.id}/docx`} download className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-inverse-border px-3 text-sm font-medium hover:bg-inverse-accent"><FileText className="size-4" /> Word</a>}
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
            {facts.map(([k, v]) => (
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
                      {days.map((day) => (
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
                          <td className={tdCls}>{stayOf(day)}</td>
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
                {preview && <a href={`/api/quotes/${q.id}/docx`} download className={btnOutline}><FileText className="size-4" /> Word</a>}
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
