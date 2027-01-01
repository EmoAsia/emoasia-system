import { firstName, needsBooking, type MessageTemplate } from "./message";
import { tourDayCount } from "./tour";

/**
 * Nút "AI soạn tin" ở ô trả lời Pancake: dựng chữ gửi AI và kiểm bản nháp. AI chỉ viết nháp vào ô trả lời,
 * sales đọc, sửa rồi tự bấm Gửi. Hàm thuần, test ở tests/chat-reply.test.ts.
 */

export interface ReplyTour { id: string; name: string; durationDays: number; active: boolean }

export interface ReplyInput {
  /** Đoạn chat đã che liên hệ (`leadTranscript`) */
  transcript: string;
  comment: boolean;
  customerName?: string;
  postText?: string;
  adName?: string;
  /** Khách đã cho SĐT / email (trong chat hoặc hồ sơ) — chỉ gửi có / chưa, không gửi số thật */
  hasContact?: boolean;
  /** Số ngày im lặng từ tin cuối — khách im lâu thì tin là lời nhắc, không phải câu trả lời */
  quietDays: number;
  trip?: { pax?: string; days?: number; dates?: string; booked: boolean };
  tours: ReplyTour[];
  /** Tour đang chọn ở Ref package + tiêu đề từng ngày, để trả lời câu hỏi về lịch trình */
  chosen?: { id: string; days: { dayNo: number; title?: string }[] };
  templates: Pick<MessageTemplate, "name" | "stage" | "body" | "active">[];
  /** Bản nháp lần trước: bấm lại là muốn cách viết khác */
  previous?: string;
}

const line = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function replyAiInput(o: ReplyInput): string {
  const chosen = o.chosen && o.tours.find((t) => t.id === o.chosen!.id);
  const samples = o.templates.filter((t) => t.active && (o.trip?.booked ? needsBooking(t) : !needsBooking(t))).slice(0, 3);
  return [
    o.tours.some((t) => t.active && t.durationDays > 1)
      ? `<tours>\n${o.tours.filter((t) => t.active && t.durationDays > 1).map((t) => `${t.name} (${tourDayCount(t.durationDays)} days)`).join("\n")}\n</tours>` : "",
    samples.length ? `<house_style>\n${samples.map((t) => t.body.replace(/\{\{[^}]*\}\}/g, "…").trim().slice(0, 500)).join("\n---\n")}\n</house_style>` : "",
    [
      "<context>",
      `Channel: ${o.comment ? "public comment under a post" : "private inbox"}`,
      o.customerName ? `Customer's first name: ${firstName(o.customerName)}` : "",
      o.trip?.booked ? "" : `Contact: ${o.hasContact ? "known" : "missing"}`,
      o.quietDays >= 1 ? `Days since the last message: ${o.quietDays}` : "",
      o.postText?.trim() ? `Post: ${line(o.postText, 500)}` : "",
      o.adName?.trim() ? `Ad: ${line(o.adName, 200)}` : "",
      o.trip ? `Known trip: ${[o.trip.pax && `${o.trip.pax} travellers`, o.trip.days && `${o.trip.days} days`, o.trip.dates].filter(Boolean).join(", ") || "no details yet"}${o.trip.booked ? "; already booked with us" : ""}` : "",
      chosen ? `Tour discussed: ${chosen.name}\n${o.chosen!.days.filter((d) => d.title?.trim()).map((d) => `Day ${d.dayNo}: ${line(d.title, 160)}`).join("\n")}` : "",
      "</context>",
    ].filter(Boolean).join("\n"),
    `<chat>\n${o.transcript}\n</chat>`,
    o.previous ? `<previous_draft>\n${o.previous}\n</previous_draft>` : "",
  ].filter(Boolean).join("\n");
}

/** 5 thông tin cần có để lọc khách và báo giá */
export interface ReplyFacts { dates?: string; days?: string; pax?: string; flights?: "booked" | "not_booked"; contact: boolean }

/** Khách để lại liên hệ trong chat: đoạn chat đã che nên nhìn chỗ che ở tin của khách */
export const contactInChat = (transcript: string) => transcript.split("\n").some((l) => l.startsWith("Khách:") && /\[(email|SĐT) ẩn\]/.test(l));

/** Bản AI đọc được + thông tin đã có ở request (request do sales nhập nên ưu tiên) */
export function replyFacts(raw: { dates?: string | null; days?: string | null; pax?: string | null; flights?: "booked" | "not_booked" | null }, contact: boolean, trip?: { pax?: string; days?: number; dates?: string }): ReplyFacts {
  const s = (v?: string | null) => v?.replace(/\s+/g, " ").trim().slice(0, 60) || undefined;
  return { dates: s(trip?.dates) ?? s(raw.dates), days: trip?.days ? `${trip.days} ngày` : s(raw.days), pax: s(trip?.pax) ?? s(raw.pax), flights: raw.flights ?? undefined, contact };
}

export const FACT_LABEL = { dates: "Ngày đến", days: "Số ngày", pax: "Số khách", flights: "Vé máy bay", contact: "Email / WhatsApp" } as const;
export const missingFacts = (f: ReplyFacts): string[] =>
  (Object.keys(FACT_LABEL) as (keyof typeof FACT_LABEL)[]).filter((k) => !f[k]).map((k) => FACT_LABEL[k]);

const MONEY = /(?:(?:US)?\$|USD|VND|EUR|€|£)\s?\d[\d.,]*\d*k?|\d[\d.,]*k?\s?(?:USD|VND|EUR|vnđ|đồng|dollars?|triệu|million|₫|đ(?!\p{L})|\$|€|£)/giu;
const LINK = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;
const PERCENT = /\d+(?:[.,]\d+)?\s?%/g;
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Thứ trong nháp mà dữ liệu gửi AI không có: số tiền, phần trăm, link — AI được dặn không tự đưa ra, đây là lớp chặn thứ hai
 * để sales thấy ngay. Chỗ che còn sót ("[email ẩn]") cũng báo.
 */
export function draftWarnings(draft: string, source: string): string[] {
  const out: string[] = [];
  const numbers = new Set((source.match(/\d[\d.,]*/g) ?? []).map(digits));
  for (const re of [MONEY, PERCENT]) for (const m of draft.match(re) ?? []) if (!numbers.has(digits(m))) out.push(m.trim());
  for (const m of draft.match(LINK) ?? []) if (!source.includes(m.replace(/[.,)]+$/, ""))) out.push(m);
  for (const m of draft.match(/\[[^\]\n]*ẩn\]|\{\{[^}]*\}\}/g) ?? []) out.push(m);
  return [...new Set(out)];
}

/** Pancake nhận tối đa 2000 ký tự (`sendChatReply`) */
export const cleanDraft = (s: string | null | undefined) => (s ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").replace(/^["“]|["”]$/g, "").trim().slice(0, 2000);
