import type { AiModels } from "./ai-models";
/**
 * Kiểu dữ liệu nghiệp vụ. Mọi entity có `id` riêng; quan hệ luôn trỏ tới `id`,
 * không bao giờ dùng `code` (code có thể đổi) — xem docs/DESIGN.md D8.
 * Ngày lưu dạng chuỗi ISO `YYYY-MM-DD` (không giờ) để tránh lệch múi giờ.
 */

import type { HrSettings } from "../hr/calendar";
import type { ContractSettings } from "../hr/contract";
import type { LostCode } from "./lost";
import type { Channel } from "./channel";

export type ISODate = string;
export type ID = string;

export const ROLES = ["ADMIN", "MANAGER", "SALES_MANAGER", "OPS_MANAGER", "SALES", "OPERATOR", "MARKETING", "ACCOUNTANT", "USER"] as const;
export type Role = (typeof ROLES)[number];

/** Team (nhiều team / người). Team OPS: được gán làm điều hành phụ trách và có quyền điều hành. */
export const TEAMS = ["IT", "ACCOUNTING", "SALES", "OPS", "MARKETING"] as const;
export type Team = (typeof TEAMS)[number];

export type LoginMethod = "google" | "password";

/** Tỷ lệ hoa hồng của booking chốt trước ngày `before` (0.08 = 8%) */
export interface RateChange { before: string; solo: number; main: number; support: number }

export interface User {
  id: ID;
  email: string;
  name: string;
  /** Tên gửi khách (nick name); đọc qua `clientName` */
  nickname?: string;
  role: Role;
  teams: Team[];
  /** Mã sales trong sheet cũ: sales_5, sales_ani */
  salesCode?: string;
  /** Ký hiệu trong code tour: S5, AN */
  codeTag?: string;
  /** Tỷ lệ hoa hồng trên lợi nhuận (0.08 = 8%) */
  rateSolo: number;
  ratePairMain: number;
  ratePairSub: number;
  /** Tỷ lệ cũ, xếp theo ngày tăng dần: booking chốt trước `before` dùng dòng đó. Đọc qua `ratesAt` */
  rateHistory?: RateChange[];
  /** KPI doanh thu bắt buộc / tháng (VND) */
  kpiTarget: number;
  /** WhatsApp liên hệ khách (hiện trên chương trình) */
  whatsapp?: string;
  loginMethods: LoginMethod[];
  active: boolean;
  /** Bắt buộc đổi mật khẩu ở lần đăng nhập tới (mật khẩu tạm) */
  mustChangePassword?: boolean;
  hasPassword?: boolean;
  lastLoginAt?: string;
}

export const REQUEST_STATUSES = ["NEW", "CONTACTED", "QUOTED", "FOLLOW_UP", "WON", "LOST"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export interface Lead {
  id: ID;
  code?: string;
  salesId?: ID;
  customerName: string;
  email?: string;
  phone?: string;
  nationality?: string;
  refPackage?: string;
  /** Tour / chương trình mẫu khách quan tâm (ô Ref package) */
  tourProductId?: string;
  /** Thời gian đi khách ghi tự do: "dec", "April 19 to 25" */
  travelDateText?: string;
  travelStart?: ISODate;
  customerType?: string;
  /** Kênh bán (channel.ts); DB mặc định B2C. Booking của request luôn cùng kênh, cùng đối tác */
  channel?: Channel;
  /** Đại lý gửi khách (hồ sơ khách có `agency`), chỉ khi B2B */
  partnerId?: ID;
  receivedAt: ISODate;
  /** Số khách; khách nói một khoảng "4–6" thì đây là số ít nhất, `paxMax` là số nhiều nhất */
  pax?: number;
  paxMax?: number;
  days?: number;
  star?: string;
  customerNotes?: string;
  source?: string;
  /** Ads ID quảng cáo Facebook khách bấm để nhắn (từ Pancake) */
  adId?: string;
  quoteSentAt?: ISODate;
  status: RequestStatus;
  nextFollowUpAt?: ISODate;
  /** Nhóm lý do không chốt (domain/lost.ts), kèm ghi chú và ngày đóng */
  lostCode?: LostCode;
  lostReason?: string;
  lostAt?: ISODate;
  /** Sao: sales tự đánh dấu khách ưu tiên */
  priority?: boolean;
  bookingId?: ID;
  customerId?: ID;
  legacySource?: "OLD" | "2026";
}

export const FOLLOW_UP_CHANNELS = ["CALL", "WHATSAPP", "EMAIL", "CHAT", "OTHER"] as const;
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number];

