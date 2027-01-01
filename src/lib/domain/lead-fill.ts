import { normalizeNationality } from "./countries";
import { tourDayCount } from "./tour";
import { daysFromTag } from "../integrations/pancake";
import { parsePaxRange } from "./pax-range";
import { maskContacts } from "../mcp/mask";
import { notesWithAges, parseAges } from "./ai-quote";

/**
 * Nút "AI tạo request" ở form tạo request từ chat Pancake (/leads): dựng đoạn chat gửi AI (đã che liên hệ),
 * kiểm kết quả AI trả về trước khi điền vào form. Hàm thuần, test ở tests/lead-fill.test.ts.
 */

/** Ô AI điền được — người dùng xem lại rồi mới bấm Tạo request */
export interface LeadFill {
  customerName?: string;
  nationality?: string;
  pax?: string;
  /** Tuổi trẻ em khách nói, vd. "8, 5" */
  childAges?: string;
  travelStart?: string;
  travelDateText?: string;
  days?: number;
  customerNotes?: string;
  /** Tour mẫu khách đang hỏi (chỉ khi khớp rõ) + lý do để sales thấy */
  tourProductId?: string;
  tourReason?: string;
  /** Nguồn request (trong danh sách nguồn của công ty) khi khách nói biết công ty từ đâu */
  source?: string;
  /** Ghi chú nội bộ: thông tin còn thiếu để báo giá (cho sales, không gửi khách) */
  internalNote?: string;
  /** SĐT / email lấy thẳng từ chat (không qua AI) khi chỉ có đúng một */
  phone?: string;
  email?: string;
}

/** Bản AI trả về (chưa kiểm) */
export interface RawLeadFill {
  customerName: string | null;
  nationality: string | null;
  pax: string | null;
  childAges?: string | null;
  travelStart: string | null;
  travelDateText: string | null;
  days: number | null;
  customerNotes: string | null;
  /** Mã ngắn T1, T2… của tour mẫu */
  tour?: string | null;
  tourReason?: string | null;
  source?: string | null;
  internalNote?: string | null;
}

/** Tour mẫu gửi AI (chỉ tour nhiều ngày đang dùng — như ô Ref package) */
export interface LeadTour { id: string; code?: string; name: string; durationDays: number; active: boolean }

type Msg = { fromCustomer: boolean; body?: string; attachments?: unknown[]; sentAt: string };

/** Giới hạn chữ gửi AI (rất ít hội thoại dài hơn mức này) */
export const TRANSCRIPT_MAX_CHARS = 12_000;
/** Tin của trang (chào tự động, chương trình dán vào chat) chỉ cần đủ hiểu khách đang trả lời câu gì */
const PAGE_MSG_CHARS = 400;

const vnDate = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
};

/**
 * Đoạn chat gửi AI: ngày ghi một lần ở đầu mỗi ngày, "Khách: …" / "Trang: …", che email / SĐT / số hộ chiếu.
 * Tin của trang cắt ngắn; quá dài thì bỏ tin của trang trước, rồi mới tới tin cũ của khách — nhu cầu nằm ở lời khách.
 */
export function leadTranscript(messages: Msg[], maxChars = TRANSCRIPT_MAX_CHARS): string {
  const lines = messages.flatMap((m, i) => {
    const text = maskContacts(m.body?.trim() || "") || (m.attachments?.length ? "[tệp đính kèm]" : "");
    if (!text) return [];
    const cut = !m.fromCustomer && text.length > PAGE_MSG_CHARS ? `${text.slice(0, PAGE_MSG_CHARS)}…` : text;
    return [{ i, customer: m.fromCustomer, day: vnDate(m.sentAt), line: `${m.fromCustomer ? "Khách" : "Trang"}: ${cut}` }];
  });
  const keep = new Set<number>();
  let left = maxChars;
  for (const customer of [true, false]) {
    for (const l of lines.filter((x) => x.customer === customer).reverse()) {
      // 14 = dòng "[2026-12-20]" + xuống dòng, tính dư cho mọi dòng để không vượt giới hạn
      const size = l.line.length + 14;
      if (size > left) {
        if (!keep.size) { l.line = l.line.slice(0, Math.max(0, left - 14)); keep.add(l.i); left = 0; }
        break;
      }
      keep.add(l.i);
      left -= size;
    }
  }
  let day = "";
  return lines.filter((l) => keep.has(l.i)).flatMap((l) => {
    const head = l.day && l.day !== day ? [`[${l.day}]`] : [];
    day = l.day || day;
    return [...head, l.line];
  }).join("\n");
}

