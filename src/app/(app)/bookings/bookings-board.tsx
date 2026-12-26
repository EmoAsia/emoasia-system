"use client";

import { Board, type BoardCard } from "@/components/board";
import { BOOKING_COLUMN_LABEL, BOOKING_COLUMNS, type BookingColumn } from "@/lib/domain/booking-list";

const ACCENT: Record<BookingColumn, string> = {
  HOLD: "bg-amber-300", UNPAID: "bg-amber-500", NOT_SENT: "bg-sky-500", OPERATING: "bg-indigo-500", TRAVELING: "bg-violet-500", ENDED: "bg-rose-400", COMPLETED: "bg-emerald-500",
};
const COLUMNS = BOOKING_COLUMNS.map((id) => ({ id, label: BOOKING_COLUMN_LABEL[id], accent: ACCENT[id] }));
/** "Xem tất cả" của cột dài → List lọc gần đúng cột đó */
const LIST: Record<BookingColumn, string> = {
  HOLD: "tab=all&quick=hold", UNPAID: "tab=active&quick=deposit", NOT_SENT: "tab=active&quick=notsent", OPERATING: "tab=active&f.opsStatus=IN_PROGRESS",
  TRAVELING: "tab=active&quick=running", ENDED: "tab=all&quick=unclosed", COMPLETED: "tab=all&f.opsStatus=COMPLETED",
};

/** Bookings · view Board: cột suy từ hạn giữ chỗ, tiền cọc, điều hành và ngày đi nên không kéo thả */
export function BookingsBoard({ cols, totals, listQuery }: { /** Bộ lọc đang chọn, thêm vào link "xem tất cả" sang List */ listQuery: string; cols: Record<BookingColumn, BoardCard[]>; totals: Record<BookingColumn, { n: number; value: number }> }) {
  return <Board columns={COLUMNS} cols={cols} totals={totals} allHref={(id) => `/bookings?${LIST[id]}${listQuery}`} />;
}
