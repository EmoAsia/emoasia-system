/**
 * Danh bạ guide từ CSV tab GUIDE của file điều hành: CHỈ tên, SĐT, ngôn ngữ, đánh giá, miền — bỏ CCCD / ngày sinh / địa chỉ / STK.
 * Hàm thuần (nhận bảng string[][]) để test được. Xem docs/IMPORT-NCC.md.
 */
import type { Region } from "../domain/catalog";

export const GUIDE_IMPORT_TAG = "SHEET-NCC";

export interface GuideIssue { level: "warn" | "info"; line: number; message: string }

const clean = (s: string | undefined) => (s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface ParsedGuide {
  line: number;
  name: string;
  phone?: string;
  /** Số điện thoại đầu tiên, chỉ chữ số (để so trùng) */
  phoneKey?: string;
  languages?: string;
  region: Region;
  note?: string;
}

/** Ô có dấu hiệu thông tin cá nhân (CCCD, ngày sinh, địa chỉ, số tài khoản, số thẻ HDV) → không nhập */
export function looksPersonal(s: string): boolean {
  const p = plain(s);
  return /\b\d{9,12}\b/.test(s.replace(/[ .]/g, "")) && /cccd|cmnd|dob|so the|que quan|thuong tru|dia chi|stk|so tk|ngan hang|ma so/.test(p)
    || /cccd|cmnd|\bdob\b|que quan|thuong tru|\bstk\b|so tk/.test(p)
    || /\b0\d{11}\b/.test(s.replace(/\s/g, ""));
}

const PHONE_RE = /(\+?84|0)?\s*\d(?:[\s.]?\d){7,10}/g;

function phones(s: string): string[] {
  return (s.match(PHONE_RE) ?? []).map((x) => x.replace(/\D/g, "")).map((x) => (x.startsWith("84") && x.length >= 11 ? `0${x.slice(2)}` : x.length === 9 && !x.startsWith("0") ? `0${x}` : x)).filter((x) => x.length >= 9 && x.length <= 11);
}

const LANG: [RegExp, string][] = [
  [/^e(l|lg|ng|nglish)?$|english|tieng anh/, "English"], [/french|phap/, "French"], [/spain|spanish|tay ban nha/, "Spanish"],
  [/trung|chinese/, "Chinese"], [/japan|nhat/, "Japanese"], [/indo/, "Indonesian"], [/malay/, "Malay"], [/german|duc/, "German"], [/korea|han quoc/, "Korean"], [/thai/, "Thai"],
];

function languages(s: string): string | undefined {
  const parts = clean(s).split(/[,+/;]|\s-\s/).map((x) => plain(x)).filter(Boolean);
  const out = new Set<string>();
  for (const p of parts) {
    for (const w of p.split(" ")) {
      const hit = LANG.find(([re]) => re.test(w) || re.test(p));
      if (hit) out.add(hit[1]);
    }
    if (/cycling/.test(p)) out.add("cycling");
  }
  return out.size ? [...out].join(", ") : clean(s) || undefined;
}

/**
 * Tab GUIDE có 3 khối cột cạnh nhau (Miền Bắc / Trung / Nam), mỗi khối: STT, TÊN, SĐT, NGÔN NGỮ, ĐÁNH GIÁ, [THÔNG TIN cá nhân].
 * Cột "THÔNG TIN" (CCCD, DOB, địa chỉ, STK) KHÔNG đọc.
 */
export function parseGuides(rows: string[][]): { items: ParsedGuide[]; issues: GuideIssue[]; strippedPersonal: number } {
  const issues: GuideIssue[] = [];
  const items: ParsedGuide[] = [];
  let strippedPersonal = 0;
  const h = rows.findIndex((r) => r.filter((c) => plain(c) === "ten").length >= 1);
  if (h < 0) return { items, issues: [{ level: "warn", line: 1, message: "Không thấy dòng tiêu đề (TÊN / SĐT)" }], strippedPersonal };
  const head = rows[h].map(plain);
  const nameCols = head.map((x, i) => (x === "ten" ? i : -1)).filter((i) => i >= 0);
  // Miền theo dòng tiêu đề miền (MIỀN BẮC / TRUNG / NAM) ngay dưới, mặc định theo thứ tự khối
  const regionRow = rows[h + 1] ?? [];
  const order: Region[] = ["NORTH", "CENTRAL", "SOUTH"];
  const blocks = nameCols.map((c, k) => {
    const label = plain(regionRow[c] ?? "");
    const region: Region = /bac/.test(label) ? "NORTH" : /trung/.test(label) ? "CENTRAL" : /nam/.test(label) ? "SOUTH" : order[k] ?? "NORTH";
    return { c, region };
  });
  const seen = new Map<string, number>();
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    for (const { c, region } of blocks) {
      let name = clean(r[c]).split("\n").map((x) => x.trim()).filter(Boolean).join(" / ");
      if (!name || /^mien /.test(plain(name))) continue;
      let phoneCell = clean(r[c + 1]);
      const lang = clean(r[c + 2]);
      let rating = clean(r[c + 3]);
      // Tên kèm số điện thoại ("Lan Anh Hoang 0984272422")
      const inName = phones(name);
      if (!phoneCell && inName.length) {
        phoneCell = inName.join(" / ");
        name = clean(name.replace(PHONE_RE, ""));
      }
      if (rating && looksPersonal(rating)) {
        rating = "";
        strippedPersonal++;
      }
      // Cột THÔNG TIN (c+4) luôn bỏ — trừ khi ô chỉ là số điện thoại (SĐT ghi lệch cột)
      const info = clean(r[c + 4]);
      if (info && !phoneCell && /^[\d\s./+-]+$/.test(info) && phones(info).length) phoneCell = info;
      else if (info) strippedPersonal++;
      const ps = phones(phoneCell);
      const phoneKey = ps[0]?.slice(-9);
      const key = phoneKey ? `p:${phoneKey}` : `n:${plain(name)}`;
      if (seen.has(key)) {
        issues.push({ level: "info", line, message: `Trùng "${name}" (${phoneKey ? "cùng SĐT" : "cùng tên"}) với dòng ${seen.get(key)} — bỏ` });
        continue;
      }
      seen.set(key, line);
      if (!ps.length) issues.push({ level: "info", line, message: `"${name}" không có SĐT` });
      items.push({
        line, name, region,
        phone: ps.length ? ps.join(" / ") : undefined,
        phoneKey,
        languages: languages(lang),
        note: rating || undefined,
      });
    }
  }
  return { items, issues, strippedPersonal };
}

