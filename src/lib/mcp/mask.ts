/**
 * Che liên hệ + giấy tờ khách trong chữ tự do trả cho AI (tin nhắn, ghi chú): email, số điện thoại, số hộ chiếu.
 * Giữ ngày (2027-04-15, 15.04.2027), số tiền (33.480.000), mã booking (EA26-0142), số hiệu chuyến bay (VN123).
 */
export const HIDDEN = { email: "[email ẩn]", phone: "[SĐT ẩn]", passport: "[hộ chiếu ẩn]" };

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Số hộ chiếu: đứng sau chữ passport / hộ chiếu (mọi dạng), hoặc 1–2 chữ cái + 6–9 số */
const PASSPORT_AFTER_RE = /((?:passport|hộ chiếu|ho chieu)\s*(?:no\.?|number|số|so)?\s*[:#]?\s*)(?=[A-Z]*\d)[A-Z0-9]{6,12}\b/gi;
const PASSPORT_RE = /\b[A-Z]{1,2}\d{6,9}\b/gi;
/** Ngày và số tiền đứng trước trong biểu thức để được giữ nguyên trước khi bị nhận nhầm là số điện thoại */
const NUMBER_RE = /(\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b|\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b|(?<![\d+.,])[1-9]\d{0,2}([.,])\d{3}\2\d{3}(?!\2?\d))|\+?\d[\d\s.\-()]{6,16}\d/g;

export function maskContacts(text: string): string;
export function maskContacts(text?: string | null): string | undefined;
export function maskContacts(text?: string | null): string | undefined {
  if (!text) return text ?? undefined;
  return text
    .replace(EMAIL_RE, HIDDEN.email)
    .replace(PASSPORT_AFTER_RE, `$1${HIDDEN.passport}`)
    .replace(PASSPORT_RE, HIDDEN.passport)
    // "phòng 1203 - 1204": khoảng số, mỗi vế ngắn hơn một số điện thoại
    .replace(NUMBER_RE, (m, keep) => (keep || m.split(/\s-\s/).every((x) => x.replace(/\D/g, "").length < 8) ? m : HIDDEN.phone));
}

/** AI gửi ghi lại chữ đã bị che → ghi đè mất số thật của khách */
export const hasHidden = (v: unknown): boolean => (typeof v === "string" ? Object.values(HIDDEN).some((x) => v.includes(x)) : !!v && typeof v === "object" && Object.values(v).some(hasHidden));
