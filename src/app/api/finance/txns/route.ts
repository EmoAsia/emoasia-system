import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { ledgerView, parseLedgerFilter } from "@/lib/data/finance-ledger";
import { audit, db } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { financeEnabled } from "@/lib/features";
import { canManageFinance } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Xuất sổ thu chi (theo bộ lọc của màn Thu chi) ra Excel — lô trả gộp tách từng dòng */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || !canManageFinance(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const d = await db();
  if (!financeEnabled(d.settings)) return NextResponse.json({ error: "Module Tài chính đang tắt" }, { status: 404 });
  const today = todayISO();
  const f = parseLedgerFilter(Object.fromEntries(req.nextUrl.searchParams), today.slice(0, 7));
  const rows = ledgerView(d, f);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Thu chi");
  ws.columns = [
    { header: "Ngày", key: "date", width: 12 },
    { header: "Loại", key: "kind", width: 16 },
    { header: "Booking", key: "booking", width: 26 },
    { header: "Nội dung", key: "content", width: 60 },
    { header: "Quỹ", key: "fund", width: 24 },
    { header: "Thu (VND)", key: "in", width: 15 },
    { header: "Chi (VND)", key: "out", width: 15 },
    { header: "Không tính thu / chi", key: "neutral", width: 15 },
    { header: "Người ghi", key: "by", width: 18 },
    { header: "Đã huỷ", key: "voided", width: 8 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const base = { date: r.date, kind: r.kindLabel, fund: r.fund, by: r.by ?? "", voided: r.voided ? "x" : "" };
    const put = (amount: number, booking: string, content: string) =>
      ws.addRow({ ...base, booking, content, in: r.signed > 0 ? amount : null, out: r.signed < 0 ? amount : null, neutral: r.signed === 0 ? amount : null });
    if (r.parts.length) for (const p of r.parts) put(p.amount, p.bookingCode ?? "", `${r.content} · ${p.text}`);
    else put(r.amount, r.bookings.map((b) => `${b.code} ${b.customer}`).join("; "), r.content);
  }
  for (const k of ["in", "out", "neutral"]) ws.getColumn(k).numFmt = "#,##0";
  const buf = await wb.xlsx.writeBuffer();
  await audit(user.id, "export", undefined, "txns", { month: f.month, rows: rows.length });
  return new NextResponse(new Blob([new Uint8Array(buf as ArrayBuffer)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="emoasia-thu-chi-${f.month}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
