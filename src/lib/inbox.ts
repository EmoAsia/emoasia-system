/** Hàm thuần cho hộp thư Lead từ Pancake (có test: tests/inbox.test.ts) */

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
