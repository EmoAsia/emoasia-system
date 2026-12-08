import type { AdjustmentKind, CashLine, FinAccountKind, FinDirection, FinEntryKind, GuideLedgerKind, InvoiceState, PlGroup } from "./accounting";
import type { SettlementStatus } from "./types";
import type {
  BookingStatus, DocumentKind, OpsStatus, PaymentKind, RequestStatus, Role, ServiceCategory, ServiceStatus, Team,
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
  PENDING: "Pending",
  RECEIVED: "Received",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

export const OPS_STATUS_LABEL: Record<OpsStatus, string> = {
  NOT_SENT: "Chưa nhận",
  IN_PROGRESS: "Đang điều",
  COMPLETED: "Điều xong",
};

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  HOTEL: "Khách sạn / Tàu ngủ đêm",
  TRANSPORT: "Tour riêng / Xe riêng",
  GUIDE: "Guide",
  JOIN_TOUR: "Tour ghép / Xe ghép",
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

export const FIN_ACCOUNT_KIND_LABEL: Record<FinAccountKind, string> = {
  CASH: "Tiền mặt",
  BANK: "Ngân hàng",
  GATEWAY: "Cổng thanh toán",
  POS: "POS thẻ",
  PERSONAL: "TK cá nhân",
};

export const GUIDE_LEDGER_KIND_LABEL: Record<GuideLedgerKind, string> = {
  ADVANCE: "Tạm ứng cho guide",
  SPEND: "Guide chi hộ",
  RETURN: "Guide nộp lại",
  TOPUP: "Công ty trả thêm guide",
};

export const ADJUSTMENT_KIND_LABEL: Record<AdjustmentKind, string> = {
  EXTRA: "Thu thêm của khách",
  DISCOUNT: "Giảm giá cho khách",
  CANCEL_FEE: "Phí huỷ khách chịu",
};

export const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, string> = {
  OPEN: "Chưa quyết toán",
  SUBMITTED: "Chờ duyệt",
  APPROVED: "Đã quyết toán",
};

export const FIN_ENTRY_KIND_LABEL: Record<FinEntryKind, string> = {
  OPENING: "Số dư đầu kỳ",
  TRANSFER: "Chuyển quỹ",
  OTHER_IN: "Thu khác",
  OTHER_OUT: "Chi khác",
  BANK_FEE: "Phí ngân hàng",
};

export const PL_GROUP_LABEL: Record<PlGroup, string> = {
  SELLING: "Chi phí bán hàng",
  ADMIN: "Chi phí quản lý",
  FINANCE: "Tài chính",
  OTHER: "Thu nhập / chi phí khác",
  NON_PL: "Không vào lãi lỗ",
};

export const FIN_DIRECTION_LABEL: Record<FinDirection, string> = { IN: "Thu", OUT: "Chi" };

export const CASH_LINE_KIND_LABEL: Record<CashLine["kind"], string> = {
  ...FIN_ENTRY_KIND_LABEL,
  PAYMENT: "Thu khách",
  PAYMENT_FEE: "Phí thu tiền",
  REFUND: "Hoàn tiền khách",
  SUPPLIER: "Trả NCC",
  GUIDE_ADVANCE: "Tạm ứng guide",
  GUIDE_RETURN: "Guide nộp lại",
  GUIDE_TOPUP: "Trả thêm guide",
};

export const INVOICE_STATE_LABEL: Record<InvoiceState, string> = {
  NOT_REQUIRED: "Không lấy VAT",
  UNKNOWN: "Chưa rõ",
  PENDING: "Chờ xuất",
  ISSUED: "Đã xuất",
};
