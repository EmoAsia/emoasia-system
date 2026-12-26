import { itineraryLink } from "@/lib/domain/quote";
import { handoffChecklist, type CheckItem } from "@/lib/domain/ops";
import type { Booking } from "@/lib/domain/types";
import type { db } from "./repo";

/** Danh sách kiểm tra cho hộp thoại "Gửi điều hành" (chỉ cảnh báo) */
export function handoffChecks(d: Awaited<ReturnType<typeof db>>, b: Booking, f: { paid: number; awaiting: number }): CheckItem[] {
  // Chương trình soạn trong app luôn có ít nhất 1 ngày; làm ngoài app thì phải có link
  const main = d.quotes.find((x) => x.id === b.acceptedQuoteId);
  return handoffChecklist({
    booking: b,
    travellers: d.travellers.filter((t) => t.bookingId === b.id),
    flights: d.flights.filter((f) => f.bookingId === b.id),
    services: d.services.filter((s) => s.bookingId === b.id),
    hasProgram: (!!main && (main.itinerarySource !== "LINK" || !!itineraryLink(main))) || d.documents.some((x) => x.bookingId === b.id && x.kind === "PROGRAM"),
    paid: f.paid,
    awaiting: f.awaiting,
  });
}
