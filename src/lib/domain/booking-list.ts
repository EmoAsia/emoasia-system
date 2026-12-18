import { diffDays } from "./dates";
import type { BookingStatus, ISODate } from "./types";

/** Nhóm dòng danh sách Bookings theo thời gian đi — theo thứ tự hiện */
export const TIME_GROUPS = ["ONGOING", "WEEK", "MONTH", "LATER", "ENDED", "CANCELLED"] as const;
export type TimeGroup = (typeof TIME_GROUPS)[number];
export const TIME_GROUP_LABEL: Record<TimeGroup, string> = {
  ONGOING: "Đang đi",
  WEEK: "7 ngày tới",
  MONTH: "30 ngày tới",
  LATER: "Sau đó",
  ENDED: "Đã kết thúc",
  CANCELLED: "Huỷ",
};

export function timeGroup(r: { status: BookingStatus; startDate: ISODate; endDate: ISODate }, today: ISODate): TimeGroup {
  if (r.status === "CANCELLED") return "CANCELLED";
  if (r.endDate < today) return "ENDED";
  if (r.startDate <= today) return "ONGOING";
  const until = diffDays(today, r.startDate);
  return until <= 7 ? "WEEK" : until <= 30 ? "MONTH" : "LATER";
}

/** Tiền khách đã thu theo loại (Cọc / Thanh toán còn lại): tổng, ngày (đầu – cuối), hình thức */
export interface PayPart {
  amount: number;
  /** Ngày thu đầu tiên / cuối cùng ("" nếu chưa thu) */
  first: ISODate | "";
  last: ISODate | "";
  methods: string[];
}

export function payPart(payments: { date: ISODate; amount: number; method?: string; kind: string }[], kind: "DEPOSIT" | "BALANCE"): PayPart {
  const list = payments.filter((p) => p.kind === kind).sort((a, b) => a.date.localeCompare(b.date));
  return {
    amount: list.reduce((t, p) => t + p.amount, 0),
    first: list[0]?.date ?? "",
    last: list[list.length - 1]?.date ?? "",
    methods: [...new Set(list.map((p) => p.method?.trim()).filter((m): m is string => !!m))],
  };
}
