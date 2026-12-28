import { cityNorm as norm } from "./city";
import { nameToken } from "./code";
import { normalizeNationality } from "./countries";

/**
 * Đọc hộ chiếu (docs/PASSPORT.md): AI chép chữ trên ảnh, phần này kiểm lại bằng code.
 * Hai dòng MRZ cuối trang có chữ số kiểm tra cho số hộ chiếu, ngày sinh, ngày hết hạn; tên thì không → so tên in với tên trong MRZ.
 */

/** AI chép nguyên từ 1 trang hộ chiếu; không đọc được → null */
export interface RawPassport {
  surname: string | null;
  givenNames: string | null;
  /** Ô Middle name in riêng (hộ chiếu Philippines); hộ chiếu không có ô này → null */
  middleName: string | null;
  sex: "M" | "F" | "X" | null;
  dob: string | null;
  passportNo: string | null;
  /** Ngày cấp: không có trong MRZ */
  passportIssued: string | null;
  passportExpiry: string | null;
  nationality: string | null;
  mrzLine1: string | null;
  mrzLine2: string | null;
}

export type PassportField = "name" | "sex" | "dob" | "passportNo" | "passportIssued" | "passportExpiry" | "nationality";

export interface ScannedPassport {
  name: string;
  sex?: "M" | "F";
  dob?: string;
  passportNo?: string;
  passportIssued?: string;
  passportExpiry?: string;
  nationality?: string;
  /** Ô cần người xem lại → lý do */
  issues: Partial<Record<PassportField, string>>;
}

/** Chữ số kiểm tra ICAO 9303: trọng số 7-3-1, A=10 … Z=35, `<` = 0 */
export function mrzDigit(s: string): string {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const v = c === "<" ? 0 : c >= "0" && c <= "9" ? Number(c) : c >= "A" && c <= "Z" ? c.charCodeAt(0) - 55 : NaN;
    sum += v * w[i % 3];
  }
  return Number.isNaN(sum) ? "?" : String(sum % 10);
}

const realDate = (iso: string) => {
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso;
};
const isoOf = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && realDate(s) ? s : undefined);
/** YYMMDD: hạn hộ chiếu luôn 20xx; ngày sinh không ở tương lai */
function mrzDate(s: string, future: boolean, today: string): string | undefined {
  if (!/^\d{6}$/.test(s)) return undefined;
  const tail = `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`;
  const iso = future || `20${tail}` <= today ? `20${tail}` : `19${tail}`;
  return realDate(iso) ? iso : undefined;
}

export interface Mrz {
  name: string;
  /** Tên dài bị cắt cho vừa 44 ký tự */
  cut: boolean;
  sex?: "M" | "F";
  /** undefined = chữ số kiểm tra không khớp */
  passportNo?: string;
  dob?: string;
  passportExpiry?: string;
}

/** MRZ hộ chiếu (TD3: 2 dòng × 44). Sai dạng → undefined */
export function parseMrz(line1: string | null, line2: string | null, today: string): Mrz | undefined {
  const clean = (s: string | null) => (s ?? "").toUpperCase().replace(/«/g, "<<").replace(/\s/g, "");
  const a = clean(line1), b = clean(line2);
  if (!/^P[A-Z<][A-Z<]{42}$/.test(a) || !/^[A-Z0-9<]{44}$/.test(b)) return undefined;
  const ok = (from: number, to: number) => mrzDigit(b.slice(from, to)) === b[to];
  return {
    name: a.slice(5).replace(/<+/g, " ").trim(),
    cut: a[43] !== "<",
    sex: b[20] === "M" || b[20] === "F" ? b[20] : undefined,
    passportNo: ok(0, 9) ? b.slice(0, 9).replace(/<+$/, "") || undefined : undefined,
    dob: ok(13, 19) ? mrzDate(b.slice(13, 19), false, today) : undefined,
    passportExpiry: ok(21, 27) ? mrzDate(b.slice(21, 27), true, today) : undefined,
  };
}

