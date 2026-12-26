import { amountPaid } from "./finance";
import { isExpired, quoteValidUntil } from "./program";
import type { Quote } from "./quote";
import { quoteTrip, quotesOfOwner } from "./quote-owner";
import type { Booking, ISODate, Lead, Payment } from "./types";

/**
 * Trạng thái của 1 bản chương trình ở phía khách — một nơi quyết định cho trang /p, bản in và lúc khách bấm:
 * OPEN xác nhận được · CONFIRMED đã đồng ý, chưa có tiền cọc · BOOKED đã nhận cọc · CANCELLED booking huỷ ·
 * REPLACED có bản mới hơn · EXPIRED hết hạn giá · CLOSED bản nháp / không dùng.
 */
export type ProgramState = "OPEN" | "CONFIRMED" | "BOOKED" | "CANCELLED" | "REPLACED" | "EXPIRED" | "CLOSED";

interface ProgramDb {
  quotes: Quote[];
  requests: Lead[];
  bookings: Booking[];
  settings: { quoteValidDays?: number };
}

export function programStatus(d: ProgramDb & { payments: Payment[] }, q: Quote, today: ISODate): { state: ProgramState; r?: Lead; b?: Booking; validUntil?: ISODate; newer?: Quote } {
  const { r, b } = quoteTrip(d, q);
  const validUntil = quoteValidUntil(q.validUntil, q.sentAt, d.settings.quoteValidDays ?? 14);
  const newer = quotesOfOwner(d.quotes, q).filter((x) => x.revision > q.revision && (x.status === "SENT" || x.status === "ACCEPTED")).at(-1);
  const agreed = q.status === "ACCEPTED" || !!q.customerConfirmedAt;
  const state: ProgramState =
    b?.status === "CANCELLED" ? "CANCELLED"
    : agreed ? (b && amountPaid(d.payments.filter((p) => p.bookingId === b.id)) > 0 ? "BOOKED" : "CONFIRMED")
    : q.status !== "SENT" ? "CLOSED"
    : newer ? "REPLACED"
    : isExpired(validUntil, today) ? "EXPIRED"
    : "OPEN";
  return { state, r, b, validUntil, newer };
}

/** Khách nhắn sửa / xin báo lại giá được ở các trạng thái này */
export const canAskChange = (s: ProgramState) => s === "OPEN" || s === "EXPIRED" || s === "CONFIRMED" || s === "BOOKED";
