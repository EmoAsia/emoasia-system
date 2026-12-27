import { normalizeNationality } from "./countries";
import { parsePaxRange } from "./pax-range";
import { maskContacts } from "../mcp/mask";

/**
 * Nút "Điền bằng AI" ở form tạo request từ chat Pancake (/leads): dựng đoạn chat gửi AI (đã che liên hệ),
 * kiểm kết quả AI trả về trước khi điền vào form. Hàm thuần, test ở tests/lead-fill.test.ts.
 */

/** Ô AI điền được — người dùng xem lại rồi mới bấm Tạo request */
export interface LeadFill {
  customerName?: string;
  nationality?: string;
  pax?: string;
  travelStart?: string;
  travelDateText?: string;
  days?: number;
  customerNotes?: string;
}

/** Bản AI trả về (chưa kiểm) */
export interface RawLeadFill {
  customerName: string | null;
  nationality: string | null;
  pax: string | null;
  travelStart: string | null;
  travelDateText: string | null;
  days: number | null;
  customerNotes: string | null;
}

type Msg = { fromCustomer: boolean; body?: string; attachments?: unknown[]; sentAt: string };

/** Giới hạn chữ gửi AI: giữ tin mới nhất (đủ cho 1 đợt trao đổi, giữ chi phí thấp) */
export const TRANSCRIPT_MAX_CHARS = 12_000;

const vnTime = (iso: string) => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
};

/** Đoạn chat dạng "[2026-12-20 09:15] Khách: …", che email / SĐT / số hộ chiếu, cắt bớt tin cũ khi quá dài */
export function leadTranscript(messages: Msg[], maxChars = TRANSCRIPT_MAX_CHARS): string {
  const lines = messages
    .map((m) => {
      const text = maskContacts(m.body?.trim() || "") || (m.attachments?.length ? "[tệp đính kèm]" : "");
      return text ? `[${vnTime(m.sentAt)}] ${m.fromCustomer ? "Khách" : "Trang"}: ${text}` : "";
    })
    .filter(Boolean);
  const out: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (size + lines[i].length + 1 > maxChars) {
      if (out.length === 0) out.unshift(lines[i].slice(-maxChars));
      break;
    }
    out.unshift(lines[i]);
    size += lines[i].length + 1;
  }
  return out.join("\n");
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Kiểm bản AI: bỏ ô sai dạng, ngày đến đã qua chuyển sang ô Khoảng thời gian, quốc tịch phải nhận ra được */
export function normalizeLeadFill(raw: RawLeadFill, today: string): LeadFill {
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
  let dateText = s(raw.travelDateText, 120);
  const start = s(raw.travelStart, 10);
  if (start && validDay(start)) {
    if (start >= today) out.travelStart = start;
    else dateText ??= start;
  }
  if (dateText) out.travelDateText = dateText;
  if (raw.days != null && Number.isInteger(raw.days) && raw.days >= 1 && raw.days <= 90) out.days = raw.days;
  const notes = s(raw.customerNotes, 1500);
  if (notes) out.customerNotes = notes;
  return out;
}

/** Form đang có gì: chỉ điền ô còn trống; ghi chú của khách thay khi người dùng chưa sửa (còn đúng bản chép từ chat) */
export interface LeadFormNow {
  customerName: string;
  nationality: string;
  pax: string;
  travelStart: string;
  travelDateText: string;
  days: string;
  customerNotes: string;
  /** Ghi chú chép thẳng từ tin của khách lúc mở form */
  defaultNotes: string;
}

export function mergeLeadFill(now: LeadFormNow, fill: LeadFill): { patch: Partial<Omit<LeadFormNow, "defaultNotes">>; filled: string[] } {
  const patch: Partial<Omit<LeadFormNow, "defaultNotes">> = {};
  const filled: string[] = [];
  const put = <K extends keyof typeof patch>(k: K, v: string | undefined, label: string, ok: boolean) => {
    if (v && ok && v !== now[k]) {
      patch[k] = v;
      filled.push(label);
    }
  };
  put("customerName", fill.customerName, "tên khách", !now.customerName.trim());
  put("nationality", fill.nationality, "quốc tịch", !now.nationality.trim());
  put("pax", fill.pax, "số khách", !now.pax.trim());
  put("travelStart", fill.travelStart, "ngày đến", !now.travelStart.trim());
  put("travelDateText", fill.travelDateText, "khoảng thời gian", !now.travelDateText.trim());
  put("days", fill.days ? String(fill.days) : undefined, "số ngày", !now.days.trim());
  put("customerNotes", fill.customerNotes, "notes của khách", !now.customerNotes.trim() || now.customerNotes.trim() === now.defaultNotes.trim());
  return { patch, filled };
}
