import type { ISODate, User } from "./types";

/**
 * Code tour viết liền: {DDMMYY ngày đến | NA+MMYY | NA}{tag}{TÊN}, vd: 081226S5ALICE, NA0227S2BELLA
 * Kiểu cũ (trước 31/12/2026) vẫn dùng được: 081226-S5-ALICE-6D-7P
 * Code chỉ để hiển thị/tìm kiếm — không dùng làm khoá quan hệ.
 */

/** sales_5 → S5, sales_ani → AN */
export function salesTag(user: Pick<User, "codeTag" | "salesCode">): string {
  if (user.codeTag) return user.codeTag;
  const code = user.salesCode ?? "";
  const m = code.match(/^sales_(\d+)/);
  if (m) return `S${m[1]}`;
  if (code === "sales_ani") return "AN";
  return code.replace(/^sales_/, "").toUpperCase().slice(0, 3) || "XX";
}

const TITLES = /^(mr|mrs|ms|miss|mx|dr|atty|sir|madam)\.?$/i;

/** "Ms. Alice Walker" → "ALICE"; bỏ dấu, chỉ giữ chữ & số */
export function nameToken(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .replace(/\b(mr|mrs|ms|miss|mx|dr|atty)\./gi, " ")
    .split(/[\s,]+/)
    .filter(Boolean)
    .filter((w) => !TITLES.test(w));
  const first = (words[0] ?? "GUEST").replace(/[^A-Za-z0-9]/g, "");
  return (first || "GUEST").toUpperCase();
}

/** "Ms. Alice Walker / Mr. Bob" → "ALICEWALKER": cả họ tên người đầu tiên, viết liền. Chỉ để nhận ra code / thư mục ghi cả họ tên */
export function fullNameToken(name: string): string {
  const first = name.split(/[/&+(;,]/).find((x) => x.trim()) ?? "";
  const words = first
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/\b(mr|mrs|ms|miss|mx|dr|atty)\./gi, " ")
    .split(/\s+/)
    .filter((w) => w && !TITLES.test(w));
  return words.join("").replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "GUEST";
}

export interface TourCodeInput {
  /** Ngày đến (nếu đã rõ) */
  start?: ISODate;
  /** Tháng dự kiến khi chưa rõ ngày: "2027-02" */
  month?: string;
  tag: string;
  name: string;
}

function datePrefix(i: TourCodeInput): string {
  let prefix = "NA";
  if (i.start) {
    const [y, m, d] = i.start.split("-");
    prefix = `${d}${m}${y.slice(2)}`;
  } else if (i.month) {
    const [y, m] = i.month.split("-");
    prefix = `NA${m}${y.slice(2)}`;
  }
  return prefix;
}

export function buildTourCode(i: TourCodeInput): string {
  return `${datePrefix(i)}${i.tag}${nameToken(i.name)}`;
}

/** Code app tự điền: chưa rõ ngày đến thì để trống (request không bắt buộc có code), sales cần thì tự gõ */
export const autoTourCode = (i: TourCodeInput): string | undefined => (i.start ? buildTourCode(i) : undefined);

/** Code đúng bằng code app tự sinh (kiểu mới hoặc kiểu cũ) = chưa ai sửa tay */
export function isAutoTourCode(code: string | null | undefined, i: TourCodeInput & { days?: number; pax?: number }): boolean {
  const old = `${datePrefix(i)}-${i.tag}-${nameToken(i.name)}-${Math.max(0, i.days ?? 0)}D-${Math.max(0, i.pax ?? 0)}P`;
  return codeEq(code, buildTourCode(i)) || codeEq(code, old);
}

/** Viết liền; sales hay ghi cả ngày dự kiến sau NA (NA061027S7…) */
const CODE_RE = /^(\d{6}|NA\d{6}|NA\d{4}|NA)((?:[A-Z]{1,3}\d{1,2}|[A-Z]{2,3})[A-Za-z][\w.]*)$/;
const OLD_CODE_RE = /^(\d{6}|NA\d{4}|NA)-([A-Z]{1,3}\d{0,2})-([A-Za-z0-9.]+)-(\d+)D-(\d+)P$/;

