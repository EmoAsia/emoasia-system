import { normalizeNationality } from "./countries";
import { cityNorm as norm } from "./city";

/** Dán danh sách khách từ Google Sheets / Excel (cột cách nhau bằng Tab) hoặc mỗi dòng 1 tên. */
export interface PastedTraveller {
  name: string;
  sex?: "M" | "F";
  dob?: string;
  passportNo?: string;
  passportExpiry?: string;
  nationality?: string;
  room?: string;
  note?: string;
}
type Col = keyof PastedTraveller | "surname" | "given" | "skip";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Ngày kiểu Việt / hộ chiếu: 31/12/1990, 31-12-90, 1990-12-31, 31 Dec 1990, 31DEC1990 → YYYY-MM-DD. Năm 2 số: `future` (hạn hộ chiếu) luôn 20xx. */
export function parseLooseDate(raw: string, opts: { future?: boolean; today?: Date } = {}): string | undefined {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = s.match(/^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4}|\d{2})$/))) [d, m, y] = [+x[1], +x[2], +x[3]];
  else if ((x = s.match(/^(\d{1,2})[-/.\s]*([a-z]{3})[a-z]*[-/.,\s]*(\d{4}|\d{2})$/i))) [d, m, y] = [+x[1], MONTHS.indexOf(x[2].toLowerCase()) + 1, +x[3]];
  else return undefined;
  if (y < 100) y += opts.future || y <= (opts.today ?? new Date()).getUTCFullYear() % 100 ? 2000 : 1900;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2100 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return t.toISOString().slice(0, 10);
}

const HEADERS: [Col, RegExp][] = [
  ["surname", /^(surname|last names?|family names?|ho|ho dem|ho va ten dem|ho va dem|ho ten dem)$/],
  // "Full name (as in passport)", "Họ tên theo hộ chiếu" là cột tên, không phải số hộ chiếu
  ["name", /(full name|ho ten|ho va ten|name (as|in|on)\b)/],
  ["given", /^(given names?|first names?|ten dem va ten)$/],
  ["passportExpiry", /(expir|het han|han ho chieu|han hc|valid)/],
  ["skip", /(issue|issuing|ngay cap|noi cap|place)/],
  ["dob", /(birth|dob|ngay sinh|nam sinh)/],
  ["passportNo", /(passport|ho chieu|^hc$|^so hc|^pp)/],
  ["nationality", /(national|quoc tich|country)/],
  ["sex", /(sex|gender|gioi tinh|^gt$)/],
  ["room", /(room|phong)/],
  ["note", /(note|remark|ghi chu)/],
  ["name", /(name|ho ten|ho va ten|ten khach|^ten$|khach)/],
  ["skip", /^(stt|no|tt|so tt)$/],
];
const headerOf = (cell: string): Col | undefined => {
  const n = norm(cell);
  return n ? HEADERS.find(([, re]) => re.test(n))?.[0] : undefined;
};

const sexOf = (s: string): "M" | "F" | undefined => {
  const n = norm(s);
  if (/^(m|male|nam|mr|mstr)$/.test(n)) return "M";
  if (/^(f|female|nu|ms|mrs|miss)$/.test(n)) return "F";
  return undefined;
};
const isPassport = (s: string) => /^(?=.*\d.*\d.*\d.*\d)[A-Z0-9]{6,12}$/i.test(s.trim());
const isRoom = (s: string) => /^(r(oom)?\s*\d+.*|.*\b(dbl|twn|twin|sgl|trp|double|triple|single)\b.*)$/i.test(s.trim());

function clean(name: string): { name: string; sex?: "M" | "F" } {
  const s = name.replace(/^\s*\d+\s*[.)]\s*/, "").trim();
  const t = s.match(/^(mr|mrs|ms|miss|mstr)\b\.?\s+(.+)$/i);
  return t ? { name: t[2].trim(), sex: sexOf(t[1]) } : { name: s };
}

