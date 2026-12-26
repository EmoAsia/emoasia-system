import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { fundBook, ledgerView, parseLedgerFilter } from "@/lib/data/finance-ledger";
import { audit, db } from "@/lib/data/repo";
import { excelDate, workbookResponse } from "@/lib/excel-file";
import { todayISO } from "@/lib/domain/dates";
import { effectOn, isLive, TXN_SIGN } from "@/lib/domain/finance/txn";
import { financeEnabled } from "@/lib/features";
import { canManageFinance } from "@/lib/rbac";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Xuất sổ thu chi (theo bộ lọc của màn Sổ thu chi) ra Excel — lô trả gộp tách từng dòng. Khoản không tính vào thu / chi (chuyển quỹ, guide chi,
 * chờ xác nhận, đã huỷ) ở cột riêng nên cộng cột Thu / Chi ra đúng số trên màn. Lọc 1 quỹ: theo tiền tệ quỹ, có cột số dư.
 */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || !canManageFinance(user)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const d = await db();
  if (!financeEnabled(d.settings)) return NextResponse.json({ error: "Module Tài chính đang tắt" }, { status: 404 });
  const f = parseLedgerFilter(Object.fromEntries(req.nextUrl.searchParams), todayISO().slice(0, 7));
  const rows = ledgerView(d, f), book = fundBook(d, f, rows), cur = book?.account.currency ?? "VND";
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(book ? "Sổ quỹ" : "Thu chi", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "Ngày", key: "date", width: 12 },
    { header: "Loại", key: "kind", width: 16 },
    { header: "Số booking", key: "no", width: 14 },
    { header: "Khách", key: "customer", width: 22 },
    { header: "Đối tượng", key: "party", width: 24 },
    { header: "Danh mục", key: "category", width: 20 },
    { header: "Nội dung", key: "content", width: 50 },
    { header: "Quỹ", key: "fund", width: 24 },
    { header: `Thu (${cur})`, key: "in", width: 15 },
    { header: `Chi (${cur})`, key: "out", width: 15 },
    ...(book ? [{ header: `Số dư (${cur})`, key: "balance", width: 16 }] : []),
    { header: "Không tính (VND)", key: "neutral", width: 16 },
    { header: "Trạng thái", key: "state", width: 14 },
    { header: "USD gốc", key: "usd", width: 12 },
    { header: "Tỷ giá", key: "fx", width: 10 },
    { header: "Phương thức", key: "method", width: 16 },
    { header: "Mã giao dịch", key: "ref", width: 18 },
    { header: "Hoá đơn", key: "invoice", width: 9 },
    { header: "Chứng từ", key: "attachment", width: 24 },
    { header: "Người ghi", key: "by", width: 18 },
  ];
  ws.getRow(1).font = { bold: true };
  if (book) ws.addRow({ content: "Số dư đầu kỳ", balance: book.opening });
  let balance = book?.opening ?? 0, inn = 0, out = 0;
  for (const r of book?.rows ?? rows) {
    r.txns.forEach((t, i) => {
      const b = r.bookings.find((x) => x.id === t.bookingId), usd = t.currency === "USD";
      const delta = book ? effectOn(t, book.account, d.settings.usdRate) : isLive(t) ? TXN_SIGN[t.kind] * t.amount : 0;
      balance += delta; inn += Math.max(0, delta); out += Math.max(0, -delta);
      ws.addRow({
        date: excelDate(t.date), kind: r.kindLabel, no: b?.no ?? null, customer: b?.customer ?? null, party: r.party ?? null, category: r.category ?? null,
        content: r.parts[i] ? `${r.content} · ${r.parts[i].text}` : r.content, fund: r.fund,
        in: delta > 0 ? delta : null, out: delta < 0 ? -delta : null, ...(book ? { balance } : {}), neutral: delta === 0 ? t.amount : null,
        state: t.voidedAt ? "Đã huỷ" : t.needsConfirm ? "Chờ xác nhận" : null,
        usd: usd ? t.originalAmount ?? null : null, fx: usd ? t.fxRate ?? null : null, method: t.method ?? null, ref: t.ref ?? null,
        invoice: t.kind === "EXPENSE" || t.kind === "INCOME" ? (t.hasInvoice ? "Có" : "Chưa") : null, attachment: t.attachment ?? null, by: r.by ?? null,
      });
    });
  }
  const sum = (key: string, result: number) => { const c = ws.getColumn(key).letter; return { formula: `SUM(${c}2:${c}${ws.rowCount})`, result }; };
  ws.addRow({ content: book ? "Tổng, số dư cuối kỳ" : "Tổng", in: sum("in", inn), out: sum("out", out), ...(book ? { balance } : {}) }).font = { bold: true };
  const money = cur === "USD" ? "#,##0.00" : "#,##0";
  for (const k of ["in", "out", ...(book ? ["balance"] : [])]) ws.getColumn(k).numFmt = money;
  for (const k of ["neutral", "fx"]) ws.getColumn(k).numFmt = "#,##0";
  ws.getColumn("usd").numFmt = "#,##0.00";
  ws.getColumn("date").numFmt = "dd/mm/yyyy";
  await audit(user.id, "export", undefined, "txns", { month: f.month, rows: rows.length, ...(book ? { accountId: book.account.id } : {}) });
  return workbookResponse(wb, `emoasia-${book ? "so-quy" : "thu-chi"}-${f.month}.xlsx`);
}
