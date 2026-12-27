import { normalizeNationality } from "./countries";
import { cityNorm as norm } from "./city";

/** Dán danh sách khách từ Google Sheets / Excel (cột cách nhau bằng Tab) hoặc mỗi dòng 1 tên. */
export interface PastedTraveller {
  name: string;
  sex?: "M" | "F";
  dob?: string;
  passportNo?: string;
  passportIssued?: string;
  passportExpiry?: string;
  nationality?: string;
  room?: string;
  note?: string;
}
type Col = keyof PastedTraveller | "surname" | "given" | "skip";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Ngày viết toàn số, năm ở cuối: 03/04/1980 — không tự nói được đâu là ngày, đâu là tháng */
const NUM_DATE = /^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4}|\d{2})$/;
/** Thứ tự ngày / tháng của một cột ngày */
export type DateOrder = "DMY" | "MDY";

/** Ngày kiểu Việt / hộ chiếu: 31/12/1990, 31-12-90, 1990-12-31, 31 Dec 1990, 31DEC1990 → YYYY-MM-DD. Năm 2 số: `future` (hạn hộ chiếu) luôn 20xx. */
export function parseLooseDate(raw: string, opts: { future?: boolean; today?: Date; order?: DateOrder } = {}): string | undefined {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = s.match(NUM_DATE))) [d, m, y] = opts.order === "MDY" ? [+x[2], +x[1], +x[3]] : [+x[1], +x[2], +x[3]];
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
  ["passportIssued", /(date of issue|issued? date|issued on|^issued?$|ngay cap)/],
  ["skip", /(issue|issuing|noi cap|place)/],
  ["dob", /(birth|dob|ngay sinh|nam sinh|sinh nhat)/],
  ["passportNo", /(passport|ho chieu|^hc$|^so hc|^pp)/],
  ["nationality", /(national|quoc tich|quoc gia|country)/],
  ["sex", /(sex|gender|gioi tinh|^gt$|^title$|^danh xung$|^mr ms( mrs)?$)/],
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
  // "SMITH/JOHN" kiểu vé máy bay
  const s = name.replace(/^\s*\d+\s*[.)]\s*/, "").replace(/\s*\/\s*/g, " ").trim();
  const t = s.match(/^(mr|mrs|ms|miss|mstr)\b\.?\s+(.+)$/i);
  return t ? { name: t[2].trim(), sex: sexOf(t[1]) } : { name: s };
}

/** Số người ở được theo tên phòng: ô Phòng gộp trên sheet chỉ có chữ ở dòng đầu, điền xuống không quá số này */
const roomCap = (room: string) => (/\b(sgl|single|don)\b/.test(norm(room)) ? 1 : /\b(trp|triple|ba)\b/.test(norm(room)) ? 3 : /\b(quad|family)\b/.test(norm(room)) ? 4 : 2);

/** Thứ tự ngày / tháng của cột, suy từ các ô: có ô chỉ hợp lệ theo một kiểu thì cả cột theo kiểu đó. "?" = chưa rõ */
function columnOrder(cells: string[]): DateOrder | "?" | undefined {
  const xs = cells.flatMap((c) => { const x = c.match(NUM_DATE); return x ? [[+x[1], +x[2]]] : []; }).filter(([a, b]) => a !== b);
  if (!xs.length) return undefined;
  const dmy = xs.some(([a]) => a > 12), mdy = xs.some(([, b]) => b > 12);
  return dmy === mdy ? "?" : dmy ? "DMY" : "MDY";
}

/**
 * Đọc bảng dán: có dòng tiêu đề → theo tiêu đề; không có → đoán theo nội dung từng ô. `skipped` = dòng không đọc được tên.
 * `unclear` = có cột ngày đọc được theo cả hai kiểu (03/04/1980): người dán chọn `order`. `badDates` = ô ngày không đọc được.
 */
