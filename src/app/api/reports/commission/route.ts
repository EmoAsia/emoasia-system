import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { canViewCommission, commissionReport } from "@/app/(app)/reports/commission/_lib/data";
import { audit } from "@/lib/data/repo";
import { OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { addSheet, excelDate, workbookResponse } from "@/lib/excel-file";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Xuất Hoa hồng & KPI của tháng (`?m=`): sheet Theo sales + Chi tiết, đúng số và quyền như màn hình */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || !canViewCommission(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const { month, rows, sales, names } = await commissionReport(user, req.nextUrl.searchParams.get("m") ?? undefined);
  const wb = new ExcelJS.Workbook(), vnd = (n?: number | null) => (n === undefined || n === null ? null : Math.round(n));
  addSheet(wb, "Theo sales", [["Sales", 24], ["Mã", 14], ["Doanh thu KPI", 16, "money"], ["Bậc KPI", 12], ["Thưởng KPI", 14, "money"], ["HH chính", 14, "money"], ["HH hỗ trợ", 14, "money"], ["Tổng HH", 14, "money"], ["Đã vào lương", 14, "money"], ["Booking tạm tính", 16]],
    sales.map((x) => [x.s.name, x.s.salesCode ?? null, vnd(x.revenue), x.tier?.name ?? "Chưa đạt", vnd(x.bonus), vnd(x.main), vnd(x.support), vnd(x.main + x.support), vnd(x.paid), x.pending || null]));
  addSheet(wb, "Chi tiết", [["Số booking", 13], ["Code", 20], ["Khách", 26], ["Ngày về", 12, "date"], ["Sales", 20], ["Sales hỗ trợ", 20], ["Giá bán", 16, "money"], ["Chi phí", 16, "money"], ["Lợi nhuận", 16, "money"], ["Margin %", 10], ["HH chính", 14, "money"], ["HH hỗ trợ", 14, "money"], ["Hoa hồng", 12], ["Điều hành", 14]],
    rows.map(({ b, finance: f, c, seen }) => [b.bookingNo, b.code, b.customerName, excelDate(b.endDate), names.get(b.salesId) ?? null, names.get(b.supportSalesId ?? "") ?? null, vnd(f.price), vnd(f.cost), vnd(c.noCost ? null : c.profit), c.noCost || f.marginPct === null ? null : Math.round(f.marginPct * 10) / 10, vnd(seen.main), vnd(seen.support), c.state === "FINAL" ? "Chốt" : "Tạm tính", OPS_STATUS_LABEL[b.opsStatus]]));
  await audit(user.id, "export", undefined, "commission", { month, rows: rows.length });
  return workbookResponse(wb, `emoasia-hoa-hong-${month}.xlsx`);
}