/** Chữ gửi AI: ngày hôm nay, bài viết / quảng cáo / tag khách bấm vào, tour mẫu (mã ngắn T1…), đoạn chat */
export function leadAiInput(o: { today: string; transcript: string; postText?: string; adName?: string; tags?: string[]; tours?: LeadTour[]; sources?: string[] }): { text: string; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const usable = (o.tours ?? []).filter((t) => t.active && t.durationDays > 1);
  const tourLines = usable.map((t, i) => {
    refs.set(`T${i + 1}`, t.id);
    return `T${i + 1} | ${t.code ? `${t.code} · ` : ""}${t.name} | ${tourDayCount(t.durationDays)} days`;
  });
  const text = [
    `Today in Vietnam: ${o.today}`,
    o.postText?.trim() ? `Post the customer commented on: ${maskContacts(o.postText.trim()).slice(0, 600)}` : "",
    o.adName?.trim() ? `Ad the customer clicked: ${o.adName.trim()}` : "",
    o.tags?.length ? `Pancake tags: ${o.tags.join(", ")}` : "",
    tourLines.length ? `<sample_tours>\n${tourLines.join("\n")}\n</sample_tours>` : "",
    o.sources?.length ? `<request_sources>\n${o.sources.join("\n")}\n</request_sources>` : "",
    `<chat>\n${o.transcript}\n</chat>`,
  ].filter(Boolean).join("\n\n");
  return { text, refs };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Kiểm bản AI: bỏ ô sai dạng, ngày đến đã qua chuyển sang ô Khoảng thời gian, quốc tịch phải nhận ra được */
export function normalizeLeadFill(raw: RawLeadFill, today: string, refs: Map<string, string> = new Map(), sources: string[] = []): LeadFill {
  const s = (v: string | null | undefined, max: number) => {
    const t = v?.replace(/\s+\n/g, "\n").trim();
    return t ? t.slice(0, max) : undefined;
  };
  const out: LeadFill = {};
  const name = s(raw.customerName, 120);
  if (name && name.length >= 2) out.customerName = name;
  const nat = normalizeNationality(raw.nationality);
  if (nat) out.nationality = nat;
  const pax = s(raw.pax, 20)?.replace(/\s+/g, "").replace(/[–—]/g, "-");
  if (pax && (parsePaxRange(pax)?.pax ?? 0) >= 1) out.pax = pax;
  const ages = parseAges(s(raw.childAges, 60));
  if (ages?.length) out.childAges = ages.join(", ");
  let dateText = s(raw.travelDateText, 120);
  const start = s(raw.travelStart, 10);
  if (start && validDay(start)) {
    if (start >= today) out.travelStart = start;
    else dateText ??= start;
  }
  if (dateText) out.travelDateText = dateText;
  if (raw.days != null && Number.isInteger(raw.days) && raw.days >= 1 && raw.days <= 90) out.days = raw.days;
  const notes = s(raw.customerNotes, 3000);
  if (notes) out.customerNotes = notes;
  const src = raw.source?.trim().toLowerCase();
  const source = src ? sources.find((x) => x.toLowerCase() === src) : undefined;
  if (source) out.source = source;
  const internal = s(raw.internalNote, 800);
  if (internal) out.internalNote = internal;
  const tour = raw.tour?.trim();
  if (tour && refs.has(tour)) {
    out.tourProductId = refs.get(tour);
    const why = s(raw.tourReason, 120);
    if (why) out.tourReason = why;
  }
  return out;
}

/** Form đang có gì: chỉ điền ô còn trống; ghi chú của khách thay khi người dùng chưa sửa (còn đúng bản chép từ chat) */
export interface LeadFormNow {
  customerName: string;
  nationality: string;
  pax: string;
  /** Không có ô tuổi trẻ em (chưa bật báo giá bằng AI) thì undefined */
  travelStart: string;
  travelDateText: string;
  days: string;
  customerNotes: string;
  /** Ghi chú chép thẳng từ tin của khách lúc mở form */
  defaultNotes: string;
  /** Tour mẫu đang chọn ở Ref package (trống = chưa chọn); không có ô tour (tắt báo giá) thì để undefined */
  tourProductId?: string;
  /** Tên lúc mở form (tên Facebook trên Pancake) — chưa sửa thì AI thay bằng tên khách tự xưng */
  defaultName: string;
  phone: string;
  email: string;
  source: string;
  /** Nguồn điền sẵn lúc mở form; `fromAd` = khách đến từ quảng cáo → giữ nguồn quảng cáo */
  defaultSource: string;
  fromAd: boolean;
  note: string;
}

/**
 * Số ngày theo Ref package khi khách không nói số ngày: tour mẫu đang chọn (AI vừa chọn hoặc đã có trong form),
 * không có tour thì chữ Ref package / tag Pancake ("7D6N - NC" → 7). Khách nói số ngày thì luôn lấy theo khách.
 */
export function refDaysOf(tour: { durationDays: number } | undefined, refText: string | undefined): number | undefined {
  if (tour) return tourDayCount(tour.durationDays);
  return refText?.trim() ? daysFromTag(refText) : undefined;
}

/** SĐT / email tìm thấy trong chat (app tự tìm, không qua AI): chỉ điền khi có đúng một — nhiều thì để sales chọn ở gợi ý */
export const onlyOne = (xs: string[]) => (xs.length === 1 ? xs[0] : undefined);

export type LeadPatch = Partial<Pick<LeadFormNow, "customerName" | "nationality" | "pax" | "travelStart" | "travelDateText" | "days" | "customerNotes" | "tourProductId" | "phone" | "email" | "source" | "note">>;

/** Bản AI ngắn bất thường so với tin gốc của khách (dưới 1/3, tin gốc dài) → giữ cả tin gốc bên dưới, không để mất chi tiết */
export function notesWithRaw(brief: string | undefined, raw: string): string | undefined {
  const r = raw.trim();
  if (!brief || r.length < 300 || brief.length * 3 >= r.length) return brief;
  return `${brief}\n\nTin của khách:\n${r}`;
}

export function mergeLeadFill(now: LeadFormNow, fill: LeadFill): { patch: LeadPatch; filled: string[] } {
  const patch: LeadPatch = {};
  const filled: string[] = [];
  const put = <K extends keyof typeof patch>(k: K, v: string | undefined, label: string, ok: boolean) => {
    if (v && ok && v !== now[k]) {
      patch[k] = v;
      filled.push(label);
    }
  };
  put("customerName", fill.customerName, "tên khách", !now.customerName.trim() || now.customerName.trim() === now.defaultName.trim());
  put("phone", fill.phone, "SĐT", !now.phone.trim());
  put("email", fill.email, "email", !now.email.trim());
  put("nationality", fill.nationality, "quốc tịch", !now.nationality.trim());
  put("pax", fill.pax, "số khách", !now.pax.trim());
  put("travelStart", fill.travelStart, "ngày đến", !now.travelStart.trim());
  put("travelDateText", fill.travelDateText, "khoảng thời gian", !now.travelDateText.trim());
  put("days", fill.days ? String(fill.days) : undefined, "số ngày", !now.days.trim());
  // Form không có ô tuổi trẻ em: AI đọc được thì ghi vào Notes, báo giá bằng AI lấy lại từ đó (`agesInNotes`)
  put("customerNotes", fill.customerNotes && notesWithAges(notesWithRaw(fill.customerNotes, now.defaultNotes) ?? "", parseAges(fill.childAges) ?? []), "notes của khách", !now.customerNotes.trim() || now.customerNotes.trim() === now.defaultNotes.trim());
  if (now.tourProductId !== undefined) put("tourProductId", fill.tourProductId, "tour mẫu", !now.tourProductId);
  put("source", fill.source, "nguồn", !now.fromAd && (!now.source || now.source === now.defaultSource));
  put("note", fill.internalNote, "ghi chú nội bộ", !now.note.trim());
  return { patch, filled };
}
