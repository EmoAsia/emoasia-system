import "server-only";
import { todayISO } from "./domain/dates";
import { defaultInstallments, defaultInvoiceLines, nextInvoiceNumber, type InvoiceCurrency, type InvoiceLine, type InvoiceSingle } from "./domain/invoice";
import { singleGuestsOf, toUsd, type Quote } from "./domain/quote";
import type { Booking, Settings } from "./domain/types";
import { insertRow } from "./data/rows";
import type { Query } from "./data/sql";

/** Phụ thu phòng đơn của báo giá chốt → dòng riêng trên invoice */
function singleForInvoice(q: Pick<Quote, "usdRate" | "adults" | "children" | "singleSupplement" | "singleGuests">): InvoiceSingle | undefined {
  const guests = singleGuestsOf(q);
  return guests > 0 && (q.singleSupplement ?? 0) > 0 ? { guests, vnd: q.singleSupplement!, usd: toUsd(q.singleSupplement!, q.usdRate) } : undefined;
}

/** Tỉ giá + % cọc cho invoice: theo báo giá khách chốt (nếu có), không thì theo Thông số kinh doanh */
export function invoiceDefaults(settings: Pick<Settings, "usdRate" | "depositPercent">, quote?: Pick<Quote, "usdRate" | "depositPercent" | "adults" | "children" | "singleSupplement" | "singleGuests">) {
  return { usdRate: quote?.usdRate || settings.usdRate, depositPercent: quote?.depositPercent ?? settings.depositPercent, single: quote ? singleForInvoice(quote) : undefined };
}

/** Invoice thêm: phần giá bán chưa có invoice, hoặc phát sinh ngoài giá bán (dòng trống, thu 100%) */
export type ExtraInvoice = { kind: "REST"; amount: number } | { kind: "EXTRA" };
const extraLines = (x: ExtraInvoice): InvoiceLine[] =>
  x.kind === "REST" ? [{ group: "PACKAGE", description: "Tour package (remaining part)", pax: 1, unitPrice: x.amount }] : [{ group: "OTHER", description: "Additional service", pax: 1, unitPrice: 0 }];

/** Tạo 1 invoice nháp từ giá booking (lịch mặc định: cọc tự tính + phần còn lại ngày đến), theo tiền tệ booking nếu không chọn khác */
export async function insertDefaultInvoice(
  q: Query,
  b: Pick<Booking, "id" | "startDate" | "endDate" | "adults" | "children" | "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate"> & { bookingNo?: string },
  settings: Pick<Settings, "usdRate" | "depositPercent"> & { single?: InvoiceSingle },
  opts: { existingNos: string[]; userId?: string; currency?: InvoiceCurrency; title?: string; extra?: ExtraInvoice },
): Promise<{ id: string; invoiceNo: string }> {
  const issued = todayISO();
  const currency = opts.currency ?? b.currency ?? "VND";
  // Booking tính bằng USD: invoice dùng tỷ giá của booking (giá bán, lợi nhuận và invoice khớp nhau)
  const fxRate = b.currency === "USD" && b.fxRate ? b.fxRate : settings.usdRate;
  // Số invoice ghép từ số booking cố định (booking vừa tạo trong cùng transaction: DB cấp số → đọc lại)
  const bookingNo = b.bookingNo ?? (await q<{ booking_no: string }>("SELECT booking_no FROM app.booking WHERE id = $1", [b.id]))[0]?.booking_no;
  if (!bookingNo) throw new Error("Booking chưa có số booking");
  const invoiceNo = nextInvoiceNumber(bookingNo, opts.existingNos);
  const id = await insertRow(q, "customer_invoice", {
    bookingId: b.id,
    invoiceNo,
    title: opts.title,
    issuedDate: issued,
    currency,
    fxRate,
    lines: JSON.stringify(opts.extra ? extraLines(opts.extra) : defaultInvoiceLines(b, fxRate, currency, settings.single)),
    depositLandPct: settings.depositPercent ?? 30,
    depositOtherPct: 100,
    installments: JSON.stringify(defaultInstallments(issued, b.startDate)),
    createdById: opts.userId,
  });
  return { id, invoiceNo };
}
