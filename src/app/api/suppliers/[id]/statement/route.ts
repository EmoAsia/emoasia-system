import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { audit, db } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { statementPeriod, supplierStatement } from "@/lib/domain/supplier-ledger";
import { excelDate, workbookResponse } from "@/lib/excel-file";
import { can, canEditOps, canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Bảng đối chiếu công nợ theo kỳ với 1 NCC (hồ sơ NCC › Công nợ) — gửi NCC so số được */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || !(canEditOps(user) || can(user, "finance.view_all"))) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const { id } = await params;
  const d = await db(), s = d.suppliers.find((x) => x.id === id);
  if (!s) return NextResponse.json({ error: "Không tìm thấy NCC" }, { status: 404 });
  const m = req.nextUrl.searchParams.get("m") ?? "", month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : todayISO().slice(0, 7);
  const { from, to } = statementPeriod(month, req.nextUrl.searchParams.get("half") ?? undefined);
  const bookings = d.bookings.filter((b) => canSeeBooking(user, b));
  const r = supplierStatement(d.services.filter((x) => x.supplierId === s.id), d.supplierPayments, bookings, from, to, () => s);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Đối chiếu");
  ws.columns = [12, 14, 24, 9, 44, 14, 16, 16, 16, 18, 16].map((width) => ({ width }));
  ws.addRow([`ĐỐI CHIẾU CÔNG NỢ · ${s.legalName || s.name}`]).font = { bold: true, size: 13 };
  ws.addRow([`Kỳ ${fmtDate(from)} – ${fmtDate(to)}${s.taxCode ? ` · MST ${s.taxCode}` : ""}`]);
  ws.addRow([]);
  for (const [label, n] of [["Nợ đầu kỳ", r.opening], ["Phát sinh trong kỳ", r.incurred], ["Đã trả trong kỳ", r.paid], ["Nợ cuối kỳ", r.closing]] as const) {
    const row = ws.addRow([label, null, n]);
    row.getCell(3).numFmt = "#,##0"; row.font = { bold: label === "Nợ cuối kỳ" };
  }
  ws.addRow([]);
  const bold = (cells: unknown[]) => { ws.addRow(cells).font = { bold: true }; };
  const total = (from: number, result: number) => bold(["Tổng", null, null, null, null, null, { formula: `SUM(G${from}:G${ws.rowCount})`, result }]);
  bold(["Ngày", "Số booking", "Khách", "Số khách", "Dịch vụ", "Mã đặt", "Thành tiền", "Đã trả", "Còn nợ", "Số hoá đơn", "Tình trạng"]);
  let start = ws.rowCount + 1;
  for (const l of r.lines) ws.addRow([excelDate(l.service.date ?? l.booking.endDate), l.booking.bookingNo, l.booking.customerName, l.booking.adults + l.booking.children, l.service.description, l.service.bookingRef ?? null, l.amount, l.paid, l.amount - l.paid, l.service.invoiceNo ?? null, SERVICE_STATUS_LABEL[l.service.status]]);
  if (r.lines.length) total(start, r.incurred);
  ws.addRow([]);
  bold(["Ngày trả", "Số booking", "Khách", null, "Dịch vụ", "Phương thức", "Số tiền", "Nội dung"]);
  start = ws.rowCount + 1;
  for (const { payment: p, service, booking } of r.payments) ws.addRow([excelDate(p.date), booking.bookingNo, booking.customerName, null, service.description, p.method ?? null, p.amount, p.note ?? null]);
  if (r.payments.length) total(start, r.paid);
  ws.getColumn(1).numFmt = "dd/mm/yyyy";
  for (const c of [7, 8, 9]) ws.getColumn(c).numFmt = "#,##0";
  await audit(user.id, "export", s.id, "supplier_statement", { from, to, lines: r.lines.length });
  return workbookResponse(wb, `doi-chieu-${(s.code ?? "ncc").toLowerCase()}-${from}-${to}.xlsx`);
}
