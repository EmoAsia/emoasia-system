/**
 * Thanh điều hướng chung của 1 chuyến đi (request + booking): các tab trên trang Chuyến đi
 * và các trang con của booking (Invoice, Phiếu điều tour, Rooming, Quyết toán). Hàm thuần, có test.
 */
export type TripNavKey = "overview" | "quotes" | "payments" | "ops" | "docs" | "invoices" | "opsSheet" | "rooming" | "settlement";

export interface TripNavItem {
  key: TripNavKey;
  label: string;
  href: string;
}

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
}

export function tripNavItems(i: TripNavInput): TripNavItem[] {
  const out: TripNavItem[] = [];
  // Có request → các tab nằm trên trang Chuyến đi; booking cũ không có request → trang booking riêng (mục là đoạn trong trang)
  const tab = (t: string) => (i.requestId ? `/trips/${i.requestId}${t === "overview" ? "" : `?tab=${t}`}` : `/bookings/${i.bookingId}${t === "overview" ? "" : `#${t}`}`);
  if (!i.requestId && !i.bookingId) return out;
  out.push({ key: "overview", label: "Tổng quan", href: tab("overview") });
  if (i.requestId && i.showQuotes) out.push({ key: "quotes", label: `Báo giá${i.quotesCount ? ` (${i.quotesCount})` : ""}`, href: tab("quotes") });
  if (i.bookingId) {
    out.push({ key: "payments", label: "Thanh toán", href: tab("payments") });
    out.push({ key: "invoices", label: "Invoice", href: `/bookings/${i.bookingId}/invoices` });
    if (i.requestId) out.push({ key: "ops", label: "Điều hành", href: tab("ops") });
    if (i.sentToOps) {
      out.push({ key: "opsSheet", label: "Phiếu điều tour", href: `/bookings/${i.bookingId}/ops` });
      out.push({ key: "rooming", label: "Rooming", href: `/bookings/${i.bookingId}/rooming` });
      if (i.canSettle) out.push({ key: "settlement", label: "Quyết toán", href: `/bookings/${i.bookingId}/settlement` });
    }
  }
  out.push({ key: "docs", label: `Tài liệu${i.docsCount ? ` (${i.docsCount})` : ""}`, href: tab("docs") });
  return out;
}
