import { isHolding, isReleased } from "./booking-state";
import { diffDays } from "./dates";
import type { Booking, ISODate, Lead } from "./types";

/**
 * "Chuyến đi" = request (gốc, luôn có) + booking (khi đã chốt).
 * Giai đoạn suy ra từ trạng thái request / booking / điều hành và ngày đi.
 */
export const TRIP_STAGES = ["LEAD", "QUOTE", "WON", "OPS", "TRAVELING", "DONE"] as const;
export type TripStage = (typeof TRIP_STAGES)[number] | "HOLD" | "LOST" | "CANCELLED";

export const TRIP_STAGE_LABEL: Record<TripStage, string> = {
  LEAD: "Lead",
  QUOTE: "Itinerary & Pricing",
  HOLD: "Giữ chỗ",
  WON: "Đã chốt",
  OPS: "Điều hành",
  TRAVELING: "Đang đi",
  DONE: "Hoàn tất",
  LOST: "Không chốt",
  CANCELLED: "Đã huỷ",
};

/** Giai đoạn của booking (đang giữ chỗ / đã chốt) */
export function bookingStage(b: Booking, today: ISODate): TripStage {
  if (b.status === "CANCELLED") return "CANCELLED";
  if (isHolding(b)) return "HOLD";
  if (diffDays(b.endDate, today) > 0) return "DONE";
  if (b.startDate <= today) return "TRAVELING";
  if (b.opsStatus !== "NOT_SENT") return "OPS";
  return "WON";
}

export function tripStage(r: Lead, b: Booking | undefined, today: ISODate): TripStage {
  if (b && !isReleased(b)) return bookingStage(b, today);
  if (r.status === "LOST") return "LOST";
  if (r.status === "NEW" || r.status === "CONTACTED") return "LEAD";
  return "QUOTE";
}

export interface NextStep {
  label: string;
  /** Gợi ý ngắn cho người dùng */
  hint: string;
  kind: "follow_up" | "convert" | "send_to_ops" | "open_ops" | "payment" | "review" | "none";
}

/** Gợi ý "bước tiếp theo" theo giai đoạn (theo quy trình Guideline) */
export function nextStep(stage: TripStage, opts: { receivable?: number; quoteSent?: boolean } = {}): NextStep {
  switch (stage) {
    case "LEAD":
      return { label: "Ghi liên hệ / follow-up", hint: "Liên hệ khách trong 1–2 giờ, gửi báo giá trong ngày (≤ 15 giờ)", kind: "follow_up" };
    case "QUOTE":
      return { label: "Chốt booking", hint: opts.quoteSent ? "Follow-up đến khi khách xác nhận" : "Gửi báo giá & chương trình cho khách", kind: "convert" };
    case "HOLD":
      return { label: "Gửi điều hành", hint: "Điều hành giữ phòng / tàu tới hạn giữ; khách cọc thì booking tự thành đã chốt", kind: "send_to_ops" };
    case "WON":
      return { label: "Gửi điều hành", hint: "Nhận cọc, điền Booking form (dịch vụ, danh sách khách, phòng) rồi gửi điều hành", kind: "send_to_ops" };
    case "OPS":
      return { label: "Mở phiếu điều tour", hint: "Điều hành đặt dịch vụ; sales bổ sung thông tin đoàn, gửi xác nhận cuối và nhắc khách trước 7 ngày", kind: "open_ops" };
    case "TRAVELING":
      return (opts.receivable ?? 0) > 0
        ? { label: "Thu tiền còn lại", hint: "Khách thanh toán phần còn lại ngày đầu đến Việt Nam", kind: "payment" }
        : { label: "Hỏi thăm khách", hint: "Chăm sóc khách trong tour", kind: "none" };
    case "DONE":
      return { label: "Xin review", hint: "Cảm ơn khách, xin feedback và review Tripadvisor / Google", kind: "review" };
    default:
      return { label: "", hint: "", kind: "none" };
  }
}
