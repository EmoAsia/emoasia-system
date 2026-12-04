/**
 * Địa chỉ + thanh điều hướng của 1 chuyến đi, theo giai đoạn:
 * - chưa chốt (lead): /requests/<id request>[/quotes|/follow-up|/chat|/docs]
 * - đã có booking:    /bookings/<id booking>[/quotes|/follow-up|/payments|/travellers|/rooming|/services|/ops|/settlement|/chat|/docs]; trang soạn invoice /invoices/<id>
 *   Danh sách khách + Rooming + Yêu cầu dịch vụ có ngay khi chốt (sales chuẩn bị thông tin giao điều hành); Phiếu điều tour sau khi gửi.
 * Booking cũ không có request: cũng có trang riêng Thanh toán / Tài liệu (không có báo giá, follow-up, chat).
 * Hàm thuần, có test (tests/trip-nav.test.ts).
 */
export type TripSection = "quotes" | "follow-up" | "payments" | "invoices" | "travellers" | "ops" | "rooming" | "services" | "settlement" | "chat" | "docs";
export type TripNavKey = "overview" | TripSection;

export interface TripNavItem {
  key: TripNavKey;
  label: string;
  href: string;
  /** Tên ngắn trên điện thoại */
  short?: string;
  /** Số đếm hiện dạng chấm nhỏ cạnh tên mục */
  count?: number;
}

/** Địa chỉ booking (mục tuỳ chọn) */
export const bookingUrl = (b: { id: string }, section?: TripSection) => `/bookings/${b.id}${section ? `/${section}` : ""}`;

/** Địa chỉ của 1 request: đã chốt → sang booking, chưa chốt → trang request */
export const requestUrl = (r: { id: string; bookingId?: string | null }, section?: TripSection) =>
  r.bookingId ? bookingUrl({ id: r.bookingId }, section) : `/requests/${r.id}${section === "quotes" || section === "follow-up" || section === "docs" || section === "chat" ? `/${section}` : ""}`;

/** Mục Thanh toán của booking (cả booking cũ không có request) */
export const paymentsUrl = (b: { id: string }) => bookingUrl(b, "payments");

/** Trang soạn 1 bản báo giá (RVn) trong chuyến đi */
export const quoteUrl = (r: { id: string; bookingId?: string | null }, revision: number) => `${requestUrl(r, "quotes")}/${revision}`;

export interface TripNavInput {
  requestId?: string;
  bookingId?: string;
  /** Booking đã gửi điều hành */
  sentToOps?: boolean;
  showQuotes?: boolean;
  quotesCount?: number;
  /** Số lần follow-up; booking đã chốt chỉ hiện mục Follow-up khi có lịch sử */
  followUpCount?: number;
  docsCount?: number;
  /** Số khách đã nhập trong danh sách đoàn */
  travellersCount?: number;
  /** Số dòng dịch vụ (không tính huỷ) */
  servicesCount?: number;
  /** Được xem trang Quyết toán (bật Kế toán + quyền) */
  canSettle?: boolean;
  /** Số hội thoại Pancake gắn với chuyến đi (0 → ẩn mục Chat); cần có request */
  chatCount?: number;
}

export function tripNavItems(i: TripNavInput): TripNavItem[] {
  if (!i.requestId && !i.bookingId) return [];
  const base = i.bookingId ? `/bookings/${i.bookingId}` : `/requests/${i.requestId}`;
  const sec = (s: TripSection) => `${base}/${s}`;
  const out: TripNavItem[] = [{ key: "overview", label: "Tổng quan", href: base }];
  if (i.requestId && i.showQuotes) out.push({ key: "quotes", label: "Chương trình & báo giá", short: "Báo giá", count: i.quotesCount || undefined, href: sec("quotes") });
  if (i.requestId && (!i.bookingId || i.followUpCount)) out.push({ key: "follow-up", label: "Follow-up", count: i.followUpCount || undefined, href: sec("follow-up") });
  if (i.bookingId) {
    // Invoice nằm trong mục Thanh toán (đợt thanh toán + tiền đã nhận); /invoices/<id> là trang soạn
    out.push({ key: "payments", label: "Thanh toán", href: sec("payments") });
    out.push({ key: "travellers", label: "Danh sách khách", short: "Khách", count: i.travellersCount || undefined, href: sec("travellers") });
    out.push({ key: "rooming", label: "Rooming", href: sec("rooming") });
    out.push({ key: "services", label: "Yêu cầu dịch vụ", short: "Dịch vụ", count: i.servicesCount || undefined, href: sec("services") });
    if (i.sentToOps) {
      out.push({ key: "ops", label: "Phiếu điều tour", short: "Điều tour", href: sec("ops") });
      if (i.canSettle) out.push({ key: "settlement", label: "Quyết toán", href: sec("settlement") });
    }
  }
  if (i.requestId && i.chatCount) out.push({ key: "chat", label: "Chat", count: i.chatCount > 1 ? i.chatCount : undefined, href: `${base}/chat` });
  out.push({ key: "docs", label: "Tài liệu", count: i.docsCount || undefined, href: sec("docs") });
  return out;
}
