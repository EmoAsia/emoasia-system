import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { audit, db, getBooking } from "@/lib/data/repo";
import { fmtDate } from "@/lib/domain/dates";
import { partyShort } from "@/lib/domain/guests";
import { GROUP_LIST_COLS, groupListFile, sexText } from "@/lib/domain/ops-docs";
import { excelDate, workbookResponse } from "@/lib/excel-file";
import { canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Danh sách đoàn ra Excel (booking › Danh sách khách), quyền như xem trang đó. Có số hộ chiếu nên ghi nhật ký xuất */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const b = await getBooking((await params).id);
  if (!user || user.mustChangePassword || !b || !canSeeBooking(user, b)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const travellers = (await db()).travellers.filter((t) => t.bookingId === b.id);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Danh sách đoàn", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:4" } });
  ws.columns = [6, 36, 10, 13, 18, 15, 14, 12, 30].map((width) => ({ width }));
  ws.addRow(["DANH SÁCH ĐOÀN"]).font = { bold: true, size: 14 };
  ws.addRow([`CODE: ${b.code}`]).font = { bold: true };
  ws.addRow([`${b.customerName} · ${fmtDate(b.startDate)} – ${fmtDate(b.endDate)} · ${partyShort(b)}`]);
  ws.addRow([...GROUP_LIST_COLS]).font = { bold: true };
  // Ngày gõ tay kiểu cũ không đọc được thì giữ nguyên chữ
  const day = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? excelDate(d) : d ?? null);
  travellers.forEach((t, i) => ws.addRow([i + 1, t.name, sexText(t.sex), day(t.dob), t.nationality ?? null, t.passportNo ?? null, day(t.passportExpiry), t.room ?? null, t.note ?? null]));
  for (const c of [4, 7]) ws.getColumn(c).numFmt = "dd/mm/yyyy";
  ws.getColumn(6).numFmt = "@";
  for (let r = 4; r <= ws.rowCount; r++) {
    for (let c = 1; c <= GROUP_LIST_COLS.length; c++) {
      const cell = ws.getCell(r, c);
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      cell.alignment = { vertical: "top", horizontal: "left", wrapText: true };
    }
  }
  await audit(user.id, "export", b.id, "travellers", { count: travellers.length });
  return workbookResponse(wb, `${groupListFile(b.code)}.xlsx`);
}
