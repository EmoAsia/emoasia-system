import "server-only";
import { fundOptionsOf, prepaidFunds } from "@/lib/data/funds";
import { payRequestsData } from "@/lib/data/payment-requests";
import type { CoreDB } from "@/lib/data/repo";
import { supplierExtras } from "@/lib/data/suppliers";
import { guideCover } from "@/lib/domain/finance/guide";
import { requestedByService } from "@/lib/domain/payment-request";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import { isOutstanding, supplierLines, supplierOverpaid } from "@/lib/domain/supplier-ledger";
import type { User } from "@/lib/domain/types";
import type { TxnFormData } from "@/app/(app)/finance/_lib/finance-client";

/** Dữ liệu form "+ Thu / chi" (Thu chi, Sổ thu chi): tải lúc bấm nút (`loadTxnForm`), gồm mọi khoản còn nợ NCC nên không gửi kèm trang */
export async function txnFormData(d: CoreDB, user: User, today: string): Promise<TxnFormData> {
  const [ex, pr] = [await supplierExtras(), await payRequestsData()];
  const asked = requestedByService(pr.requests, pr.lines), prepaid = prepaidFunds(d);
  const bk = new Map(d.bookings.map((b) => [b.id, b])), supById = new Map(d.suppliers.map((x) => [x.id, x]));
  return {
    funds: fundOptionsOf(d, user) ?? [],
    categories: d.finCategories.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, direction: c.direction })),
    guides: d.resources.filter((r) => r.kind === "GUIDE" && r.active).map((r) => ({ id: r.id, name: r.name })),
    bookings: d.bookings.filter((b) => b.status !== "CANCELLED" || b.opsStatus !== "NOT_SENT").map((b) => ({ bookingNo: b.bookingNo, code: b.code, customer: b.customerName })),
    // Đang có đề nghị chờ chi thì xử lý ở Thu chi, không trả thẳng lần nữa
    payables: supplierLines(d.services, d.supplierPayments, d.bookings, (id) => supById.get(id), guideCover(d))
      .map((l) => ({ ...l, due: l.due - (asked.get(l.service.id) ?? 0) }))
      .filter(isOutstanding)
      .sort((a, c) => (a.dueDate ?? "9").localeCompare(c.dueDate ?? "9"))
      .map((l) => ({ id: l.service.id, bookingNo: bk.get(l.service.bookingId)?.bookingNo ?? "", bookingCode: bk.get(l.service.bookingId)?.code ?? "", label: `${l.name} · ${l.service.description}`, due: l.due, unverified: !!l.supplierId && bankUnverified(ex.banksOf.get(l.supplierId) ?? []), prepaid: l.supplierId && (prepaid.get(l.supplierId)?.balance ?? 0) > 0.5 ? prepaid.get(l.supplierId) : undefined })),
    refunds: supplierOverpaid(d.services, d.supplierPayments, d.bookings).map((x) => ({ id: x.service.id, bookingNo: x.booking.bookingNo, bookingCode: x.booking.code, label: `${x.name} · ${x.service.description}`, due: x.over })),
    usdRate: d.settings.usdRate,
    methods: d.settings.paymentMethods,
    today,
  };
}
