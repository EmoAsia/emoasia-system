import "server-only";
import ExcelJS from "exceljs";
import type { City } from "../domain/city";
import { REF_LISTS, TEMPLATE_COLUMNS, TEMPLATE_TABS, type ExportCell, type RefList, type TemplateBook, type TemplateRow, type TemplateSheet } from "./catalog-template";
import { SIMPLE_COLUMNS, SIMPLE_LISTS, SIMPLE_NAMES, SIMPLE_TABS, type SimpleBook } from "./catalog-simple";
import { numText, plainText } from "./parse";

/** Đọc / ghi file .xlsx theo mẫu (danh mục — D22 GĐ3; request / booking — docs/IMPORT.md) */

const MAX_ROWS = 20_000;

/** Lỗi của file mà người dùng tự sửa được (báo nguyên văn) */
export class XlsxError extends Error {}

/** Ô lỗi (#REF!, #N/A…) hoặc ô định dạng ngày mà giá trị không phải ngày → chữ lỗi */
function cellError(v: ExcelJS.CellValue): string | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "#VALUE!" : undefined;
  if (!v || typeof v !== "object") return undefined;
  if ("error" in v) return String(v.error);
  return "result" in v ? cellError(v.result as ExcelJS.CellValue) : undefined;
}

function cellText(v: ExcelJS.CellValue, type?: "date" | "number"): string {
  if (v === null || v === undefined) return "";
  const err = cellError(v);
  if (err) return err;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") {
    // Ô ngày không định dạng ngày → số serial Excel
    if (type === "date" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86_400_000)).toISOString().slice(0, 10);
    return type === "number" ? numText(v) : String(v);
  }
  if (typeof v === "string") return plainText(v);
  if (typeof v === "object") {
    if ("richText" in v) return plainText(v.richText.map((x) => x.text).join(""));
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue, type);
    if ("text" in v) return cellText(v.text as ExcelJS.CellValue, type); // link: chữ có thể là richText
    if ("formula" in v || "sharedFormula" in v) return ""; // công thức ra chữ rỗng
  }
  return plainText(v);
}

/** Một mẫu .xlsx: tên tab + cột cố định (dùng chung cho mẫu danh mục và mẫu request / booking) */
export interface XlsxSpec {
  title: string;
  /** Các dòng hướng dẫn đầu tab HUONG_DAN */
  intro: string[];
  tabs: readonly string[];
  columns: Record<string, { key: string; required?: boolean; ref?: string; type?: "date" | "number"; help?: string; hidden?: boolean }[]>;
  /** Danh sách chọn ở tab _REF (khoá → giá trị) */
  lists: [string, readonly string[]][];
  /** Tên sheet hiện trong file (mặc định = mã tab) */
  names?: Record<string, string>;
  /** Không nhận cột số nằm trong ô gộp nhiều dòng (tiền sẽ bị tính nhiều lần) */
  noMergedNumbers?: boolean;
}

