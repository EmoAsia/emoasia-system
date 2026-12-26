import { addDays, diffDays } from "./dates";
import type { QuoteDay } from "./quote";
import type { Booking, ISODate, OpsService } from "./types";

export interface TripDay {
  date: ISODate;
  dayNo: number;
  title?: string;
  meals?: string;
  /** Nơi nghỉ đêm: theo chương trình, không có thì theo khách sạn / tàu trong dịch vụ */
  overnight?: string;
  services: OpsService[];
}

/** Ngày nhập sai (vd. năm về lệch) không được dựng hàng trăm dòng */
const MAX_DAYS = 60;

/**
 * Lịch chuyến đi ở Tổng quan booking: mỗi ngày gồm chương trình (bản chính) + dịch vụ của ngày đó.
 * Khách sạn / tàu hiện ở mọi đêm ở lại. `other`: dịch vụ chưa có ngày hoặc ngoài ngày tour.
 */
export function tripDays(
  b: Pick<Booking, "startDate" | "endDate">,
  program: Pick<QuoteDay, "dayNo" | "title" | "meals" | "overnight">[],
  services: OpsService[],
  /** Ngày 1 của chương trình trên lịch (`programStart`); trống = ngày đến */
  programFrom: ISODate = b.startDate,
): { days: TripDay[]; other: OpsService[] } {
  const live = services
    .filter((s) => s.status !== "CANCELLED" && s.category !== "CANCELLATION")
    .sort((x, y) => (x.date ?? "9999").localeCompare(y.date ?? "9999"));
  const n = Math.min(MAX_DAYS, Math.max(1, diffDays(b.startDate, b.endDate) + 1));
  const used = new Set<string>();
  const offset = diffDays(programFrom, b.startDate);
  const days = Array.from({ length: n }, (_, i): TripDay => {
    const date = addDays(b.startDate, i);
    const p = program.find((x) => x.dayNo === i + 1 + offset);
    const nights = (s: OpsService) => s.category === "HOTEL" && !!s.checkOut && !!s.date && s.checkOut > s.date;
    const list = live.filter((s) => !!s.date && (nights(s) ? s.date <= date && date < s.checkOut! : s.date === date));
    list.forEach((s) => used.add(s.id));
    const hotel = list.find((s) => s.category === "HOTEL");
    return {
      date, dayNo: i + 1,
      title: p?.title || undefined,
      meals: p?.meals || undefined,
      overnight: p?.overnight || hotel?.supplierName || hotel?.description,
      services: list,
    };
  });
  return { days, other: live.filter((s) => !used.has(s.id)) };
}
