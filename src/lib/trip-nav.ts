/**
 * Địa chỉ + thanh điều hướng của 1 chuyến đi, theo giai đoạn:
 * - chưa chốt (lead): /requests/<id request>[/quotes|/follow-up|/chat|/docs]
 * - đã có booking:    /bookings/<id booking>[/quotes|/follow-up|/payments|/ops|/rooming|/settlement|/chat|/docs]; trang soạn invoice /invoices/<id>
 * Booking cũ không có request: Thanh toán / Tài liệu là đoạn trong trang booking (#payments, #docs).
 * Hàm thuần, có test (tests/trip-nav.test.ts).
 */
export type TripSection = "quotes" | "follow-up" | "payments" | "invoices" | "ops" | "rooming" | "settlement" | "chat" | "docs";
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

/** Mục Thanh toán của booking (booking cũ không có request: đoạn #payments trong trang booking) */
export const paymentsUrl = (b: { id: string; requestId?: string | null }) => (b.requestId ? bookingUrl(b, "payments") : `${bookingUrl(b)}#payments`);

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
  /** Được xem trang Quyết toán (bật Kế toán + quyền) */
  canSettle?: boolean;
  /** Số hội thoại Pancake gắn với chuyến đi (0 → ẩn mục Chat); cần có request */
  chatCount?: number;
}

export function tripNavItems(i: TripNavInput): TripNavItem[] {
  if (!i.requestId && !i.bookingId) return [];
  const base = i.bookingId ? `/bookings/${i.bookingId}` : `/requests/${i.requestId}`;
  // Booking cũ không có request: Thanh toán / Tài liệu nằm trong trang booking
  const inPage = !!i.bookingId && !i.requestId;
  const sec = (s: TripSection) => (inPage && (s === "payments" || s === "docs") ? `${base}#${s}` : `${base}/${s}`);
  const out: TripNavItem[] = [{ key: "overview", label: "Tổng quan", href: base }];
  if (i.requestId && i.showQuotes) out.push({ key: "quotes", label: "Chương trình & báo giá", short: "Báo giá", count: i.quotesCount || undefined, href: sec("quotes") });
  if (i.requestId && (!i.bookingId || i.followUpCount)) out.push({ key: "follow-up", label: "Follow-up", count: i.followUpCount || undefined, href: sec("follow-up") });
  if (i.bookingId) {
    // Invoice nằm trong mục Thanh toán (đợt thanh toán + tiền đã nhận); /invoices/<id> là trang soạn
    out.push({ key: "payments", label: "Thanh toán", href: sec("payments") });
    if (i.sentToOps) {
      out.push({ key: "ops", label: "Phiếu điều tour", short: "Điều tour", href: sec("ops") });
      out.push({ key: "rooming", label: "Rooming", href: sec("rooming") });
      if (i.canSettle) out.push({ key: "settlement", label: "Quyết toán", href: sec("settlement") });
    }
  }
  if (i.requestId && i.chatCount) out.push({ key: "chat", label: "Chat", count: i.chatCount > 1 ? i.chatCount : undefined, href: `${base}/chat` });
  out.push({ key: "docs", label: "Tài liệu", count: i.docsCount || undefined, href: sec("docs") });
  return out;
}
