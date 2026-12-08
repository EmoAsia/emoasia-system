import "server-only";
import { todayISO } from "./domain/dates";
import { defaultInstallments, defaultInvoiceLines, nextInvoiceNumber, type InvoiceCurrency } from "./domain/invoice";
import type { Quote } from "./domain/quote";
import type { Booking, Settings } from "./domain/types";
import { insertRow } from "./data/rows";
import type { Query } from "./data/sql";

/** Tỉ giá + % cọc cho invoice: theo báo giá khách chốt (nếu có), không thì theo Thông số kinh doanh */
export function invoiceDefaults(settings: Pick<Settings, "usdRate" | "depositPercent">, quote?: Pick<Quote, "usdRate" | "depositPercent">) {
  return { usdRate: quote?.usdRate || settings.usdRate, depositPercent: quote?.depositPercent ?? settings.depositPercent };
}

/** Tạo 1 invoice nháp từ giá booking (lịch mặc định: cọc tự tính + phần còn lại ngày đến) */
export async function insertDefaultInvoice(
  q: Query,
  b: Pick<Booking, "id" | "code" | "startDate" | "endDate" | "adults" | "children" | "landTourVN" | "landTourIntl" | "airfare">,
  settings: Pick<Settings, "usdRate" | "depositPercent">,
  opts: { existingNos: string[]; userId?: string; currency?: InvoiceCurrency; title?: string },
): Promise<{ id: string; invoiceNo: string }> {
  const issued = todayISO();
  const currency = opts.currency ?? "USD";
  const invoiceNo = nextInvoiceNumber(b.code, opts.existingNos);
  const id = await insertRow(q, "customer_invoice", {
    bookingId: b.id,
    invoiceNo,
    title: opts.title,
    issuedDate: issued,
    currency,
    fxRate: settings.usdRate,
    lines: JSON.stringify(defaultInvoiceLines(b, settings.usdRate, currency)),
    depositLandPct: settings.depositPercent ?? 30,
    depositOtherPct: 100,
    installments: JSON.stringify(defaultInstallments(issued, b.startDate)),
    createdById: opts.userId,
  });
  return { id, invoiceNo };
}
