import { amountPaid } from "./finance";
import { isExpired, quoteValidUntil } from "./program";
import type { Quote } from "./quote";
import { newerQuote, quoteTrip } from "./quote-owner";
import type { Booking, ISODate, Lead, Payment } from "./types";

/**
 * Trạng thái của 1 bản chương trình ở phía khách — một nơi quyết định cho trang /p, bản in và lúc khách bấm:
 * OPEN xác nhận được · RECONFIRM ngày tour đổi sau khi khách đồng ý, hỏi xác nhận lại · CONFIRMED đã đồng ý, chưa có tiền cọc ·
 * BOOKED đã nhận cọc · CANCELLED booking huỷ · REPLACED có bản mới hơn · EXPIRED hết hạn giá · CLOSED bản nháp / không dùng.
 */
export type ProgramState = "OPEN" | "RECONFIRM" | "CONFIRMED" | "BOOKED" | "CANCELLED" | "REPLACED" | "EXPIRED" | "CLOSED";

interface ProgramDb {
  quotes: Quote[];
  requests: Lead[];
  bookings: Booking[];
  settings: { quoteValidDays?: number };
}

export function programStatus(d: ProgramDb & { payments: Payment[] }, q: Quote, today: ISODate): { state: ProgramState; r?: Lead; b?: Booking; validUntil?: ISODate; newer?: Quote } {
  const { r, b } = quoteTrip(d, q);
  const validUntil = quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14);
  const newer = newerQuote(d, q);
  const withCustomer = q.status === "SENT" || q.status === "ACCEPTED";
  const agreed = q.status === "ACCEPTED" || !!q.customerConfirmedAt;
  const state: ProgramState =
    b?.status === "CANCELLED" ? "CANCELLED"
    : newer && (withCustomer || agreed) ? "REPLACED"
    : withCustomer && q.datesChangedAt && !q.customerConfirmedAt ? "RECONFIRM"
    : agreed ? (b && amountPaid(d.payments.filter((p) => p.bookingId === b.id)) > 0 ? "BOOKED" : "CONFIRMED")
    : !withCustomer ? "CLOSED"
    // Đã là chương trình của booking: giá đã chốt, hạn báo giá không còn ý nghĩa
    : b?.acceptedQuoteId !== q.id && isExpired(validUntil, today) ? "EXPIRED"
    : "OPEN";
  return { state, r, b, validUntil, newer };
}

/** Khách bấm xác nhận được */
export const canConfirmProgram = (s: ProgramState) => s === "OPEN" || s === "RECONFIRM";
/** Khách nhắn sửa / xin báo lại giá được ở các trạng thái này */
export const canAskChange = (s: ProgramState) => canConfirmProgram(s) || s === "EXPIRED" || s === "CONFIRMED" || s === "BOOKED";