const letters = (s: string) => norm(s).replace(/ /g, "");
/** MRZ không có dấu: Ü viết U hoặc UE, Ø viết O hoặc OE… */
const spellings = (s: string) => [
  letters(s.replace(/ß/g, "ss").replace(/ø/gi, "o").replace(/æ/gi, "ae").replace(/ł/gi, "l")),
  letters(s.normalize("NFC").replace(/ß/g, "ss").replace(/ä|æ/gi, "ae").replace(/ö|ø/gi, "oe").replace(/ü/gi, "ue").replace(/å/gi, "aa").replace(/ł/gi, "l")),
];
const sameName = (printed: string, m: Mrz) => {
  const x = letters(m.name);
  return spellings(printed).some((p) => p === x || (m.cut && p.startsWith(x)));
};

const NO_MRZ = "Không đọc được mã MRZ";

/** Kiểm bản AI chép: lấy số đã qua chữ số kiểm tra, đánh dấu ô cần xem lại. Không có tên lẫn số hộ chiếu → undefined */
export function reviewPassport(raw: RawPassport, today: string): ScannedPassport | undefined {
  const m = parseMrz(raw.mrzLine1, raw.mrzLine2, today);
  const tidy = (s: string | null) => s?.replace(/\s+/g, " ").trim().toUpperCase() ?? "";
  const given = tidy(raw.givenNames), middle = tidy(raw.middleName);
  const base = [tidy(raw.surname), given].filter(Boolean).join(" ");
  // AI chép middle name vào cả hai ô thì không ghi hai lần
  const printed = !middle || given === middle || given.endsWith(` ${middle}`) ? base : `${base} ${middle}`.trim();
  const issues: ScannedPassport["issues"] = {};
  const name = printed || m?.name || "";
  if (!name) issues.name = "Không đọc được";
  else if (!m) issues.name = NO_MRZ;
  // Middle name in riêng có thể không nằm trong MRZ: khớp khi có hoặc không có nó đều được
  else if (!printed || !(sameName(printed, m) || sameName(base, m))) issues.name = `Mã MRZ ghi ${m.name || "trống"}`;

  /** Ô có chữ số kiểm tra: MRZ đúng thì lấy MRZ, chữ in khác thì báo */
  const checked = (k: "passportNo" | "dob" | "passportExpiry", print: string | undefined): string | undefined => {
    const good = m?.[k];
    if (good) {
      if (print && print !== good) issues[k] = `Chữ in đọc ra ${k === "passportNo" ? print : print.split("-").reverse().join("/")}`;
      return good;
    }
    issues[k] = !print ? "Không đọc được" : m ? "Không khớp chữ số kiểm tra MRZ" : NO_MRZ;
    return print;
  };
  const passportNo = checked("passportNo", raw.passportNo?.toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined);
  if (!name && !passportNo) return undefined;
  const dob = checked("dob", isoOf(raw.dob));
  const passportExpiry = checked("passportExpiry", isoOf(raw.passportExpiry));
  if (dob && dob > today) issues.dob = "Ngày sinh ở tương lai";
  // Ngày cấp không có trong MRZ: chỉ bắt được khi vô lý so với các ngày khác
  const passportIssued = isoOf(raw.passportIssued);
  if (!passportIssued) issues.passportIssued = "Không đọc được";
  else if (passportIssued > today) issues.passportIssued = "Ngày cấp ở tương lai";
  else if ((dob && passportIssued < dob) || (passportExpiry && passportIssued >= passportExpiry)) issues.passportIssued = "Không khớp ngày sinh / ngày hết hạn";
  const seen = raw.sex === "M" || raw.sex === "F" ? raw.sex : undefined;
  const sex = seen ?? m?.sex;
  if (!sex) issues.sex = "Không đọc được";
  else if (m?.sex && m.sex !== sex) issues.sex = "Khác mã MRZ";
  const nationality = normalizeNationality(raw.nationality);
  if (!nationality) issues.nationality = raw.nationality ? `Chưa nhận ra "${raw.nationality}"` : "Không đọc được";
  return { name, sex, dob, passportNo, passportIssued, passportExpiry, nationality, issues };
}