/** File .xlsx → các tab theo mẫu (tab khác bị bỏ qua) */
export async function readSpecXlsx(buf: ArrayBuffer, spec: Pick<XlsxSpec, "tabs" | "columns" | "names" | "noMergedNumbers">): Promise<{ book: Record<string, TemplateSheet>; ignored: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const book: Record<string, TemplateSheet> = {};
  const ignored: string[] = [];
  const bad: string[] = [];
  for (const ws of wb.worksheets) {
    const name = ws.name.trim().toUpperCase();
    const tab = spec.tabs.find((t) => t === name || spec.names?.[t]?.toUpperCase() === name);
    if (!tab) {
      if (!name.startsWith("_") && name !== "HUONG_DAN") ignored.push(ws.name);
      continue;
    }
    if (book[tab]) throw new XlsxError(`File có 2 sheet cùng loại “${ws.name}” — chỉ để lại 1`);
    const headers: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => { headers[i - 1] = cellText(c.value).toLowerCase(); });
    const cols = new Map(spec.columns[tab].map((c) => [c.key, c]));
    const dup = headers.find((h, i) => cols.has(h) && headers.indexOf(h) !== i);
    if (dup) throw new XlsxError(`Tab ${ws.name} có 2 cột “${dup}” — xoá hoặc đổi tên 1 cột`);
    const rows: TemplateRow[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.findRow(r);
      if (!row) continue;
      const o = { __row: String(r) } as TemplateRow;
      let any = false;
      headers.forEach((h, i) => {
        if (!h) return;
        const cell = row.getCell(i + 1);
        const col = cols.get(h);
        let v = cellText(cell.value, col?.type);
        // Ô định dạng %: Excel lưu 30% là 0.3
        if (col?.type === "number" && /%/.test(cell.numFmt ?? "") && v && !Number.isNaN(Number(v))) v = numText(Math.round(Number(v) * 1e8) / 1e6);
        if (col && v) {
          const err = cellError(cell.value);
          if (err) bad.push(`${ws.name}!${cell.address} lỗi công thức ${err}`);
          // Ô gộp dọc: các dòng dưới đọc ra cùng giá trị — với số tiền là tính nhiều lần
          else if (spec.noMergedNumbers && col.type === "number" && cell.isMerged && cell.master.row !== cell.row) bad.push(`${ws.name}!${cell.address} nằm trong ô gộp (cột ${h}) — bỏ gộp, ghi số ở từng dòng`);
        }
        if (v) any = true;
        o[h] = v;
      });
      if (any) rows.push(o);
    }
    if (rows.length > MAX_ROWS) throw new XlsxError(`Tab ${ws.name} quá ${MAX_ROWS} dòng`);
    book[tab] = { headers: headers.filter(Boolean), rows };
  }
  if (bad.length) throw new XlsxError(`Sửa các ô sau rồi chọn lại file: ${bad.slice(0, 10).join("; ")}${bad.length > 10 ? `… (${bad.length} ô)` : ""}`);
  return { book, ignored };
}

/** File .xlsx → tất cả các tab dạng bảng chữ (đọc sheet cũ, không theo mẫu). Ô ngày → yyyy-mm-dd. */
export async function readRawXlsx(buf: ArrayBuffer): Promise<{ name: string; rows: string[][] }[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb.worksheets.map((ws) => {
    if (ws.actualRowCount > MAX_ROWS + 50) throw new XlsxError(`Tab ${ws.name} quá ${MAX_ROWS} dòng`);
    const rows: string[][] = [];
    const cols = Math.min(ws.columnCount, 200);
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.findRow(r);
      const out: string[] = [];
      for (let c = 1; row && c <= cols; c++) out.push(cellText(row.getCell(c).value, "number"));
      rows.push(out);
    }
    while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
    return { name: ws.name, rows };
  });
}

/** Mẫu danh mục: 3 tab NCC + 3 sheet dịch vụ gọn. Vẫn đọc được file mẫu cũ (PRODUCTS / RATES theo mã). */
const CATALOG_COLUMNS = { ...TEMPLATE_COLUMNS, ...SIMPLE_COLUMNS };

/** File .xlsx → các tab của mẫu danh mục */
export async function readTemplateXlsx(buf: ArrayBuffer): Promise<{ book: TemplateBook; simple: SimpleBook; ignored: string[] }> {
  const { book, ignored } = await readSpecXlsx(buf, { tabs: [...TEMPLATE_TABS, ...SIMPLE_TABS], columns: CATALOG_COLUMNS, names: SIMPLE_NAMES });
  const only = (tabs: readonly string[]) => Object.fromEntries(Object.entries(book).filter(([k]) => tabs.includes(k)));
  return { book: only(TEMPLATE_TABS) as TemplateBook, simple: only(SIMPLE_TABS) as SimpleBook, ignored };
}

const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF11656D" } };
const REQ_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B4A50" } };