/** Tách code tour (cả hai kiểu). Kiểu viết liền với tag không có số ("AN") phải dựa vào tên khách mới biết tag dừng ở đâu */
export function parseTourCode(code: string, customerName = ""): { tag?: string; name?: string; days?: number; pax?: number } | undefined {
  const up = code.trim().toUpperCase();
  const o = up.match(OLD_CODE_RE);
  if (o) return { tag: o[2], name: o[3], days: Number(o[4]), pax: Number(o[5]) };
  const rest = up.match(CODE_RE)?.[2];
  if (!rest) return undefined;
  const m = rest.match(/^([A-Z]{1,3}\d{1,2})(.+)$/);
  if (m) return { tag: m[1], name: m[2] };
  for (const name of [fullNameToken(customerName), nameToken(customerName)]) {
    const tag = rest.endsWith(name) ? rest.slice(0, -name.length) : "";
    if (/^[A-Z]{2,3}$/.test(tag)) return { tag, name };
  }
  return {};
}

export type CodeIssue = "FORMAT" | "DATE_MISMATCH" | "DAYS_MISMATCH" | "PAX_MISMATCH";

/** Kiểm tra code (chỉ cảnh báo, không chặn — dữ liệu cũ có nhiều code lệch). */
export function checkTourCode(
  code: string,
  expect?: { start?: ISODate; days?: number; pax?: number },
): CodeIssue[] {
  const old = code.trim().match(OLD_CODE_RE);
  const m = old ?? code.trim().match(CODE_RE);
  if (!m) return ["FORMAT"];
  const issues: CodeIssue[] = [];
  if (expect?.start && /^\d{6}$/.test(m[1])) {
    const [y, mo, d] = expect.start.split("-");
    if (m[1] !== `${d}${mo}${y.slice(2)}`) issues.push("DATE_MISMATCH");
  }
  // Kiểu mới không có số ngày / số khách
  if (!old) return issues;
  if (expect?.days && Number(m[4]) !== expect.days) issues.push("DAYS_MISMATCH");
  if (expect?.pax && Number(m[5]) !== expect.pax) issues.push("PAX_MISMATCH");
  return issues;
}

export const CODE_ISSUE_LABEL: Record<CodeIssue, string> = {
  FORMAT: "Code sai định dạng",
  DATE_MISMATCH: "Ngày trong code khác ngày đến",
  DAYS_MISMATCH: "Số ngày trong code khác lịch trình",
  PAX_MISMATCH: "Số khách trong code khác số khách",
};

/**
 * Số booking cố định: EA{YY}-{NNNN} (YY = năm khởi hành, đếm lại mỗi năm). DB cấp khi tạo (trigger `booking_no_assign`,
 * db/0137) và không đổi; hàm dưới dùng cho dữ liệu mẫu / test và để nhận dạng số người dùng gõ.
 */
export const BOOKING_NO_RE = /^EA\d{2}-\d{4,}$/i;

export function formatBookingNo(start: ISODate, n: number): string {
  return `EA${start.slice(2, 4)}-${String(n).padStart(4, "0")}`;
}

/** Chuẩn hoá số người dùng gõ / dán ("ea26-142" → "EA26-0142"); không phải số booking → undefined */
export function normalizeBookingNo(s: string): string | undefined {
  const m = s.trim().match(/^EA(\d{2})-?(\d{1,})$/i);
  return m ? `EA${m[1]}-${m[2].padStart(4, "0")}` : undefined;
}

/** So code tour không phân biệt hoa thường / khoảng trắng đầu cuối (giống unique index trong DB) */
export const codeEq = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toUpperCase() === b.trim().toUpperCase();

/** Code chưa rõ ngày đến (NA…, NA0427…), cả hai kiểu — chỉ dùng cho request */
export const isUndatedCode = (code?: string | null) => {
  const up = (code ?? "").trim().toUpperCase();
  return /^NA[\d-]/.test(up) || (up.startsWith("NA") && CODE_RE.test(up));
};