/** Đọc bảng dán: có dòng tiêu đề → theo tiêu đề; không có → đoán theo nội dung từng ô. `skipped` = dòng không đọc được tên. */
export function parseTravellers(text: string, today = new Date()): { rows: PastedTraveller[]; skipped: string[] } {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const rows: PastedTraveller[] = [];
  const skipped: string[] = [];
  if (!lines.length) return { rows, skipped };
  const split = (l: string) => (l.includes("\t") ? l.split("\t") : l.includes(";") ? l.split(";") : [l]).map((c) => c.trim());
  const head = split(lines[0]).map(headerOf);
  // Có cột họ mà không có cột "Given name": cột "Name" / "Tên" trơ trọi là tên riêng, ghép với họ
  if (head.includes("surname") && !head.includes("given")) {
    const i = split(lines[0]).findIndex((c, j) => head[j] === "name" && /^(name|ten)$/.test(norm(c)));
    if (i >= 0) head[i] = "given";
  }
  const known = head.filter((h) => h && h !== "skip");
  const hasHead = known.some((h) => h === "name" || h === "surname" || h === "given") && (known.length >= 2 || split(lines[0]).length === 1);
  for (const line of hasHead ? lines.slice(1) : lines) {
    const cells = split(line);
    const v: Partial<Record<Col, string>> = {};
    if (hasHead) cells.forEach((c, i) => { const k = head[i]; if (k && c) v[k] ??= c; });
    else {
      const dates: string[] = [];
      for (const c of cells) {
        if (!c || /^\d{1,3}\.?$/.test(c)) continue;
        if (parseLooseDate(c, { today })) dates.push(c);
        else if (!v.sex && sexOf(c)) v.sex = c;
        else if (!v.passportNo && isPassport(c)) v.passportNo = c;
        else if (!v.name) v.name = c;
        else if (!v.nationality && normalizeKnown(c)) v.nationality = c;
        else if (!v.room && isRoom(c)) v.room = c;
        else v.note = v.note ? `${v.note} · ${c}` : c;
      }
      // Ngày trong tương lai = hạn hộ chiếu, ngày đã qua = ngày sinh
      const now = today.toISOString().slice(0, 10);
      for (const c of dates) {
        const iso = parseLooseDate(c, { today })!;
        if (iso > now) v.passportExpiry ??= c; else if (!v.dob) v.dob = c; else v.passportExpiry ??= c;
      }
    }
    const { name, sex } = clean(v.name ?? [v.surname, v.given].filter(Boolean).join(" "));
    if (name.length < 2 || !/\p{L}/u.test(name)) { skipped.push(line.replace(/\t/g, " ").slice(0, 60)); continue; }
    const notes = [v.note];
    const dob = v.dob ? parseLooseDate(v.dob, { today }) : undefined;
    const exp = v.passportExpiry ? parseLooseDate(v.passportExpiry, { today, future: true }) : undefined;
    // Ô không đọc được không bỏ im lặng: chuyển vào ghi chú
    if (v.dob && !dob) notes.push(`Ngày sinh: ${v.dob}`);
    if (v.passportExpiry && !exp) notes.push(`Hạn HC: ${v.passportExpiry}`);
    const nat = v.nationality ? normalizeKnown(v.nationality) : undefined;
    if (v.nationality && !nat) notes.push(`Quốc tịch: ${v.nationality}`);
    rows.push({
      name: name.toUpperCase(), sex: (v.sex ? sexOf(v.sex) : undefined) ?? sex, dob, passportNo: v.passportNo?.replace(/\s/g, "").toUpperCase(), passportExpiry: exp,
      nationality: nat, room: v.room, note: notes.filter(Boolean).join(" · ") || undefined,
    });
  }
  return { rows, skipped };
}

function normalizeKnown(s: string): string | undefined {
  return normalizeNationality(s);
}

/** Khách đã có trong danh sách: trùng số hộ chiếu, hoặc trùng tên khi một bên chưa có hộ chiếu */
export const samePerson = (a: Pick<PastedTraveller, "name" | "passportNo">, b: { name: string; passportNo?: string }) =>
  a.passportNo && b.passportNo ? a.passportNo === b.passportNo.replace(/\s/g, "").toUpperCase() : norm(a.name) === norm(b.name);
