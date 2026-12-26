import type {
  BookingStatus, DocumentKind, OpsStatus, PaymentKind, ProfitRate, RequestStatus, Role, ServiceCategory, ServiceStatus, Team,
} from "./types";

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  SALES_MANAGER: "Sales Manager",
  OPS_MANAGER: "Ops Manager",
  SALES: "Sales",
  OPERATOR: "Ops",
  MARKETING: "Marketing",
  ACCOUNTANT: "Accountant",
  USER: "User",
};

export const TEAM_LABEL: Record<Team, string> = {
  IT: "IT",
  ACCOUNTING: "Accounting",
  SALES: "Sales",
  OPS: "Ops",
  MARKETING: "Marketing",
};

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  NEW: "Mới",
  CONTACTED: "Đã liên hệ",
  QUOTED: "Đã gửi báo giá",
  FOLLOW_UP: "Đang follow up",
  WON: "Đã chốt",
  LOST: "Không chốt",
};

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  ACTIVE: "Đang chạy",
  CANCELLED: "Đã huỷ",
};

export const OPS_STATUS_LABEL: Record<OpsStatus, string> = {
  NOT_SENT: "Chưa gửi điều hành",
  IN_PROGRESS: "Đang điều",
  COMPLETED: "Hoàn tất",
};

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  HOTEL: "Khách sạn / Tàu ngủ đêm",
  TRANSPORT: "Tour riêng / Xe riêng",
  GUIDE: "Guide",
  JOIN_TOUR: "Tour ghép / Xe ghép",
  MEAL: "Bữa ăn",
  VISA: "Visa / Fast track",
  FLIGHT: "Vé máy bay / Tàu",
  TICKET: "Vé thắng cảnh",
  OTHER: "Dịch vụ khác",
  CANCELLATION: "Phí huỷ NCC",
};

export const SERVICE_STATUS_LABEL: Record<ServiceStatus, string> = {
  PENDING: "Chưa đặt",
  REQUESTED: "Đã gửi yêu cầu",
  ON_HOLD: "NCC giữ chỗ",
  WAITLIST: "Chờ chỗ",
  BOOKED: "Đã xác nhận",
  DECLINED: "NCC từ chối",
  CANCELLED: "Huỷ",
};

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = {
  DEPOSIT: "Cọc",
  BALANCE: "Thanh toán còn lại",
  REFUND: "Hoàn tiền",
};

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  PRICING: "Bảng tính giá",
  PROGRAM: "Chương trình",
  INVOICE: "Invoice",
  FOLDER: "Folder Drive",
  OTHER: "Khác",
};

export const VAT_LABEL: Record<import("./types").VatOption, string> = { VAT: "Có VAT", NO_VAT: "Không VAT" };

// ---------------- Kế toán (F1–F3) ----------------


// ---------------- Tài chính (module finance) ----------------
export const TXN_KIND_LABEL: Record<import("./finance/types").TxnKind, string> = {
  CUSTOMER_IN: "Tiền khách",
  CUSTOMER_REFUND: "Hoàn tiền khách",
  SUPPLIER_PAY: "Trả NCC",
  SUPPLIER_REFUND: "NCC hoàn tiền",
  EXPENSE: "Chi công ty",
  INCOME: "Thu khác",
  TRANSFER: "Chuyển quỹ",
  GUIDE_ADVANCE: "Tạm ứng guide",
  GUIDE_SPEND: "Guide chi",
  GUIDE_RETURN: "Guide hoàn ứng",
};

export const FIN_ACCOUNT_KIND_LABEL: Record<import("./finance/types").FinAccountKind, string> = {
  CASH: "Tiền mặt",
  BANK: "Ngân hàng",
  GATEWAY: "Cổng thanh toán",
  POS: "POS",
  PERSONAL: "TK cá nhân",
  PREPAID: "Trả trước NCC",
};

export const PL_GROUP_LABEL: Record<import("./finance/types").PlGroup, string> = {
  SELLING: "Chi phí bán hàng",
  ADMIN: "Chi phí quản lý",
  FINANCE: "Tài chính",
  OTHER: "Khác",
  NON_PL: "Không tính lãi lỗ",
};

export const PROFIT_RATE_LABEL: Record<ProfitRate, string> = { RECEIVED: "Theo VND thực nhận", BOOKING: "Theo tỷ giá booking" };
