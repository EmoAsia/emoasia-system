/** Hàm thuần cho hộp thư Pancake chat (có test: tests/inbox.test.ts) */

const VN = "Asia/Ho_Chi_Minh";
const dayKey = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: VN }).format(new Date(t));

/** Thời gian ngắn kiểu hộp thư: "vừa xong", "5 phút", "3 giờ", "hôm qua", "03/12", "03/12/25" */
export function relTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return "vừa xong";
  if (min < 60) return `${min} phút`;
  if (dayKey(t) === dayKey(now) || min < 6 * 60) return `${Math.floor(min / 60)} giờ`;
  if (dayKey(t) === dayKey(now - 86_400_000)) return "hôm qua";
  const [y, m, d] = dayKey(t).split("-");
  return y === dayKey(now).slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${y.slice(2)}`;
}

/** Hạn trả lời inbox của Facebook, và khi nào coi là sắp hết hạn */
export const REPLY_HOURS = 24, URGENT_HOURS = 6;
/** Thời gian còn lại trong hạn 24 giờ, làm tròn xuống: "còn 2 giờ", "còn 40 phút"; hết hạn → undefined */
export function replyLeft(hoursSince: number | undefined): string | undefined {
  if (hoursSince === undefined || hoursSince >= REPLY_HOURS) return undefined;
  const min = Math.max(1, Math.floor((REPLY_HOURS - hoursSince) * 60));
  return min >= 60 ? `còn ${Math.floor(min / 60)} giờ` : `còn ${min} phút`;
}
/** Chữ thời gian ở dòng đang chờ trả lời: sắp hết hạn → còn bao lâu; trong ngày → đã chờ bao lâu; lâu hơn → ngày nhắn */
export function waitTime(iso: string | undefined, urgent: boolean, now = Date.now()): string {
  const t = relTime(iso, now), hours = iso ? (now - Date.parse(iso)) / 3_600_000 : undefined;
  if (urgent) return replyLeft(hours) ?? t;
  return /phút|giờ/.test(t) ? `chờ ${t}` : t;
}

/** Chữ viết tắt cho avatar: "Ms. Emma Carter" → "EC" */
export function initials(name?: string): string {
  const parts = (name ?? "").replace(/\(.*?\)/g, "").replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const a = parts[0][0] ?? "";
  const b = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : (parts[0][1] ?? "");
  return (a + b).toUpperCase();
}

const TONES = [
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200",
];
/** Màu avatar ổn định theo id */
export function avatarTone(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

/**
 * Hội thoại kế bên trong danh sách: prev / next để chuyển bằng phím,
 * after = hội thoại mở tiếp khi xử lý xong hội thoại hiện tại (ưu tiên cái bên dưới).
 */
export function neighbors(ids: string[], current?: string): { prev?: string; next?: string; after?: string } {
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return { next: ids[0], after: ids[0] };
  return { prev: ids[i - 1], next: ids[i + 1], after: ids[i + 1] ?? ids[i - 1] };
}

const QUIET_DAYS = 30;
/**
 * Đợt trao đổi hiện tại (tin xếp cũ → mới), bắt đầu từ tin của khách. Mỗi khách chỉ có 1 hội thoại với 1 trang, dùng mãi:
 * khách hỏi lại sau khoảng lặng trên 30 ngày, hoặc sau lần xử lý trước, là chuyến khác — ngày nhận và nhu cầu không lấy từ tin năm ngoái.
 */
export function currentThread<T extends { fromCustomer: boolean; sentAt: string }>(messages: T[], handledAt?: string): T[] {
  const t = (m: T) => Date.parse(m.sentAt), handled = handledAt ? Date.parse(handledAt) : NaN;
  const cuts = [0];
  for (let i = 1; i < messages.length; i++) {
    const a = t(messages[i - 1]), b = t(messages[i]);
    if (b - a > QUIET_DAYS * 86_400_000 || (a <= handled && b > handled)) cuts.push(i);
  }
  for (const [k, from] of [...cuts.entries()].reverse()) {
    const part = messages.slice(from, cuts[k + 1]);
    const first = part.findIndex((m) => m.fromCustomer);
    if (first >= 0) return messages.slice(from + first);
  }
  return [];
}

/** Ngày (giờ VN) của 1 thời điểm ISO */
export const vnDay = (iso: string): string => dayKey(Date.parse(iso));

/** Lý do bỏ qua hội thoại (chat_conversation.ignored_reason). Rác thì khách nhắn thêm cũng không hiện lại ở Mới */
export const IGNORE_REASON_LABEL = { SPAM: "Rác", IDLE: "Hỏi vu vơ", NO_SERVICE: "Ngoài dịch vụ", DUPLICATE: "Trùng", JOB: "Tuyển dụng", OLD: "Chat cũ" } as const;
export type IgnoreReason = keyof typeof IGNORE_REASON_LABEL;
/** Lý do người dùng chọn được; OLD do app đặt khi tải chat cũ (khách nhắn thêm thì về Mới) */
export const PICK_IGNORE_REASONS: IgnoreReason[] = (Object.keys(IGNORE_REASON_LABEL) as IgnoreReason[]).filter((r) => r !== "OLD");
export const isIgnoreReason = (v: unknown): v is IgnoreReason => typeof v === "string" && v in IGNORE_REASON_LABEL;

/** Trang Pancake không gửi tin nào quá chừng này giờ ban ngày thì báo webhook im lặng */
export const SILENT_HOURS = 6;
const OPEN_HOUR = 8, CLOSE_HOUR = 22;
/** Số giờ ban ngày (8–22h, giờ VN) đã trôi qua từ `iso` — để biết webhook im lặng có bất thường không, bỏ qua ban đêm */
export function dayHoursSince(iso: string, now = Date.now()): number {
  const H = 3_600_000, DAY = 24 * H, off = 7 * H;
  let sum = 0;
  const from = Date.parse(iso);
  if (!(from < now)) return 0;
  if (now - from > 30 * DAY) return 30 * (CLOSE_HOUR - OPEN_HOUR);
  for (let d = Math.floor((from + off) / DAY) * DAY - off; d < now; d += DAY) sum += Math.max(0, Math.min(now, d + CLOSE_HOUR * H) - Math.max(from, d + OPEN_HOUR * H));
  return sum / H;
}
