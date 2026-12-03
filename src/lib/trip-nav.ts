/**
 * Địa chỉ + thanh điều hướng của 1 chuyến đi, theo giai đoạn:
 * - chưa chốt (lead): /requests/<id request>[/quotes|/chat|/docs]
 * - đã có booking:    /bookings/<id booking>[/quotes|/payments|/invoices|/ops|/rooming|/settlement|/chat|/docs]
 * Booking cũ không có request: Thanh toán / Tài liệu là đoạn trong trang booking (#payments, #docs).
 * Hàm thuần, có test (tests/trip-nav.test.ts).
 */
export type TripSection = "quotes" | "payments" | "invoices" | "ops" | "rooming" | "settlement" | "chat" | "docs";
export type TripNavKey = "overview" | TripSection;

export interface TripNavItem {
  key: TripNavKey;
  label: string;
  href: string;
}

/** Địa chỉ booking (mục tuỳ chọn) */
export const bookingUrl = (b: { id: string }, section?: TripSection) => `/bookings/${b.id}${section ? `/${section}` : ""}`;

/** Địa chỉ của 1 request: đã chốt → sang booking, chưa chốt → trang request */
export const requestUrl = (r: { id: string; bookingId?: string | null }, section?: TripSection) =>
  r.bookingId ? bookingUrl({ id: r.bookingId }, section) : `/requests/${r.id}${section === "quotes" || section === "docs" || section === "chat" ? `/${section}` : ""}`;

export interface TripNavInput {
  requestId?: string;
  bookingId?: string;
  /** Booking đã gửi điều hành */
  sentToOps?: boolean;
  showQuotes?: boolean;
  quotesCount?: number;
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
  if (i.requestId && i.showQuotes) out.push({ key: "quotes", label: `Báo giá${i.quotesCount ? ` (${i.quotesCount})` : ""}`, href: sec("quotes") });
  if (i.bookingId) {
    out.push({ key: "payments", label: "Thanh toán", href: sec("payments") });
    out.push({ key: "invoices", label: "Invoice", href: sec("invoices") });
    if (i.sentToOps) {
      out.push({ key: "ops", label: "Phiếu điều tour", href: sec("ops") });
      out.push({ key: "rooming", label: "Rooming", href: sec("rooming") });
      if (i.canSettle) out.push({ key: "settlement", label: "Quyết toán", href: sec("settlement") });
    }
  }
  if (i.requestId && i.chatCount) out.push({ key: "chat", label: `Chat${i.chatCount > 1 ? ` (${i.chatCount})` : ""}`, href: `${base}/chat` });
  out.push({ key: "docs", label: `Tài liệu${i.docsCount ? ` (${i.docsCount})` : ""}`, href: sec("docs") });
  return out;
}