/** Lỗi khi đặt code cho booking: phải rõ ngày đến và không trùng */
export function bookingCodeError(d: Parameters<typeof codeTakenError>[0], code: string, own: { requestId?: string; bookingId?: string } = {}): string | undefined {
  if (isUndatedCode(code)) return "Code booking phải có ngày đến, vd. 081226S5ALICE";
  return codeTakenError(d, code, own);
}

/**
 * Trùng code thì không cho lưu: báo lỗi nếu code đang thuộc request / booking khác, undefined = dùng được.
 * Request và booking của cùng một chuyến dùng chung code. Booking huỷ trả lại code (cả request của nó).
 * Chỉ gọi khi code thật sự đổi: dữ liệu cũ có code trùng vẫn phải sửa được ô khác.
 */
export function codeTakenError(
  d: { requests: { id: string; code?: string | null; bookingId?: string }[]; bookings: { id: string; code: string; status: string }[] },
  code: string | null | undefined,
  own: { requestId?: string; bookingId?: string } = {},
): string | undefined {
  const b = d.bookings.find((x) => x.id !== own.bookingId && x.status !== "CANCELLED" && codeEq(x.code, code));
  if (b) return `Code ${b.code} đã dùng cho booking khác`;
  const hits = d.requests.filter((x) => x.id !== own.requestId && codeEq(x.code, code) && !(own.bookingId && x.bookingId === own.bookingId));
  const r = hits.find((x) => !x.bookingId || d.bookings.find((y) => y.id === x.bookingId)?.status !== "CANCELLED");
  return r ? `Code ${r.code} đã dùng cho request khác` : undefined;
}

/** Tìm booking theo số booking hoặc code tour (bỏ booking huỷ nếu có bản đang chạy cùng code) */
export function findBookingByRef<T extends { bookingNo: string; code: string; status: string }>(
  bookings: T[],
  ref: string,
): T | "AMBIGUOUS" | undefined {
  const no = normalizeBookingNo(ref);
  if (no) {
    const b = bookings.find((x) => x.bookingNo === no);
    if (b) return b;
  }
  const xs = bookings.filter((x) => codeEq(x.code, ref));
  const live = xs.filter((x) => x.status !== "CANCELLED");
  if (live.length === 1) return live[0];
  if (live.length > 1) return "AMBIGUOUS";
  return xs.length === 1 ? xs[0] : xs.length ? "AMBIGUOUS" : undefined;
}

/** Số tiếp theo của năm khởi hành (giống trigger DB) — dùng cho dữ liệu mẫu / test */
export function nextBookingNo(existing: string[], start: ISODate): string {
  const prefix = formatBookingNo(start, 0).slice(0, 5);
  const max = existing.filter((x) => x.startsWith(prefix)).reduce((m, x) => Math.max(m, Number(x.slice(5)) || 0), 0);
  return formatBookingNo(start, max + 1);
}

/**
 * Tìm request theo chuỗi người dùng nhập: id request, id / số booking, code request, code booking.
 * Code trùng nhiều request → "AMBIGUOUS" (bắt dán link / số booking), không chọn bừa.
 */
export function findRequestByRef<
  R extends { id: string; code?: string | null; bookingId?: string },
  B extends { id: string; bookingNo: string; code: string; status: string },
>(requests: R[], bookings: B[], ref: string): R | "AMBIGUOUS" | undefined {
  const byId = requests.find((x) => x.id === ref);
  if (byId) return byId;
  const ofBooking = (b: B) => requests.find((x) => x.bookingId === b.id);
  const bkById = bookings.find((b) => b.id === ref);
  if (bkById) return ofBooking(bkById);
  const no = normalizeBookingNo(ref);
  const bkByNo = no ? bookings.find((b) => b.bookingNo === no) : undefined;
  if (bkByNo) return ofBooking(bkByNo);
  const xs = requests.filter((x) => codeEq(x.code, ref));
  if (xs.length > 1) return "AMBIGUOUS";
  if (xs.length === 1) return xs[0];
  const b = findBookingByRef(bookings, ref);
  if (b === "AMBIGUOUS") return b;
  return b ? ofBooking(b) : undefined;
}
