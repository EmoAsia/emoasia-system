import "server-only";
import { quoteParts, type CoreDB as DB } from "./repo";
import { addDays, diffDays } from "../domain/dates";
import { accommodations, depositText, destinations, sleepsLastNight, type BlockKind } from "../domain/program";
import { excludedList, includedFromLines, includedList, isWholeList } from "../domain/included";
import { programStatus } from "../domain/program-state";
import { fillAges, headCount, partyEn } from "../domain/guests";
import { guestSplit, hasChildRate, itineraryLink, type Quote, type QuoteDay } from "../domain/quote";
import { programPriceTable } from "../domain/quote-tiers";
import { catalogCurrency, fmtMoney, singleRow, singleUnit } from "../domain/quote-price";
import { messageVars } from "../domain/message";
import { mealSet } from "../domain/tick-grid";
import { clientName } from "../domain/user-name";

const en = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${iso}T00:00:00Z`));
export const dLong = (iso: string) => en(iso, { weekday: "short", day: "numeric", month: "short" });
const dShort = (iso: string) => en(iso, { day: "numeric", month: "short" });
export const dFull = (iso: string) => en(iso, { day: "numeric", month: "short", year: "numeric" });
const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const MEALS: [string, string][] = [["B", "Breakfast"], ["L", "Lunch"], ["D", "Dinner"]];
export const mealsOf = (v?: string) => { const on = mealSet(v); return MEALS.filter(([k]) => on.has(k)); };

export function programTitle(q: Quote, code?: string) {
  return ["EmoAsia Travel", q.title || "Your Vietnam itinerary", code, `RV${q.revision}`].filter(Boolean).join(" - ");
}

export function dateRange(start: string, end: string) {
  if (start === end) return dFull(start);
  const [s, e] = [new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`)];
  if (s.getUTCFullYear() !== e.getUTCFullYear()) return `${dFull(start)} – ${dFull(end)}`;
  if (s.getUTCMonth() !== e.getUTCMonth()) return `${dShort(start)} – ${dFull(end)}`;
  return `${s.getUTCDate()} – ${dFull(end)}`;
}

/** Nội dung chương trình gửi khách — dùng chung cho trang web / PDF (`ProgramView`) và file Word (`program-docx.ts`) để hai bản luôn giống nhau */
export async function programData(d: DB, q: Quote, today: string, names: Map<string, string>) {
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
  const agreed = state === "CONFIRMED" || state === "BOOKED";
  // Đã đồng ý / đã đặt thì hạn giữ giá không còn ý nghĩa với khách
  const valid = validUntil && (state === "OPEN" || expired)
    ? expired
      ? `Price expired on ${dFull(validUntil)}`
      : `Price held until ${dShort(validUntil)}${daysLeft === 0 ? " · last day" : daysLeft !== undefined ? ` · ${plural(-daysLeft, "day")} left` : ""}`
    : undefined;
  // Thông tin đoàn ở đầu chương trình
  const facts = ([
    ["Guest name", customerName],
    ["Proposal", [`RV${q.revision}`, b?.bookingNo].filter(Boolean).join(" · ")],
    ["Travel date", start && end ? dateRange(start, end) : "To be confirmed"],
    ["Group size", pax > 0 ? partyEn(q) : ""],
    ["Routes", route],
  ] as [string, string][]).filter(([, v]) => v);
  const stayOf = (day: QuoteDay) => ((day.dayNo < days.length || lateStay) && day.overnight) || "None";

  return { state, b, newer, validUntil, salesUser, sales, days, pax, start, end, nights, expired, agreed, whatsapp, email, rooms, intro, link, included, excluded, incRows, policies, beforeGo, priceRows, showPrice, mainPrice, supplement, equivalent, priceNotes, valid, facts, stayOf };
}
export type ProgramData = Awaited<ReturnType<typeof programData>>;

/** 1 đoạn Bao gồm / Không bao gồm → các dòng ✓ / ✕: đoạn nhiều dòng thành nhiều mục, tiêu đề trùng tên khối thì bỏ */
function blockRows(x: { title: string; bodyEn: string }): { title?: string; text?: string }[] {
  const lines = x.bodyEn.split("\n").map((s) => s.replace(/^\s*[-•✓✕*]\s+/, "").trim()).filter(Boolean);
  if (lines.length <= 1) return [{ title: x.title, text: lines[0] }];
  const heading = isWholeList({ kind: "INCLUDED", title: x.title }) || /^(not included|excluded|exclusions?)$/i.test(x.title.trim());
  return [...(heading || !x.title ? [] : [{ title: x.title }]), ...lines.map((text) => ({ text }))];
}
