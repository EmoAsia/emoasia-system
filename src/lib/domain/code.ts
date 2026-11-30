import type { ISODate, User } from "./types";

/**
 * Code tour: {DDMMYY ngày đến | NA+MMYY | NA}-{tag}-{TÊN}-{số ngày}D-{số khách}P
 * vd: 081226-S5-CLARISSA-6D-7P, NA0227-S2-LEONORA-5D-5P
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

/** "Ms. Clarissa Fagutan" → "CLARISSA"; bỏ dấu, chỉ giữ chữ & số */
export function nameToken(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .split(/[\s,]+/)
    .filter(Boolean)
    .filter((w) => !TITLES.test(w));
  const first = (words[0] ?? "GUEST").replace(/[^A-Za-z0-9]/g, "");
  return (first || "GUEST").toUpperCase();
}

export interface TourCodeInput {
  /** Ngày đến (nếu đã rõ) */
  start?: ISODate;
  /** Tháng dự kiến khi chưa rõ ngày: "2027-02" */
  month?: string;
  tag: string;
  name: string;
  days?: number;
  pax?: number;
}

export function buildTourCode(i: TourCodeInput): string {
  let prefix = "NA";
  if (i.start) {
    const [y, m, d] = i.start.split("-");
    prefix = `${d}${m}${y.slice(2)}`;
  } else if (i.month) {
    const [y, m] = i.month.split("-");
    prefix = `NA${m}${y.slice(2)}`;
  }
  const days = i.days && i.days > 0 ? i.days : 0;
  const pax = i.pax && i.pax > 0 ? i.pax : 0;
  return `${prefix}-${i.tag}-${nameToken(i.name)}-${days}D-${pax}P`;
}

const CODE_RE = /^(\d{6}|NA\d{4}|NA)-([A-Z]{1,3}\d{0,2})-([A-Za-z0-9.]+)-(\d+)D-(\d+)P$/;

export type CodeIssue = "FORMAT" | "DATE_MISMATCH" | "DAYS_MISMATCH" | "PAX_MISMATCH";

/** Kiểm tra code (chỉ cảnh báo, không chặn — dữ liệu cũ có nhiều code lệch). */
export function checkTourCode(
  code: string,
  expect?: { start?: ISODate; days?: number; pax?: number },
): CodeIssue[] {
  const m = code.trim().match(CODE_RE);
  if (!m) return ["FORMAT"];
  const issues: CodeIssue[] = [];
  if (expect?.start && /^\d{6}$/.test(m[1])) {
    const [y, mo, d] = expect.start.split("-");
    if (m[1] !== `${d}${mo}${y.slice(2)}`) issues.push("DATE_MISMATCH");
  }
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