export interface FollowUp {
  id: ID;
  requestId: ID;
  date: ISODate;
  feedback: string;
  byId?: ID;
  /** Kênh liên hệ (không bắt buộc) */
  channel?: FollowUpChannel;
  /** Khách không trả lời lần này */
  noReply?: boolean;
  /** ISO, để giới hạn sửa / xoá trong 24 giờ */
  createdAt?: string;
}

export const DOCUMENT_KINDS = ["PRICING", "PROGRAM", "INVOICE", "FOLDER", "OTHER"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export interface DocumentLink {
  id: ID;
  requestId?: ID;
  bookingId?: ID;
  kind: DocumentKind;
  /** RV1, RV2… */
  label?: string;
  url: string;
  createdAt: ISODate;
}

export const BOOKING_CURRENCIES = ["USD", "VND"] as const;
export type BookingCurrency = (typeof BOOKING_CURRENCIES)[number];

/** Chỉ lưu còn chạy hay đã huỷ; đã cọc / chưa cọc suy ra từ tiền (`depositState`), chặng theo ngày + opsStatus (`bookingColumn`) */
export const BOOKING_STATUSES = ["ACTIVE", "CANCELLED"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const CANCEL_REASONS = ["PLAN", "HEALTH", "OTHER_AGENT", "PRICE", "VISA_FLIGHT", "FORCE_MAJEURE", "NO_PAYMENT", "NO_SERVICE", "MISTAKE", "OTHER"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
/** Tình trạng 1 dịch vụ ngay trước khi huỷ booking (Khôi phục trả lại). `dropped` = huỷ luôn vì chưa đụng tới NCC */
export interface CancelUndo { id: ID; status: ServiceStatus; pendingAction?: "CHANGE" | "CANCEL" | null; pendingDetail?: unknown; dropped?: boolean }

/** Trạng thái điều hành (D11) */
export const OPS_STATUSES = ["NOT_SENT", "IN_PROGRESS", "COMPLETED"] as const;
export type OpsStatus = (typeof OPS_STATUSES)[number];

export interface CommissionSnapshot {
  finalizedAt: ISODate;
  profit: number;
  mainRate: number;
  mainAmount: number;
  supportRate: number;
  supportAmount: number;
}

export interface Booking {
  id: ID;
  /** Số booking cố định EA26-0142 (DB cấp khi tạo, không đổi) — cho khách, invoice, Thu chi, khoá import */
  bookingNo: string;
  /** Code tour — nhãn nhận biết nhanh cho điều hành, đổi được */
  code: string;
  requestId?: ID;
  /** Kênh bán + đại lý gửi khách, như `Lead` */
  channel?: Channel;
  partnerId?: ID;
  /** Đại lý ăn chia (db/0212): % công ty chụp lúc gắn đại lý */
  sharePct?: number;
  /** Giá đại lý bán cho khách, theo tiền tệ booking. Có giá trị thì DB tự tính `landTourVN` = chi phí + phần công ty, tới khi Hoàn tất tour */
  partnerSell?: number;
  salesId: ID;
  supportSalesId?: ID;
  customerName: string;
  phone?: string;
  email?: string;
  nationality?: string;
  adults: number;
  children: number;
  /** Mốc tuổi lúc tạo booking (db/0194, guests.ts) */
  childFrom?: number;
  adultFrom?: number;
  /** Em bé: không tính vào số khách, có trong danh sách khách (guests.ts) */
  infants?: number;
  /** Ngày chốt (tháng tính KPI); đang giữ chỗ thì là ngày bắt đầu giữ, chốt xong ghi lại */
  closedAt: ISODate;
  /** Đang giữ chỗ tới ngày này (chưa phải booking chốt) — hỏi qua `isHolding` / `isSale` (booking-state.ts); chốt xong = trống */
  holdUntil?: ISODate;
  startDate: ISODate;
  endDate: ISODate;
  status: BookingStatus;
  landTourVN: number;
  landTourIntl: number;
  /** Giá bán vé máy bay (giá vốn nằm trong Phiếu điều tour) */
  airfare: number;
  /** Tiền tệ của 3 ô giá bán trên (db/0150; DB mặc định VND — thiếu = VND). Quy VND: bookingToVnd (finance) */
  currency?: BookingCurrency;
  /** Số VND / 1 USD, cố định theo booking (VND: 1) — quy VND cho lợi nhuận / hoa hồng / báo cáo */
  fxRate?: number;
  note?: string;
  // --- Huỷ (status = CANCELLED) ---
  cancelReason?: CancelReason;
  cancelNote?: string;
  /** Phí huỷ khách chịu, theo tiền tệ booking; thiếu (huỷ từ trước / import) = giữ hết số đã thu */
  cancelFee?: number;
  cancelledAt?: ISODate;
  cancelledById?: ID;
  cancelUndo?: CancelUndo[];
  // --- Điều hành ---
  opsStatus: OpsStatus;
  sentToOpsAt?: ISODate;
  opsCompletedAt?: ISODate;
  opsCompletedById?: ID;
  bkkStatus?: string;
  /** Việc còn lại của tour (điều hành ghi ở đầu phiếu điều tour) */
  opsTodo?: string;
  cutOffDate?: ISODate;
  flightsInfo?: string;
  visaInfo?: string;
  dietary?: string;
  otherNotes?: string;
  vatNote?: string;
  commissionSnapshot?: CommissionSnapshot;
  /** Điều hành phụ trách (O1) */
  opsOwnerId?: ID;
  /** Đã gửi xác nhận cuối (final confirmation) cho khách */
  finalConfirmationAt?: string;
  /** Link xác nhận cuối / voucher cho khách và phiếu guide (O3) */
  voucherToken?: string;
  guideToken?: string;
  /** Móc nối cho giai đoạn Báo giá (D13) */
  acceptedQuoteId?: ID;
  /** D24: ghi chú chung của Booking form cho điều hành */
  formNote?: string;
  /** Chương trình chính là file ngoài: link ở Tài liệu (document_link) */
  programDocId?: ID;
  // --- Hoàn tất tour ---
  /** Kế toán đã quyết toán (chỉ khi opsStatus = COMPLETED — hỏi qua `isSettled`) */
  settledAt?: string;
  settledById?: ID;
  /** Số liệu chụp lúc Hoàn tất tour (opsStatus = COMPLETED), chụp lại lúc Quyết toán */
  closeSnapshot?: CloseSnapshot;
  /** Số hoá đơn VAT đầu ra (chỉ ghi số, không tính thuế) */
  vatInvoiceNo?: string;
  // --- Hoá đơn đầu ra (F3) ---
  /** Khách lấy hoá đơn VAT? undefined = chưa rõ */
  vatRequired?: boolean;
  invoiceBuyerName?: string;
  invoiceTaxCode?: string;
  invoiceAddress?: string;
  invoiceEmail?: string;
}

/** Số liệu chụp lúc Hoàn tất tour / Quyết toán */
export interface CloseSnapshot {
  closedAt: string;
  revenue: number;
  cost: number;
  profit: number;
  /** Chênh tỷ giá, phí thanh toán đã thu nằm trong `revenue` */
  fx?: number;
  fee?: number;
  /** Tiền khách đã trả / đã trả NCC lúc chốt (để so) */
  paid: number;
  supplierPaid: number;
}

export const PAYMENT_KINDS = ["DEPOSIT", "BALANCE", "REFUND"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export interface Payment {
  id: ID;
  bookingId: ID;
  date: ISODate;
  /** Luôn quy ra VND */
  amount: number;
  currency: "VND" | "USD";
  originalAmount?: number;
  fxRate?: number;
  method?: string;
  kind: PaymentKind;
  note?: string;
  /** Quỹ nhận tiền (module Tài chính) */
  accountId?: ID;
  /** Invoice mà khoản này trả cho (booking có nhiều invoice) */
  invoiceId?: ID;
  createdAt?: string;
}

export interface Traveller {
  id: ID;
  bookingId: ID;
  name: string;
  sex?: string;
  dob?: string;
  passportNo?: string;
  nationality?: string;
  /** Ngày sinh nhật trong tour (YYYY-MM-DD) điều hành đã chuẩn bị — xem domain/birthday.ts */
  birthdayDone?: string;
  /** Ngày cấp hộ chiếu */
  passportIssued?: string;
  passportExpiry?: string;
  note?: string;
  /** Phòng (vd. "R1 DBL") cho rooming list */
  room?: string;
  /** Visa của khách này (VISA_STATUS_LABEL) */
  visaStatus?: VisaStatus;
}

export const VISA_STATUSES = ["EVISA_SELF", "COMPANY", "EXEMPT", "HAVE"] as const;
export type VisaStatus = (typeof VISA_STATUSES)[number];
export const VISA_STATUS_LABEL: Record<VisaStatus, string> = { EVISA_SELF: "Khách tự làm e-visa", COMPANY: "Công ty làm visa", EXEMPT: "Miễn visa", HAVE: "Đã có visa" };

/** Thứ tự theo sheet điều tour — dùng luôn làm thứ tự nhóm ở phiếu điều tour */
export const SERVICE_CATEGORIES = ["HOTEL", "TRANSPORT", "GUIDE", "JOIN_TOUR", "MEAL", "TICKET", "FLIGHT", "VISA", "OTHER", "CANCELLATION"] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export const SERVICE_STATUSES = ["PENDING", "REQUESTED", "ON_HOLD", "WAITLIST", "BOOKED", "DECLINED", "CANCELLED"] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const VAT_OPTIONS = ["VAT", "NO_VAT"] as const;
export type VatOption = (typeof VAT_OPTIONS)[number];

export interface OpsService {
  id: ID;
  bookingId: ID;
  category: ServiceCategory;
  supplierId?: ID;
  /** Guide trong danh bạ làm / mua hộ dịch vụ này (thay cho hồ sơ NCC) */
  resourceId?: ID;
  supplierName?: string;
  /** Khách tự đặt: không cần NCC, không tính tiền, coi như đã xong */
  selfBooked?: boolean;
  /** Đại lý trả thẳng NCC: vẫn là chi phí tour, không phải nợ NCC, trừ vào số đại lý phải chuyển */
  partnerPaid?: boolean;
  /** Ngày / check-in */
  date?: ISODate;
  checkOut?: ISODate;
  /** Giờ đón / bắt đầu, "HH:MM" */
  startTime?: string;
  region?: string;
  description: string;
  /** SL + hạng phòng / loại xe */
  detail?: string;
  status: ServiceStatus;
  bookingRef?: string;
  contactInfo?: string;
  /** Lái xe của dòng xe: tên · SĐT · biển số (khách và guide thấy) */
  driverInfo?: string;
  unitPrice: number;
  quantity: number;
  /** Hoá đơn VAT của NCC cho dịch vụ này; trống = chưa rõ */
  vat?: VatOption;
  note?: string;
  /** Móc nối cho giai đoạn Báo giá (D13) */
  productId?: ID;
  quoteLineId?: ID;
  // --- Quy trình với nhà cung cấp (O1) ---
  /** NCC giữ chỗ đến ngày này */
  holdUntil?: ISODate;
  /** Hạn cọc / thanh toán cho NCC */
  depositDue?: ISODate;
  requestedAt?: string;
  confirmedAt?: string;
  /** Ghi chú NCC gửi lại khi trả lời */
  supplierNote?: string;
  supplierRequestId?: ID;
  /** Đã gọi lại NCC chốt lịch trước ngày đi */
  reconfirmedAt?: string;
  /** Hoá đơn NCC (O3) */
  invoiceNo?: string;
  invoiceReceivedAt?: ISODate;
  /** Giá trị trên hoá đơn NCC (gồm VAT) + tiền thuế (F3) */
  invoiceAmount?: number;
  invoiceVatAmount?: number;
  /** D24: dòng Booking form sinh ra dòng này */
  formItemId?: ID;
  /** D24: bản Booking form mới đổi / bỏ dòng đã đặt NCC → điều hành cần đổi / huỷ với NCC */
  pendingAction?: "CHANGE" | "CANCEL";
  /** Giá trị mới (Cần đổi) + số bản */
  pendingDetail?: import("./booking-form").PendingDetail;
}

export interface SupplierPayment {
  id: ID;
  opsServiceId: ID;
  date: ISODate;
  /** Âm = NCC hoàn lại */
  amount: number;
  note?: string;
  method?: string;
  batchId?: ID;
  createdById?: ID;
  /** Trả từ quỹ nào */
  accountId?: ID;
  /** Guide chi từ tạm ứng (không qua quỹ) */
  byGuide?: boolean;
}

export interface OpsLog {
  id: ID;
  bookingId: ID;
  date: ISODate;
  content: string;
  byId?: ID;
  /** Người viết (Operation notes); còn lại là app tự ghi → Activity log (db/0191) */
  manual?: boolean;
  createdAt?: string;
}

/** Khách hàng (gộp trùng theo SĐT 9 số cuối / email) */
export interface Customer {
  id: ID;
  name: string;
  email?: string;
  phone?: string;
  phoneKey?: string;
  nationality?: string;
  note?: string;
  /** Đại lý gửi khách (B2B) — chọn được ở ô Đối tác; khách đi tour không đánh dấu */
  agency?: boolean;
  /** Đại lý ăn chia: % lãi công ty hưởng (vd. 40); trống = đại lý mua theo giá thường */
  sharePct?: number;
  createdAt?: string;
}


/** Trao đổi nội bộ (dạng chat) trên request / booking — không sửa, không xoá */
export interface InternalNote {
  id: ID;
  requestId?: ID;
  bookingId?: ID;
  /** Trống = khách nhắn qua link chương trình */
  authorId?: ID;
  body: string;
  /** ISO timestamp (có giờ) */
  createdAt: string;
}

export interface KpiTier {
  name: string;
  minRevenue: number;
  bonus: number;
  /** KPI cao nhất: % doanh thu */
  bonusPercent: number;
}

export const PROFIT_RATES = ["RECEIVED", "BOOKING"] as const;
export type ProfitRate = (typeof PROFIT_RATES)[number];

/** Phí thanh toán thu thêm khách khi trả bằng phương thức này (bù phí cổng thanh toán); phương thức không có trong danh sách = không thu */
export interface PaymentFee {
  method: string;
  /** % số tiền phải trả */
  pct: number;
  /** Số cố định, VND */
  fixed: number;
}

export interface Settings {
  usdRate: number;
  /** Ngưỡng cảnh báo margin cao khi chưa điều xong (%) */
  highMarginThreshold: number;
  minMarginB2C: number;
  minMarginGroup10: number;
  minMarginGroup20: number;
  /** Mức lãi chuẩn của B2B, OTA (một mức cho mọi cỡ đoàn) — đọc qua `channelSettings` */
  minMarginB2B?: number;
  minMarginOTA?: number;
  /** % cộng thêm mỗi năm khi báo giá phải dùng giá cũ (mặc định 0) */
  oldPricePct?: number;
  requestSources: string[];
  paymentMethods: string[];
  paymentFees?: PaymentFee[];
  /** Phương thức có phí tự thêm vào invoice mới; trống = không tự thêm */
  invoiceFeeMethod?: string;
  /** Người giữ quỹ chọn được ở form quỹ (Danh mục chọn) */
  fundHolders?: string[];
  /** % land tour gợi ý cho đợt cọc khi tạo lịch thanh toán (mặc định 30) */
  depositPercent?: number;
  /** Lãi tour + hoa hồng: RECEIVED (mặc định) = theo VND thực nhận, gồm chênh tỷ giá đã thực hiện; BOOKING = cả tour theo tỷ giá booking */
  profitRate?: ProfitRate;
  /** Trẻ em trả bao nhiêu % giá land người lớn ở báo giá mới (mặc định 50) */
  childPct?: number;
  /** Mốc tuổi trẻ em / người lớn và % vé máy bay trẻ em cho báo giá, booking mới (mặc định 4 / 10 / 100) */
  childFrom?: number;
  adultFrom?: number;
  childAirPct?: number;
  /** Thông tin công ty hiện trên chương trình gửi khách */
  companyWhatsapp?: string;
  companyEmail?: string;
  companyWebsite?: string;
  /** Thông tin công ty trên invoice gửi khách */
  companyName?: string;
  companyAddress?: string;
  companyBranch?: string;
  companyPhone?: string;
  /** Hướng dẫn thanh toán in cuối invoice (tài khoản ngân hàng, link OnePay / Wise…) */
  invoicePaymentInfo?: string;
  /** Quy tắc chọn loại xe / số xe theo số khách khi báo giá (quote-auto.ts); không có = mặc định như sheet */
  vehicleRules?: { maxPax: number | null; seats: number; count: number }[];
  /** Báo giá có hiệu lực bao nhiêu ngày kể từ lúc gửi (mặc định 14) */
  quoteValidDays?: number;
  /** Hạn chốt dịch vụ với NCC: số ngày trước ngày đến (mặc định 7) */
  serviceCutoffDays?: number;
  /** Lịch làm việc, phép năm (src/lib/hr/calendar.ts) */
  hr?: HrSettings;
  /** Thông tin công ty, giờ làm, mức nhắc cho hợp đồng nhân viên (src/lib/hr/contract.ts) */
  contract?: ContractSettings;
  /** Feature flags bật/tắt ở Quản trị › Tính năng (không cần deploy) */
  features?: { quotes?: boolean; chatReply?: boolean; mcp?: boolean; finance?: boolean; releaseMenu?: boolean; emailSend?: boolean; passportScan?: boolean; tasks?: boolean; aiAssist?: boolean; aiQuote?: boolean };
  /** AI (MCP) theo vai trò: Đọc / Ghi — src/lib/mcp/access.ts */
  mcpAccess?: Partial<Record<Role, { read?: boolean; write?: boolean }>>;
  /** Model Claude cho từng tác vụ AI (Quản trị › Tích hợp); trống = Haiku — `aiModelFor` */
  aiModels?: AiModels;
}