export function parseTravellers(text: string, today = new Date(), order?: DateOrder): { rows: PastedTraveller[]; skipped: string[]; order: DateOrder; unclear: boolean; badDates: number } {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const rows: PastedTraveller[] = [];
  const skipped: string[] = [];
  if (!lines.length) return { rows, skipped, order: "DMY", unclear: false, badDates: 0 };
  // Dấu phẩy chỉ là dấu ngăn cột khi dòng có ngày hoặc số hộ chiếu ("SMITH, JOHN" là một tên)
  const comma = lines.some((l) => !/[\t;]/.test(l) && l.split(",").length >= 3 && l.split(",").some((c) => NUM_DATE.test(c.trim()) || parseLooseDate(c) || isPassport(c)));
  const split = (l: string) => (l.includes("\t") ? l.split("\t") : l.includes(";") ? l.split(";") : comma && l.split(",").length >= 3 ? l.split(",") : [l]).map((c) => c.trim());
  const head = split(lines[0]).map(headerOf);
  // Có cột họ mà không có cột "Given name": cột "Name" / "Tên" trơ trọi là tên riêng, ghép với họ
  if (head.includes("surname") && !head.includes("given")) {
    const i = split(lines[0]).findIndex((c, j) => head[j] === "name" && /^(name|ten)$/.test(norm(c)));
    if (i >= 0) head[i] = "given";
  }
  const known = head.filter((h) => h && h !== "skip");
  const hasHead = known.some((h) => h === "name" || h === "surname" || h === "given") && (known.length >= 2 || split(lines[0]).length === 1);
  const body = (hasHead ? lines.slice(1) : lines).map((line) => ({ line, cells: split(line) }));
  // Cả bảng một người gõ: cột chưa rõ theo cột đã rõ, không cột nào rõ thì theo người dán chọn (mặc định ngày / tháng)
  const width = Math.max(...body.map((x) => x.cells.length), 0);
  const seen = Array.from({ length: width }, (_, i) => columnOrder(body.map((x) => x.cells[i] ?? "")));
  const sure = [...new Set(seen.filter((x): x is DateOrder => x === "DMY" || x === "MDY"))];
  const unclear = seen.includes("?") && sure.length !== 1;
  const base = order && unclear ? order : sure.length === 1 ? sure[0] : "DMY";
  const orderAt = (i: number): DateOrder => { const x = seen[i]; return x === "DMY" || x === "MDY" ? x : base; };
  let room: { name: string; left: number } | undefined, badDates = 0;
  for (const { line, cells } of body) {
    /** Ngày đọc theo thứ tự của cột chứa nó */
    const readDate = (raw: string, future?: boolean) => parseLooseDate(raw, { today, future, order: orderAt(cells.indexOf(raw)) });
    const v: Partial<Record<Col, string>> = {};
    if (hasHead) cells.forEach((c, i) => { const k = head[i]; if (k && c) v[k] ??= c; });
    else {
      const dates: string[] = [];
      for (const c of cells) {
        if (!c || /^\d{1,3}\.?$/.test(c)) continue;
        if (readDate(c)) dates.push(c);
        else if (!v.sex && sexOf(c)) v.sex = c;
        else if (!v.passportNo && isPassport(c)) v.passportNo = c;
        else if (!v.name) v.name = c;
        else if (!v.nationality && normalizeKnown(c)) v.nationality = c;
        else if (!v.room && isRoom(c)) v.room = c;
        else v.note = v.note ? `${v.note} · ${c}` : c;
      }
      // Ngày trong tương lai = hạn hộ chiếu, ngày đã qua = ngày sinh
      const now = today.toISOString().slice(0, 10);
      const past = dates.filter((c) => readDate(c)! <= now).sort((a, b) => readDate(a)!.localeCompare(readDate(b)!));
      // Hai ngày đã qua + một ngày tương lai: ngày sinh, ngày cấp, ngày hết hạn
      if (past.length === 2 && dates.length === 3) [v.dob, v.passportIssued] = past;
      for (const c of dates) {
        const iso = readDate(c)!;
        if (c === v.passportIssued) continue;
        if (iso > now) v.passportExpiry ??= c; else if (!v.dob) v.dob = c; else if (c !== v.dob) v.passportExpiry ??= c;
      }
    }
    const { name, sex } = clean(v.name ?? [v.surname, v.given].filter(Boolean).join(" "));
    if (name.length < 2 || !/\p{L}/u.test(name)) { skipped.push(line.replace(/\t/g, " ").slice(0, 60)); continue; }
    const notes = [v.note];
    const dob = v.dob ? readDate(v.dob) : undefined;
    const issued = v.passportIssued ? readDate(v.passportIssued) : undefined;
    const exp = v.passportExpiry ? readDate(v.passportExpiry, true) : undefined;
    badDates += Number(!!v.dob && !dob) + Number(!!v.passportIssued && !issued) + Number(!!v.passportExpiry && !exp);
    // Ô phòng gộp: dòng dưới trống → cùng phòng với dòng trên, tới khi phòng đủ người
    if (v.room) room = { name: v.room, left: v.room === room?.name ? room.left - 1 : roomCap(v.room) - 1 };
    else if (hasHead && head.includes("room") && room && room.left > 0) { v.room = room.name; room.left--; }
    // Ô không đọc được không bỏ im lặng: chuyển vào ghi chú
    if (v.dob && !dob) notes.push(`Ngày sinh: ${v.dob}`);
    if (v.passportIssued && !issued) notes.push(`Ngày cấp HC: ${v.passportIssued}`);
    if (v.passportExpiry && !exp) notes.push(`Hạn HC: ${v.passportExpiry}`);
    const nat = v.nationality ? normalizeKnown(v.nationality) : undefined;
    if (v.nationality && !nat) notes.push(`Quốc tịch: ${v.nationality}`);
    rows.push({
      name: name.toUpperCase(), sex: (v.sex ? sexOf(v.sex) : undefined) ?? sex, dob, passportNo: v.passportNo?.replace(/\s/g, "").toUpperCase(), passportIssued: issued, passportExpiry: exp,
      nationality: nat, room: v.room, note: notes.filter(Boolean).join(" · ") || undefined,
    });
  }
  return { rows, skipped, order: base, unclear, badDates };
}

function normalizeKnown(s: string): string | undefined {
  return normalizeNationality(s);
}

/** Khách đã có trong danh sách: trùng số hộ chiếu, hoặc trùng tên khi một bên chưa có hộ chiếu */
export const samePerson = (a: Pick<PastedTraveller, "name" | "passportNo">, b: { name: string; passportNo?: string }) =>
  a.passportNo && b.passportNo ? a.passportNo === b.passportNo.replace(/\s/g, "").toUpperCase() : norm(a.name) === norm(b.name);
