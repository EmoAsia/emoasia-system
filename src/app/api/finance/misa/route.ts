import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/data/repo";
import { MISA_ACCOUNTS, misaExport } from "@/lib/domain/misa";
import { settlementEnabled } from "@/lib/features";
import { canManageFinance } from "@/lib/rbac";
import { currentUser } from "@/lib/session";
import { buildXlsx } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

/** Xuất chứng từ tháng (?m=YYYY-MM) sang Excel để import MISA — chỉ kế toán / quản trị */
export async function GET(req: NextRequest) {
  const user = await currentUser();
  const d = await db();
  if (!user || !canManageFinance(user) || !settlementEnabled(d.settings)) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const month = req.nextUrl.searchParams.get("m") ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
  const x = misaExport({
    month,
    bookings: d.bookings,
    payments: d.payments,
    services: d.services,
    supplierPayments: d.supplierPayments,
    ledger: d.guideLedger,
    entries: d.finEntries,
    categories: d.finCategories,
    accounts: d.finAccounts,
    invoices: d.salesInvoices,
    adjustments: d.adjustments,
    guideName: (id) => d.resources.find((r) => r.id === id)?.name ?? "?",
  });
  const notes = [
    ["Mục", "Giá trị"],
    ["Tháng", month],
    ["Nguồn", "EmoAsia app — xuất lúc " + new Date().toISOString()],
    ["Lưu ý", "Cột theo dạng chung; chỉnh tên cột / thứ tự theo mẫu import MISA đang dùng trước khi nhập. Tài khoản mặc định dưới đây cần kế toán xác nhận."],
    ["Ghi nhận doanh thu", "Theo ngày kết thúc tour"],
    ...Object.entries(MISA_ACCOUNTS).map(([k, v]) => [`TK ${k}`, v]),
    ...d.finAccounts.map((a) => [`Quỹ ${a.name}`, a.ledgerCode ?? "(chưa gán TK)"]),
    ...d.finCategories.map((c) => [`Danh mục ${c.name}`, c.ledgerCode ?? "(chưa gán TK)"]),
  ];
  const w = (n: number) => Array.from({ length: n }, (_, i) => (i === 5 || i === 6 ? 40 : 16));
  const file = buildXlsx([
    { name: "Phiếu thu", rows: x.receipts, widths: w(13) },
    { name: "Phiếu chi", rows: x.payments, widths: w(13) },
    { name: "Bán hàng", rows: x.sales, widths: w(16) },
    { name: "Mua hàng - giá vốn", rows: x.purchases, widths: w(15) },
    { name: "Nghiệp vụ khác", rows: x.journals, widths: w(9) },
    { name: "Ghi chú", rows: notes, widths: [24, 90] },
  ]);
  return new NextResponse(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="emoasia-misa-${month}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
