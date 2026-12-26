import "server-only";
import type { Workbook } from "exceljs";

/** Ngày YYYY-MM-DD → ô ngày thật của Excel (UTC để không lệch ngày); cột đặt numFmt "dd/mm/yyyy" */
export const excelDate = (d?: string | null): Date | null => (d ? new Date(`${d}T00:00:00Z`) : null);

export type SheetCol = [header: string, width: number, format?: "date" | "money"];
/** Thêm một sheet dạng bảng: dòng tiêu đề đậm đứng yên, dòng Tổng có công thức SUM cho các cột tiền */
export function addSheet(wb: Workbook, name: string, cols: SheetCol[], rows: unknown[][]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = cols.map(([header, width, f]) => ({ header, width, style: f ? { numFmt: f === "date" ? "dd/mm/yyyy" : "#,##0" } : {} }));
  ws.getRow(1).font = { bold: true };
  ws.addRows(rows);
  if (!rows.length) return;
  ws.addRow(cols.map(([, , f], i) => (f === "money" ? { formula: `SUM(${ws.getColumn(i + 1).letter}2:${ws.getColumn(i + 1).letter}${rows.length + 1})`, result: rows.reduce((t, r) => t + Number(r[i] ?? 0), 0) } : i === 0 ? "Tổng" : null))).font = { bold: true };
}

/** Trả file Excel để trình duyệt tải về */
export async function workbookResponse(wb: Workbook, filename: string): Promise<Response> {
  const buf = await wb.xlsx.writeBuffer();
  return new Response(new Blob([new Uint8Array(buf as ArrayBuffer)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
