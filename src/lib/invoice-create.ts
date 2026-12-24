import "server-only";
import { todayISO } from "./domain/dates";
import { defaultInstallments, defaultInvoiceLines, nextInvoiceNumber, type InvoiceCurrency, type InvoiceSingle } from "./domain/invoice";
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

/** Tạo 1 invoice nháp từ giá booking (lịch mặc định: cọc tự tính + phần còn lại ngày đến) */
export async function insertDefaultInvoice(
  q: Query,
  b: Pick<Booking, "id" | "startDate" | "endDate" | "adults" | "children" | "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate"> & { bookingNo?: string },
  settings: Pick<Settings, "usdRate" | "depositPercent"> & { single?: InvoiceSingle },
  opts: { existingNos: string[]; userId?: string; currency?: InvoiceCurrency; title?: string },
): Promise<{ id: string; invoiceNo: string }> {
  const issued = todayISO();
  const currency = opts.currency ?? "USD";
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
    lines: JSON.stringify(defaultInvoiceLines(b, fxRate, currency, settings.single)),
    depositLandPct: settings.depositPercent ?? 30,
    depositOtherPct: 100,
    installments: JSON.stringify(defaultInstallments(issued, b.startDate)),
    createdById: opts.userId,
  });
  return { id, invoiceNo };
}
