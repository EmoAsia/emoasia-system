export const ROLES = {
  ADMIN: "Quản trị",
  MANAGER: "Quản lý",
  SALES: "Sales",
  OPERATOR: "Điều hành",
  MARKETING: "Marketing",
} as const;
export type Role = keyof typeof ROLES;

export const REQUEST_STATUS = {
  NEW: "Mới",
  CONTACTED: "Đã liên hệ",
  QUOTED: "Đã gửi báo giá",
  FOLLOW_UP: "Đang follow up",
  WON: "Đã chốt",
  LOST: "Không chốt",
} as const;

export const BOOKING_STATUS = {
  PENDING: "Pending",
  RECEIVED: "Received",
  DONE: "Done",
  CANCELLED: "Cancelled",
} as const;

export const OPS_STATUS = {
  NONE: "Chưa điều",
  BOOKING: "Đang đặt",
  BOOKED: "Booked",
  DONE: "Hoàn thành",
} as const;

export const SERVICE_CATEGORY = {
  HOTEL: "Khách sạn",
  TRANSPORT: "Tour riêng / Xe riêng",
  GUIDE: "Guide",
  JOIN_TOUR: "Tour ghép / Xe ghép",
  FLIGHT: "Vé máy bay / Tàu",
  OTHER: "Dịch vụ khác",
} as const;

export const SERVICE_STATUS = {
  PENDING: "Pending",
  BOOKED: "Đã đặt",
  CANCELLED: "Huỷ",
} as const;

export const PAYMENT_METHODS = ["Wise", "9pay", "Western Union", "Bank Transfer", "Bank Transfer cá nhân", "Tiền mặt", "PayPal", "Khác"];
export const REQUEST_SOURCES = ["FB Ads", "Fanpage", "Whatsapp", "Website", "Email", "Tripadvisor", "Giới thiệu", "Khách cũ", "B2B", "Khác"];
export const TASK_STATUS = { PENDING: "Pending", DOING: "Doing", DONE: "Done" } as const;

export const SETTING_DEFAULTS: Record<string, { label: string; value: string }> = {
  estimatedProfitRate: { label: "Tỷ lệ lợi nhuận ước tính khi chưa có chi phí (UT)", value: "0.14" },
  minMarginB2C: { label: "Biên lợi nhuận tối thiểu B2C (%)", value: "17" },
  minMarginGroup10: { label: "Biên lợi nhuận đoàn ≥10 pax (%)", value: "15" },
  minMarginGroup20: { label: "Biên lợi nhuận đoàn >20 pax (%)", value: "12" },
  usdRate: { label: "Tỉ giá USD → VND", value: "25500" },
  minDepositPercent: { label: "Cọc tối thiểu (% land tour)", value: "30" },
};

export function label<T extends Record<string, string>>(map: T, key: string | null | undefined) {
  if (!key) return "";
  return (map as Record<string, string>)[key] ?? key;
}
