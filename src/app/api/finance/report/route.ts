import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { arRowsOf } from "@/app/(app)/finance/_lib/ar-table";
import { financeTabs } from "@/app/(app)/finance/_lib/context";
import { TOUR_STATES, tourRows, tourState } from "@/app/(app)/finance/_lib/tour-rows";
import { allBookingViews, audit, db } from "@/lib/data/repo";
import { openReceivables } from "@/lib/domain/cashflow";
import { todayISO } from "@/lib/domain/dates";
import { guideCover } from "@/lib/domain/finance/guide";
import { supplierLines, isOutstanding } from "@/lib/domain/supplier-ledger";
import { addSheet, excelDate, workbookResponse } from "@/lib/excel-file";
import { financeEnabled } from "@/lib/features";
import { can, canSeeBooking } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Xuất Excel các màn Tài chính: `t=debts` Công nợ (khách theo đợt, NCC theo dịch vụ) · `t=tours&m=&st=` Lãi tour — cùng số với màn hình */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || !can(user, "finance.view_all")) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const d = await db(), q = req.nextUrl.searchParams, t = q.get("t") === "tours" ? "tours" : "debts", today = todayISO();
  if (!financeTabs(user, financeEnabled(d.settings)).includes(t)) return NextResponse.json({ error: "Module Tài chính đang tắt" }, { status: 404 });
  const users = new Map(d.users.map((u) => [u.id, u.name])), wb = new ExcelJS.Workbook();
  if (t === "tours") {
    const { month, st, rows } = await tourRows(user, today, { m: q.get("m") ?? undefined, st: q.get("st") ?? undefined });
    addSheet(wb, "Lãi tour", [["Số booking", 13], ["Khách", 26], ["Ngày đến", 12, "date"], ["Ngày về", 12, "date"], ["Sales", 18], ["Doanh thu", 16, "money"], ["Chi phí", 16, "money"], ["Lãi", 16, "money"], ["Đã chi NCC", 16, "money"], ["Còn nợ NCC", 16, "money"], ["Trạng thái", 14]],
      rows.map((r) => [r.booking.bookingNo, r.booking.customerName, excelDate(r.booking.startDate), excelDate(r.booking.endDate), users.get(r.booking.salesId) ?? null, r.revenue, r.cost, r.profit, r.supplierPaid, r.supplierDue, `${r.booking.status === "CANCELLED" ? "Đã huỷ · " : ""}${TOUR_STATES[tourState(r)]}`]));
    await audit(user.id, "export", undefined, "tour_profit", { month: st === "wait" ? undefined : month, st: st || undefined, rows: rows.length });
    return workbookResponse(wb, `emoasia-lai-tour-${st === "wait" ? "cho-quyet-toan" : month}.xlsx`);
  }
  const bk = new Map(d.bookings.map((b) => [b.id, b])), sup = new Map(d.suppliers.map((s) => [s.id, s]));
  const ar = arRowsOf(openReceivables((await allBookingViews(today)).filter((v) => canSeeBooking(user, v.booking)), today)).rows.flatMap((r) => r.xs);
  addSheet(wb, "Khách còn nợ", [["Số booking", 13], ["Khách", 26], ["Sales", 18], ["Ngày đến", 12, "date"], ["Đợt", 22], ["Hạn", 12, "date"], ["Quá hạn (ngày)", 14], ["Còn phải thu", 16, "money"], ["Ghi chú", 22]],
    ar.map((x) => { const b = bk.get(x.bookingId)!; return [b.bookingNo, b.customerName, users.get(b.salesId) ?? null, excelDate(b.startDate), x.label, excelDate(x.dueDate), x.daysOverdue || null, x.amount, x.waiting ? "Chờ xác nhận tiền về" : null]; }));
  const ap = supplierLines(d.services, d.supplierPayments, d.bookings, (id) => sup.get(id), guideCover(d)).filter(isOutstanding).sort((a, b) => a.name.localeCompare(b.name, "vi") || (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));
  addSheet(wb, "Còn nợ NCC", [["Nhà cung cấp", 28], ["Số booking", 13], ["Khách", 26], ["Dịch vụ", 40], ["Ngày dùng", 12, "date"], ["Hạn trả", 12, "date"], ["Thành tiền", 16, "money"], ["Đã trả", 16, "money"], ["Còn nợ", 16, "money"]],
    ap.map((l) => [l.name, l.booking.bookingNo, l.booking.customerName, l.service.description, excelDate(l.service.date), excelDate(l.dueDate), l.amount, l.paid + l.covered, l.due]));
  await audit(user.id, "export", undefined, "debts", { ar: ar.length, ap: ap.length });
  return workbookResponse(wb, `emoasia-cong-no-${today}.xlsx`);
}