/** Tải mẫu / Xuất dữ liệu danh mục — cùng một bố cục */
export async function buildTemplateXlsx(cities: Pick<City, "code" | "nameEn" | "active">[], data?: Partial<Record<string, Record<string, ExportCell>[]>>): Promise<Buffer> {
  return buildSpecXlsx(
    {
      title: "Mẫu nhập Dịch vụ & giá, Nhà cung cấp — EmoAsia",
      intro: [
        "Phòng & cabin: mỗi dòng 1 loại phòng trong 1 giai đoạn. Dịch vụ khác: tour ghép, vé, guide, ăn uống. Xe: mỗi dòng 1 tuyến. Không cần mã, app nhận ra theo tên.",
        "Ba sheet này: ô trống = giữ nguyên giá trị đang có, không xoá gì. Tên chưa có trong app = thêm mới. Dòng không sửa thì app bỏ qua.",
        "Cột ghi chú chỉ để đọc. Giá USD, giá theo số khách và giá riêng của từng NCC không sửa bằng file, sửa trên app.",
        "SUPPLIERS, CONTACTS, CONTRACTS: sửa theo mã NCC; ô trống = xoá giá trị cũ, cột không có trong file = giữ nguyên. Tài khoản ngân hàng NCC không nằm trong file.",
        "Tên sheet và tên cột cố định. Ngày: yyyy-mm-dd. Số: không dấu phân cách.",
      ],
      tabs: [...SIMPLE_TABS, "SUPPLIERS", "CONTACTS", "CONTRACTS"],
      names: SIMPLE_NAMES,
      columns: CATALOG_COLUMNS,
      lists: [["city_code", cities.filter((c) => c.active).map((c) => c.code)], ...(Object.entries(REF_LISTS) as [RefList, readonly string[]][]), ...SIMPLE_LISTS],
    },
    data,
  );
}

/** Dựng file .xlsx theo mẫu: HUONG_DAN + _REF + các tab (data trống = mẫu trống) */
export async function buildSpecXlsx(spec: XlsxSpec, data?: Partial<Record<string, Record<string, ExportCell>[]>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "EmoAsia System";
  wb.created = new Date();

  // Hướng dẫn
  const guide = wb.addWorksheet("HUONG_DAN");
  guide.columns = [{ width: 22 }, { width: 22 }, { width: 12 }, { width: 80 }];
  guide.addRow([spec.title]).font = { bold: true, size: 14 };
  for (const line of spec.intro) guide.addRow([line]);
  guide.addRow([]);
  guide.addRow(["Tab", "Cột", "Bắt buộc", "Ghi chú"]).font = { bold: true };
  for (const tab of spec.tabs) for (const c of spec.columns[tab]) if (!c.hidden) guide.addRow([spec.names?.[tab] ?? tab, c.key, c.required ? "✓" : "", c.help ?? (c.ref ? `Chọn trong _REF.${c.ref}` : "")]);

  // Danh sách chọn
  const ref = wb.addWorksheet("_REF");
  const refRange = new Map<string, string>();
  spec.lists.forEach(([key, vals], i) => {
    const col = ref.getColumn(i + 1);
    col.width = 18;
    ref.getCell(1, i + 1).value = key;
    ref.getCell(1, i + 1).font = { bold: true };
    vals.forEach((v, j) => { ref.getCell(j + 2, i + 1).value = v; });
    const letter = col.letter;
    refRange.set(key, `_REF!$${letter}$2:$${letter}$${Math.max(2, vals.length + 1)}`);
  });

  for (const tab of spec.tabs) {
    const cols = spec.columns[tab];
    const ws = wb.addWorksheet(spec.names?.[tab] ?? tab, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = cols.map((c) => ({ header: c.key, key: c.key, width: Math.max(12, Math.min(40, c.key.length + 6)), hidden: c.hidden, style: c.type === "date" ? { numFmt: "yyyy-mm-dd" } : {} }));
    ws.getRow(1).eachCell((cell, i) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = cols[i - 1].required ? REQ_FILL : HEAD_FILL;
      if (cols[i - 1].help) cell.note = cols[i - 1].help!;
    });
    const rows = data?.[tab] ?? [];
    for (const r of rows) {
      ws.addRow(cols.map((c) => {
        const v = r[c.key];
        if (v === null || v === undefined || v === "") return null;
        if (c.type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`);
        return v;
      }));
    }
    // Ô chọn cho cột có danh sách (đến dòng 2000 hoặc hết dữ liệu + 500)
    const lastRow = Math.max(2000, rows.length + 500);
    cols.forEach((c, i) => {
      if (!c.ref) return;
      const range = refRange.get(c.ref);
      if (!range) return;
      const letter = ws.getColumn(i + 1).letter;
      // exceljs: data validation theo vùng (không cần lặp từng ô)
      (ws as unknown as { dataValidations: { add: (r: string, v: ExcelJS.DataValidation) => void } }).dataValidations.add(`${letter}2:${letter}${lastRow}`, {
        type: "list", allowBlank: true, formulae: [range], showErrorMessage: true, errorStyle: "warning", error: `Chọn giá trị trong _REF.${c.ref}`,
      });
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
