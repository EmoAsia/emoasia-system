import type { ID, ISODate, PaymentKind } from "../types";

/** Tỉ giá khi Thông số chưa có */
export const DEFAULT_USD_RATE = 25_500;

/** Loại giao dịch tiền — bảng `fin_txn` (docs/ACCOUNTING-BASIC.md) */
export const TXN_KINDS = [
  "CUSTOMER_IN", "CUSTOMER_REFUND", "SUPPLIER_PAY", "SUPPLIER_REFUND", "EXPENSE", "INCOME", "TRANSFER", "GUIDE_ADVANCE", "GUIDE_SPEND", "GUIDE_RETURN",
] as const;
export type TxnKind = (typeof TXN_KINDS)[number];

export interface FinTxn {
  id: ID;
  date: ISODate;
  kind: TxnKind;
  /** Quỹ (chuyển quỹ: quỹ chuyển đi) */
  accountId?: ID;
  /** Chuyển quỹ: quỹ nhận */
  toAccountId?: ID;
  /** VND, luôn > 0 */
  amount: number;
  currency: "VND" | "USD";
  originalAmount?: number;
  fxRate?: number;
  method?: string;
  /** Tiền khách: cọc / phần còn lại */
  payKind?: Exclude<PaymentKind, "REFUND">;
  categoryId?: ID;
  bookingId?: ID;
  opsServiceId?: ID;
  invoiceId?: ID;
  /** Guide (tạm ứng / chi / hoàn ứng); ở tiền khách = guide thu hộ, tiền nằm ở guide tới khi quyết toán */
  resourceId?: ID;
  batchId?: ID;
  /** D26: ghi từ đề nghị thanh toán (Đã chi) */
  paymentRequestId?: ID;
  /** Khoản chi sinh từ "Đã trả lương" — bỏ ở Nhân sự › Bảng lương, không huỷ ở Thu chi */
  payrollId?: ID;
  ref?: string;
  counterparty?: string;
  note?: string;
  /** Chi / Thu khác: tháng ghi nhận YYYY-MM (Báo cáo tháng); trống = theo ngày giao dịch */
  recognizedMonth?: string;
  /** Chi / Thu khác: có hoá đơn / chứng từ */
  hasInvoice?: boolean;
  /** Link chứng từ (hoá đơn, uỷ nhiệm chi…) */
  attachment?: string;
  /** D26: tiền vào do người không có quyền tài chính ghi (tiền khách, NCC hoàn, guide hoàn ứng) → chờ Kế toán xác nhận, chưa tính vào số liệu */
  needsConfirm?: boolean;
  confirmedAt?: string;
  confirmedById?: ID;
  /** Kế toán "Chưa thấy tiền" (lý do); sales kiểm tra rồi huỷ / ghi lại */
  flagNote?: string;
  flaggedAt?: string;
  flaggedById?: ID;
  voidedAt?: string;
  voidedById?: ID;
  voidReason?: string;
  createdById?: ID;
  createdAt?: string;
}

/** Loại quỹ tạo ở Quỹ & danh mục; PREPAID = tiền trả trước ở một NCC, app tự tạo từ hồ sơ NCC */
export const FIN_ACCOUNT_KINDS = ["CASH", "BANK", "GATEWAY", "POS", "PERSONAL"] as const;
export type FinAccountKind = (typeof FIN_ACCOUNT_KINDS)[number] | "PREPAID";

/** Quỹ tiền */
export interface FinAccount {
  id: ID;
  name: string;
  kind: FinAccountKind;
  currency: "VND" | "USD";
  /** Người giữ (thủ quỹ / chủ TK cá nhân) */
  holder?: string;
  /** Trả trước NCC: tiền đang nằm ở NCC này, chỉ dùng để trả đúng NCC đó, không tính vào tiền công ty đang có */
  supplierId?: ID;
  /** Phương thức thanh toán đổ vào quỹ này — gợi ý quỹ khi ghi / xác nhận tiền khách (db/0167) */
  methods?: string[];
  /** Số dư đầu kỳ tại ngày bắt đầu (theo tiền tệ của quỹ) */
  openingBalance: number;
  openingDate?: ISODate;
  ledgerCode?: string;
  active: boolean;
  sort: number;
  note?: string;
}

export const PL_GROUPS = ["SELLING", "ADMIN", "FINANCE", "OTHER", "NON_PL"] as const;
export type PlGroup = (typeof PL_GROUPS)[number];

/** Danh mục thu chi công ty */
export interface FinCategory {
  id: ID;
  name: string;
  direction: "IN" | "OUT";
  plGroup: PlGroup;
  /** Mã TK kế toán (để trống được — dùng khi có module Kế toán) */
  ledgerCode?: string;
  active: boolean;
  sort: number;
  systemKey?: string;
  /** Lương ghi tay: chỉ tính vào lãi lỗ ở tháng chưa có bảng lương */
  isPayroll?: boolean;
  note?: string;
}
