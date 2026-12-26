import "server-only";
import { todayISO } from "./domain/dates";
import { defaultInstallments, defaultInvoiceLines, feeLine, invoiceTotals, nextInvoiceNumber, resolvedAdjustments, type InvoiceAdjustment, type InvoiceCurrency, type InvoiceLine, type InvoiceSplit } from "./domain/invoice";
import { guestSplit, singleGuestsOf, toUsd, type Quote } from "./domain/quote";
import type { Booking, ISODate, Settings } from "./domain/types";
import { insertRow } from "./data/rows";
import type { Query } from "./data/sql";

type InvoiceQuote = Pick<Quote, "usdRate" | "depositPercent" | "adults" | "children" | "singleSupplement" | "singleGuests" | "foc" | "childPct" | "childAirPct" | "pricingMode">;

/** Cách chia dòng invoice theo báo giá chốt: phụ thu phòng đơn riêng, giá trẻ em riêng, khách miễn phí */
function splitForInvoice(q: InvoiceQuote): InvoiceSplit {
  const guests = singleGuestsOf(q), { childPct, childAirPct, foc } = guestSplit(q);
  return { childPct, childAirPct, foc, single: guests > 0 && (q.singleSupplement ?? 0) > 0 ? { guests, vnd: q.singleSupplement!, usd: toUsd(q.singleSupplement!, q.usdRate) } : undefined };
}

/** Tỷ giá + % cọc cho invoice: theo báo giá khách chốt (nếu có), không thì theo Thông số kinh doanh */
export function invoiceDefaults(settings: Pick<Settings, "usdRate" | "depositPercent" | "paymentFees" | "invoiceFeeMethod">, quote?: InvoiceQuote) {
  return { fee: feeLine(settings.paymentFees, settings.invoiceFeeMethod), usdRate: quote?.usdRate || settings.usdRate, depositPercent: quote?.depositPercent ?? settings.depositPercent, split: quote && splitForInvoice(quote) };
}

/** Invoice thêm: phần giá bán chưa có invoice, hoặc phát sinh ngoài giá bán (dòng trống, thu 100%) */
export type ExtraInvoice = { kind: "REST"; amount: number } | { kind: "EXTRA" };
const extraLines = (x: ExtraInvoice): InvoiceLine[] =>
  x.kind === "REST" ? [{ group: "PACKAGE", description: "Tour package (remaining part)", pax: 1, unitPrice: x.amount }] : [{ group: "OTHER", description: "Additional service", pax: 1, unitPrice: 0 }];

/** Tạo 1 invoice nháp từ giá booking (lịch mặc định: cọc tự tính + phần còn lại ngày đến), theo tiền tệ booking nếu không chọn khác */
export async function insertDefaultInvoice(
  q: Query,
  b: Pick<Booking, "id" | "startDate" | "endDate" | "adults" | "children" | "landTourVN" | "landTourIntl" | "airfare" | "currency" | "fxRate" | "childFrom" | "adultFrom"> & { bookingNo?: string },
  settings: Pick<Settings, "usdRate" | "depositPercent"> & { split?: InvoiceSplit; /** Dòng phí thanh toán tự thêm */ fee?: InvoiceAdjustment },
  opts: { existingNos: string[]; userId?: string; currency?: InvoiceCurrency; title?: string; extra?: ExtraInvoice; /** Hạn cọc khi giữ chỗ = hạn giữ */ depositDue?: ISODate },
): Promise<{ id: string; invoiceNo: string }> {
  const issued = todayISO();
  const currency = opts.currency ?? b.currency ?? "VND";
  // Booking tính bằng USD: invoice dùng tỷ giá của booking (giá bán, lợi nhuận và invoice khớp nhau)
  const fxRate = b.currency === "USD" && b.fxRate ? b.fxRate : settings.usdRate;
  // Số invoice ghép từ số booking cố định (booking vừa tạo trong cùng transaction: DB cấp số → đọc lại)
  const bookingNo = b.bookingNo ?? (await q<{ booking_no: string }>("SELECT booking_no FROM app.booking WHERE id = $1", [b.id]))[0]?.booking_no;
  if (!bookingNo) throw new Error("Booking chưa có số booking");
  const invoiceNo = nextInvoiceNumber(bookingNo, opts.existingNos);
  const body = {
    currency, fxRate, adjustments: settings.fee ? [settings.fee] : [], lines: opts.extra ? extraLines(opts.extra) : defaultInvoiceLines(b, fxRate, currency, settings.split),
    depositLandPct: settings.depositPercent ?? 30, depositOtherPct: 100,
  };
  const id = await insertRow(q, "customer_invoice", {
    ...body,
    bookingId: b.id,
    invoiceNo,
    title: opts.title,
    issuedDate: issued,
    lines: JSON.stringify(body.lines),
    adjustments: JSON.stringify(resolvedAdjustments(body, invoiceTotals(body))),
    installments: JSON.stringify(defaultInstallments(issued, b.startDate).map((x) => (opts.depositDue && x.part === "DEPOSIT" ? { ...x, dueDate: opts.depositDue } : x))),
    createdById: opts.userId,
  });
  return { id, invoiceNo };
}