type Known = { id: string; name: string; dob?: string; passportNo?: string };
const cleanNo = (s?: string) => s?.replace(/\s/g, "").toUpperCase();

/**
 * Khách đã có trong đoàn ứng với hộ chiếu: trùng số; hoặc trùng tên không kể thứ tự ("Emma Carter" ↔ "CARTER EMMA JANE",
 * ít nhất 2 chữ) khi khách đó chưa có hộ chiếu hoặc cùng ngày sinh. Nhiều người khớp → không chọn bừa.
 */
export function matchTraveller<T extends Known>(p: Pick<ScannedPassport, "name" | "passportNo" | "dob">, known: T[]): T | undefined {
  const byNo = p.passportNo ? known.find((t) => cleanNo(t.passportNo) === p.passportNo) : undefined;
  if (byNo) return byNo;
  const words = norm(p.name).split(" ").filter(Boolean);
  const hits = known.filter((t) => {
    if (t.passportNo?.trim() && !(p.dob && t.dob === p.dob)) return false;
    const w = norm(t.name).split(" ").filter(Boolean);
    if (w.join(" ") === words.join(" ")) return true;
    return Math.min(w.length, words.length) >= 2 && (w.every((x) => words.includes(x)) || words.every((x) => w.includes(x)));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** Vì sao một hộ chiếu không được tự lưu */
export type FillReason = "unclear" | "expired" | "maybeSame" | "otherPassport" | "full";
export type FillPlan<R> = { row: R; travellerId?: string } | { row: R; why: FillReason };

/**
 * Tự lưu hộ chiếu không qua người xem (thao tác MCP `fill_passports`): chỉ nhận bản không có ô nào phải xem lại và chắc chắn là ai.
 * Thêm khách mới khi đoàn còn thiếu người và không có khách nào chưa có hộ chiếu trùng một chữ trong tên (có thể là cùng người, vd. "Emma").
 */
export function planFill<R extends ScannedPassport>(rows: R[], known: Known[], trip: { pax: number; startDate: string }): FillPlan<R>[] {
  const list = known.map((t) => ({ ...t })), used = new Set<string>();
  return rows.map((row) => {
    if (Object.keys(row.issues).length || !row.passportNo) return { row, why: "unclear" };
    // Khách hay gửi kèm hộ chiếu cũ
    if (!row.passportExpiry || row.passportExpiry < trip.startDate) return { row, why: "expired" };
    const hit = matchTraveller(row, list);
    if (hit) {
      const old = cleanNo(hit.passportNo);
      // Cùng người nhưng số khác: hộ chiếu mới, hoặc một trong hai bản sai
      if ((old && old !== row.passportNo) || (used.has(hit.id) && old !== row.passportNo)) return { row, why: "otherPassport" };
      used.add(hit.id);
      hit.passportNo = row.passportNo;
      hit.dob = row.dob;
      return { row, travellerId: hit.id };
    }
    const words = norm(row.name).split(" ").filter((w) => w.length > 1);
    if (list.some((t) => !t.passportNo?.trim() && norm(t.name).split(" ").some((w) => words.includes(w)))) return { row, why: "maybeSame" };
    if (list.length >= trip.pax) return { row, why: "full" };
    list.push({ id: `new-${list.length}`, name: row.name, dob: row.dob, passportNo: row.passportNo });
    return { row };
  });
}

/** Tên thư mục có chứa code tour (đứng riêng, không dính chữ số khác) */
export function folderHasRef(folder: string, refs: string[]): boolean {
  return refs.some((r) => {
    const x = r.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return !!x && new RegExp(`(^|[^A-Za-z0-9])${x}($|[^A-Za-z0-9])`, "i").test(folder);
  });
}

/** Tour đang mở (theo code tour, không theo số booking) + cách nhận ra thư mục của booking khác (đã huỷ cũng tính) */
export function tourRefs<T extends { id: string; code: string }>(b: T, all: T[]) {
  const others = all.filter((x) => x.id !== b.id).map((x) => x.code?.trim()).filter((x) => !!x);
  return {
    refs: [b.code],
    isOther: (name: string) => { const up = name.toUpperCase(); return folderHasRef(name, others.filter((x) => up.includes(x.toUpperCase()))); },
  };
}

/** Các phần của code tour dùng để tìm thư mục đặt tên gần giống */
export interface TourParts { names: string[]; tag?: string; start: string; days?: number; pax?: number }

/** Từ booking: tên + mã sales lấy trong code tour, code không đúng khuôn thì theo tên khách */
export function tourParts(b: { code: string; customerName: string; startDate: string }): TourParts {
  const m = b.code.trim().toUpperCase().match(/^(?:\d{6}|NA\d{4}|NA)-([A-Z]{1,3}\d{0,2})-([A-Z0-9.]+)-(\d+)D-(\d+)P$/);
  const names = [...new Set([m?.[2], nameToken(b.customerName)])].filter((x): x is string => !!x && x.length >= 2 && x !== "GUEST");
  return { names, tag: m?.[1], start: b.startDate, days: m ? Number(m[3]) : undefined, pax: m ? Number(m[4]) : undefined };
}

/** Ngày trong tên thư mục: DDMMYY, hoặc NA + MMYY (lấy giữa tháng) */
function folderDate(up: string): string | undefined {
  const d = up.match(/(?:^|\D)(\d{2})(\d{2})(\d{2})(?!\d)/);
  const m = d ? undefined : up.match(/NA(\d{2})(\d{2})(?!\d)/);
  const iso = d ? `20${d[3]}-${d[2]}-${d[1]}` : m ? `20${m[2]}-${m[1]}-15` : undefined;
  return iso && realDate(iso) ? iso : undefined;
}

/**
 * Điểm giống của tên thư mục với tour, 0 = không có tên khách. Thư mục thật trên Drive có hai kiểu: `101226-S5-ALICE-6D-8P` và viết liền
 * `300327S5ALICE`, nên dò từng phần của tour trong tên chứ không tách tên theo dấu gạch.
 * Tên khách bắt buộc có; mã sales 2, ngày đi tối đa 2 (giảm dần, quá 60 ngày = 0), số ngày / số khách mỗi thứ 0,5.
 */
export function folderScore(folder: string, t: TourParts): number {
  const up = folder.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "D").toUpperCase();
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Trước tên là đầu chuỗi, dấu, số, hoặc mã sales viết liền không có số ("AN")
  if (!t.names.some((n) => new RegExp(`(^|[^A-Z]${t.tag ? `|${esc(t.tag)}` : ""})${esc(n)}($|[^A-Z])`).test(up))) return 0;
  let score = 1;
  if (t.tag && new RegExp(`(^|[^A-Z])${esc(t.tag)}(?!\\d)`).test(up)) score += 2;
  const d = folderDate(up);
  if (d) score += 2 * Math.max(0, 1 - Math.abs(Date.parse(d) - Date.parse(t.start)) / (60 * 86_400_000));
  if (t.days && new RegExp(`(^|\\D)${t.days}D(?![A-Z0-9])`).test(up)) score += 0.5;
  if (t.pax && new RegExp(`(^|\\D)${t.pax}P(?![A-Z0-9])`).test(up)) score += 0.5;
  return score;
}

/** Link / ID thư mục Drive → ID */
export function driveFolderId(link: string): string | undefined {
  const s = link.trim();
  return s.match(/\/folders\/([\w-]{10,})/)?.[1] ?? s.match(/[?&]id=([\w-]{10,})/)?.[1] ?? (/^[\w-]{15,}$/.test(s) ? s : undefined);
}

/** Tên thư mục / file nhắc tới hộ chiếu */
export const looksPassport = (name: string) => /\b(passports?|ho chieu|hc|pp)\b/.test(norm(name));
