import { diffDays, fmtDate } from "./dates";
import type { ISODate, Traveller } from "./types";

/** Sinh nhật khách rơi vào ngày tour: điều hành đặt bánh, guide chúc mừng (docs/BOOKING.md) */
export interface TripBirthday { travellerId: string; name: string; date: ISODate; /** Tuổi tròn vào ngày đó */ age: number; /** Ngày thứ mấy của tour */ day: number; done: boolean }

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Tính từ ngày sinh + ngày tour mỗi lần xem nên đổi ngày tour là đúng ngay. Sinh 29/02: năm không nhuận tính 28/02 */
export function tripBirthdays(travellers: Pick<Traveller, "id" | "name" | "dob" | "birthdayDone">[], trip: { startDate: ISODate; endDate: ISODate }): TripBirthday[] {
  const out: TripBirthday[] = [];
  const from = Number(trip.startDate.slice(0, 4)), to = Number(trip.endDate.slice(0, 4));
  for (const t of travellers) {
    const m = t.dob?.match(/^(\d{4})-(\d{2}-\d{2})$/);
    if (!m) continue;
    for (let y = from; y <= to; y++) {
      const date = `${y}-${m[2] === "02-29" && !leap(y) ? "02-28" : m[2]}`, age = y - Number(m[1]);
      // Năm sinh = năm đi (em bé mới sinh, hoặc ngày sinh gõ nhầm năm) không phải sinh nhật
      if (age > 0 && date >= trip.startDate && date <= trip.endDate) out.push({ travellerId: t.id, name: t.name, date, age, day: diffDays(trip.startDate, date) + 1, done: t.birthdayDone === date });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

export const birthdayText = (b: Pick<TripBirthday, "name" | "date" | "age">) => `${fmtDate(b.date).slice(0, 5)} ${b.name} (${b.age} tuổi)`;

/** Đoạn thêm vào thông báo cho điều hành khi vừa biết ngày sinh; không có sinh nhật trong tour → "" */
export function birthdayNotice(travellers: Parameters<typeof tripBirthdays>[0], trip: { startDate: ISODate; endDate: ISODate }): string {
  const xs = tripBirthdays(travellers, trip);
  return xs.length ? `. Sinh nhật trong tour: ${xs.map(birthdayText).join(", ")}` : "";
}
