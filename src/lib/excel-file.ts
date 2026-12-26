import "server-only";
import type { Workbook } from "exceljs";

/** Ngày YYYY-MM-DD → ô ngày thật của Excel (UTC để không lệch ngày); cột đặt numFmt "dd/mm/yyyy" */
export const excelDate = (d?: string | null): Date | null => (d ? new Date(`${d}T00:00:00Z`) : null);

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