// ---------------- Kế hoạch nhập ----------------

export interface ExistingGuide { id: string; name: string; phone?: string; importTag?: string }
export interface GuidePlan {
  insert: ParsedGuide[];
  update: (ParsedGuide & { id: string })[];
  /** Đã có trong danh bạ do nhập tay → giữ nguyên */
  keepManual: ParsedGuide[];
  deactivate: string[];
  issues: GuideIssue[];
  strippedPersonal: number;
}

export function buildGuidePlan(rows: string[][], existing: ExistingGuide[]): GuidePlan {
  const { items, issues, strippedPersonal } = parseGuides(rows);
  const plan: GuidePlan = { insert: [], update: [], keepManual: [], deactivate: [], issues, strippedPersonal };
  const key = (phone: string | undefined, name: string) => { const p = phone ? phones(phone)[0]?.slice(-9) : undefined; return p ? `p:${p}` : `n:${plain(name)}`; };
  const ex = new Map(existing.map((g) => [key(g.phone, g.name), g]));
  const used = new Set<string>();
  for (const it of items) {
    const e = ex.get(it.phoneKey ? `p:${it.phoneKey}` : `n:${plain(it.name)}`);
    if (!e) plan.insert.push(it);
    else if (e.importTag === GUIDE_IMPORT_TAG) {
      plan.update.push({ ...it, id: e.id });
      used.add(e.id);
    } else plan.keepManual.push(it);
  }
  // File không đọc được dòng nào (sai tab, thiếu tiêu đề) → không coi là đã bỏ hết guide cũ
  if (items.length) plan.deactivate = existing.filter((g) => g.importTag === GUIDE_IMPORT_TAG && !used.has(g.id)).map((g) => g.id);
  return plan;
}
