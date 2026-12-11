/**
 * Đọc CSV xuất từ Google Sheets + chuẩn hoá giá trị kiểu Việt Nam.
 * Hàm thuần — không đọc DB — để test được.
 */
import type { ISODate } from "../domain/types";

/** CSV theo RFC 4180: dấu phẩy, ngoặc kép, xuống dòng trong ô */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const norm = (h: string) => h.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Bảng có tiêu đề (chữ CSV hoặc bảng đã đọc từ .xlsx): tìm dòng tiêu đề (dòng đầu có đủ các cột bắt buộc — sheet hay có dòng tổng phía trên),
 * trả về các dòng dữ liệu dạng { tên cột: giá trị } kèm số dòng trên sheet (để báo lỗi).
 */
export function readTable(src: string | string[][], required: string[]): { rows: { line: number; get: (col: string) => string }[]; missing: string[] } {
  const all = typeof src === "string" ? parseCsv(src) : src;
  const req = required.map(norm);
  const hi = all.findIndex((r) => {
    const cols = new Set(r.map(norm));
    return req.every((c) => cols.has(c));
  });
  if (hi < 0) {
    const first = new Set((all[0] ?? []).map(norm));
    return { rows: [], missing: required.filter((c) => !first.has(norm(c))) };
  }
  const header = all[hi].map(norm);
  const idx = new Map<string, number>();
  header.forEach((h, i) => {
    if (h && !idx.has(h)) idx.set(h, i);
  });
  const rows = all
    .slice(hi + 1)
    .map((r, k) => ({ line: hi + 2 + k, r }))
    .filter(({ r }) => r.some((c) => c.trim() !== ""))
    .map(({ line, r }) => ({
      line,
      get: (col: string) => {
        const i = idx.get(norm(col));
        return i === undefined ? "" : (r[i] ?? "").trim();
      },
    }));
  return { rows, missing: [] };
}

/**
 * Số tiền kiểu VN: "12.981.500.655", "4.830.000,00", "457 USD", "1,234.5" (kiểu Mỹ), "−", "".
 * Trả về null nếu không đọc được.
 */
export function parseMoney(v: string): number | null {
  const s = v.replace(/\s/g, "").replace(/[₫đ]|VND|VNĐ/gi, "").replace("−", "-");
  if (!s || s === "-") return 0;
  if (!/^-?[\d.,]+$/.test(s)) return null;
  let t = s;
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  if (dots && commas) {
    // Ký tự xuất hiện sau cùng là dấu thập phân
    t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (commas) {
    // "4830000,00" (thập phân) hoặc "1,234,567" (phân cách nghìn)
    t = commas === 1 && /,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.replace(/,/g, "");
  } else if (dots) {
    t = dots === 1 && /\.\d{1,2}$/.test(t) ? t : t.replace(/\./g, "");
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Số nguyên đầu tiên: "20-25" → 20, "4 pax" → 4 */
export function parseIntLoose(v: string): number | undefined {
  const m = v.match(/\d+/);
  return m ? Number(m[0]) : undefined;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Ngày: "dd/mm/yyyy" (cả d/m/yy), "yyyy-mm-dd", số serial Google Sheets (46217).
 * Chuỗi tự do ("dec", "Feb or March") → null (không phải ngày).
 */
export function parseDate(v: string): ISODate | null {
  const s = v.trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/);
  if (mt) {
    d = Number(mt[1]);
    m = Number(mt[2]);
    y = Number(mt[3]);
    if (y < 100) y += 2000;
  } else if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
    y = Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if (/^\d{5}$/.test(s)) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86_400_000);
    return dt.toISOString().slice(0, 10);
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export const parseBool = (v: string) => /^(true|x|✓|yes|1)$/i.test(v.trim());

/** Code tour: viết hoa, bỏ khoảng trắng thừa — chỉ để ghép giữa các sheet */
export const codeKey = (v: string) => v.trim().toUpperCase().replace(/\s+/g, "-");

/** Bảng có đủ các cột này ở một trong các dòng đầu (để nhận diện tab của sheet cũ) */
export function hasHeader(rows: string[][], required: string[], scan = 15): boolean {
  const req = required.map(norm);
  return rows.slice(0, scan).some((r) => {
    const cols = new Set(r.map(norm));
    return req.every((c) => cols.has(c));
  });
}
