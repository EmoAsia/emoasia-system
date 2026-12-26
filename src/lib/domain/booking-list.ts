import { addDays, diffDays } from "./dates";
import type { DepositState } from "./booking-state";
import type { BookingStatus, ISODate, OpsStatus } from "./types";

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

/** Cột của view Board ở Bookings — chặng hiện tại của booking (booking huỷ không có cột) */
export const BOOKING_COLUMNS = ["HOLD", "UNPAID", "NOT_SENT", "OPERATING", "TRAVELING", "ENDED", "COMPLETED"] as const;
export type BookingColumn = (typeof BOOKING_COLUMNS)[number];
export const BOOKING_COLUMN_LABEL: Record<BookingColumn, string> = {
  HOLD: "Giữ chỗ",
  UNPAID: "Chưa cọc",
  NOT_SENT: "Chưa gửi điều hành",
  OPERATING: "Đang điều",
  TRAVELING: "Đang đi",
  ENDED: "Đã về, chưa hoàn tất",
  COMPLETED: "Hoàn tất",
};

export function bookingColumn(b: { status: BookingStatus; holdUntil?: string; depositState: DepositState; opsStatus: OpsStatus; startDate: ISODate; endDate: ISODate }, today: ISODate): BookingColumn | null {
  if (b.status === "CANCELLED") return null;
  if (b.holdUntil) return "HOLD";
  if (b.opsStatus === "COMPLETED") return "COMPLETED";
  if (b.endDate < today) return "ENDED";
  if (b.startDate <= today) return "TRAVELING";
  if (b.depositState !== "PAID") return "UNPAID";
  return b.opsStatus === "NOT_SENT" ? "NOT_SENT" : "OPERATING";
}

/** Margin bất thường còn kịp sửa: chưa hoàn tất tour, chưa về quá 30 ngày. Dùng chung cho Tổng quan và bộ lọc ở Bookings */
export const marginToCheck = (r: { status: BookingStatus; opsStatus: OpsStatus; endDate: ISODate }, flag: string | null | undefined, today: ISODate) =>
  !!flag && r.status !== "CANCELLED" && r.opsStatus !== "COMPLETED" && r.endDate >= addDays(today, -30);
