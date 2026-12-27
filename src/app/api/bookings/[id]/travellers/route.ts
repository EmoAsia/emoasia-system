import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { audit, db, getBooking } from "@/lib/data/repo";
import { fmtDate } from "@/lib/domain/dates";
import { partyShort } from "@/lib/domain/guests";
import { groupListCols, groupListFile } from "@/lib/domain/ops-docs";
import { excelDate, workbookResponse } from "@/lib/excel-file";
import { canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Danh sách đoàn ra Excel (booking › Danh sách khách), `?cols=` = các cột chọn, quyền như xem trang đó. Có số hộ chiếu nên ghi nhật ký xuất */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const b = await getBooking((await params).id);
  if (!user || user.mustChangePassword || !b || !canSeeBooking(user, b)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const travellers = (await db()).travellers.filter((t) => t.bookingId === b.id);

  const cols = groupListCols(req.nextUrl.searchParams.get("cols")?.split(","));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Danh sách đoàn", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:4" } });
  ws.columns = cols.map(({ width }) => ({ width }));
  ws.addRow(["DANH SÁCH ĐOÀN"]).font = { bold: true, size: 14 };
  ws.addRow([`CODE: ${b.code}`]).font = { bold: true };
  ws.addRow([`${b.customerName} · ${fmtDate(b.startDate)} – ${fmtDate(b.endDate)} · ${partyShort(b)}`]);
  ws.addRow(cols.map((c) => c.label)).font = { bold: true };
  // Ngày gõ tay kiểu cũ không đọc được thì giữ nguyên chữ
  const cell = (v: string | number | undefined, date?: boolean) => (date && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? excelDate(v) : v ?? null);
  travellers.forEach((t, i) => ws.addRow(cols.map((c) => cell(c.value(t, i), c.date))));
  cols.forEach((c, i) => { if (c.date) ws.getColumn(i + 1).numFmt = "dd/mm/yyyy"; else if (c.id === "passport") ws.getColumn(i + 1).numFmt = "@"; });
  for (let r = 4; r <= ws.rowCount; r++) {
    for (let c = 1; c <= cols.length; c++) {
      const x = ws.getCell(r, c);
      x.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      x.alignment = { vertical: "top", horizontal: "left", wrapText: true };
    }
  }
  await audit(user.id, "export", b.id, "travellers", { count: travellers.length, cols: cols.map((c) => c.id) });
  return workbookResponse(wb, `${groupListFile(b.code)}.xlsx`);
}
