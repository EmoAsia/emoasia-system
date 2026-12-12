/**
 * Địa chỉ + thanh điều hướng, tách theo giai đoạn (D18, cập nhật 12/2026):
 * - Request (hồ sơ lead, vẫn mở được sau khi chốt): /requests/<id>[/quotes|/follow-up|/chat|/docs]
 * - Booking (chỉ nghiệp vụ sau chốt): /bookings/<id> — các nhóm theo người làm
 *     Tổng quan · Chương trình (/quotes)
 *     · Booking form — việc của sales trước khi bàn giao (/services, /travellers, /rooming)
 *     · Phiếu điều tour — việc của điều hành (/ops, chỉ hiện khi đã gửi điều hành)
 *     · Tài chính — sales, điều hành, kế toán cùng làm: Invoice (/payments; soạn ở /invoices/<id>) · Thu (/receipts) · Chi (/costs)
 *     · Chat
 *   Nhóm có nhiều trang hiện thêm một hàng mục con. Tài liệu của booking nằm trong Tổng quan.
 * Booking cũ không có request: không có Chương trình / Chat; Tài liệu là trang riêng.
 * Hàm thuần, có test (tests/trip-nav.test.ts).
 */
export type TripSection = "quotes" | "follow-up" | "payments" | "receipts" | "costs" | "invoices" | "travellers" | "ops" | "rooming" | "services" | "chat" | "docs";
export type TripNavKey = "overview" | TripSection;

export interface TripNavItem {
  key: TripNavKey;
  label: string;
  href: string;
  /** Tên ngắn trên điện thoại */
  short?: string;
  /** Số đếm hiện dạng chấm nhỏ cạnh tên mục */
  count?: number;
  /** Mục con (hàng thứ hai) khi nhóm có nhiều trang */
  children?: TripNavItem[];
}

/** Địa chỉ booking (mục tuỳ chọn) */
export const bookingUrl = (b: { id: string }, section?: TripSection) => `/bookings/${b.id}${section ? `/${section}` : ""}`;

/** Địa chỉ hồ sơ request (lead) — luôn ở /requests, kể cả khi đã chốt */
export const leadUrl = (r: { id: string }, section?: "quotes" | "follow-up" | "chat" | "docs") => `/requests/${r.id}${section ? `/${section}` : ""}`;

/**
 * Nơi đang làm việc của 1 request: đã chốt → booking (follow-up / tài liệu lead vẫn ở request), chưa chốt → trang request.
 * Muốn mở chính hồ sơ request thì dùng leadUrl.
 */
export const requestUrl = (r: { id: string; bookingId?: string | null }, section?: TripSection) => {
  const leadSection = section === "quotes" || section === "follow-up" || section === "docs" || section === "chat" ? section : undefined;
  if (!r.bookingId) return leadUrl(r, leadSection);
  if (section === "follow-up" || section === "docs") return leadUrl(r, section);
  return bookingUrl({ id: r.bookingId }, section);
};

/** Mục Thanh toán của booking (cả booking cũ không có request) */
export const paymentsUrl = (b: { id: string }) => bookingUrl(b, "payments");

/** Trang soạn 1 bản báo giá: đã chốt → trong booking (bản sửa sau chốt), chưa chốt → trong request */
export const quoteUrl = (r: { id: string; bookingId?: string | null }, revision: number) => `${requestUrl(r, "quotes")}/${revision}`;

/** Trang 1 bản báo giá trong hồ sơ request (lịch sử chào giá) */
export const leadQuoteUrl = (r: { id: string }, revision: number) => `${leadUrl(r, "quotes")}/${revision}`;

/**
 * Các bản thuộc giai đoạn booking: bản đã chốt (ACCEPTED) + các bản tạo sau đó (sửa chương trình sau khi chốt).
 * Không có bản ACCEPTED (booking nhập tay) → các bản tạo từ ngày chốt.
 */
export function bookingPhaseQuotes<Q extends { revision: number; status: string; createdAt: string }>(quotes: Q[], closedAt: string): Q[] {
  const acc = quotes.filter((q) => q.status === "ACCEPTED").sort((a, c) => a.revision - c.revision)[0];
  return quotes
    .filter((q) => (acc ? q.revision >= acc.revision : q.createdAt.slice(0, 10) >= closedAt))
    .sort((a, c) => a.revision - c.revision);
}

export interface RequestNavInput {
  requestId: string;
  showQuotes?: boolean;
  quotesCount?: number;
  followUpCount?: number;
  docsCount?: number;
  /** Số hội thoại Pancake gắn với request (0 → ẩn mục Chat, trừ khi chatAlways) */
  chatCount?: number;
  /** Hiện mục Chat kể cả khi chưa có hội thoại (đã nối Pancake + người xem gắn chat được) */
  chatAlways?: boolean;
}

/** Thanh mục của hồ sơ request (trước hay sau khi chốt đều như nhau) */
export function requestNavItems(i: RequestNavInput): TripNavItem[] {
  const out: TripNavItem[] = [{ key: "overview", label: "Tổng quan", href: leadUrl({ id: i.requestId }) }];
  if (i.showQuotes) out.push({ key: "quotes", label: "Chương trình & báo giá", short: "Báo giá", count: i.quotesCount || undefined, href: leadUrl({ id: i.requestId }, "quotes") });
  out.push({ key: "follow-up", label: "Follow-up", count: i.followUpCount || undefined, href: leadUrl({ id: i.requestId }, "follow-up") });
  if (i.chatCount || i.chatAlways) out.push({ key: "chat", label: "Chat", count: i.chatCount && i.chatCount > 1 ? i.chatCount : undefined, href: leadUrl({ id: i.requestId }, "chat") });
  out.push({ key: "docs", label: "Tài liệu", count: i.docsCount || undefined, href: leadUrl({ id: i.requestId }, "docs") });
  return out;
}

export interface BookingNavInput {
  bookingId: string;
  /** Request gốc (booking cũ import có thể không có) */
  requestId?: string;
  /** Booking đã gửi điều hành */
  sentToOps?: boolean;
  showQuotes?: boolean;
  /** Số bản chương trình thuộc giai đoạn booking */
  quotesCount?: number;
  /** Số khách đã nhập trong danh sách đoàn */
  travellersCount?: number;
  /** Số dòng dịch vụ (không tính huỷ) */
  servicesCount?: number;
  /** Số hội thoại Pancake gắn với request gốc */
  chatCount?: number;
  /** Hiện mục Chat kể cả khi chưa có hội thoại */
  chatAlways?: boolean;
}

/** Thanh mục của booking: nhóm theo công việc, nhóm nhiều trang có hàng mục con */
export function bookingNavItems(i: BookingNavInput): TripNavItem[] {
  const sec = (s: TripSection) => bookingUrl({ id: i.bookingId }, s);
  const group = (it: Omit<TripNavItem, "href" | "children">, children: TripNavItem[]): TripNavItem =>
    children.length > 1 ? { ...it, href: children[0].href, children } : { ...children[0], label: it.label, short: it.short ?? children[0].short };
  const out: TripNavItem[] = [{ key: "overview", label: "Tổng quan", href: bookingUrl({ id: i.bookingId }) }];
  if (i.requestId && i.showQuotes) out.push({ key: "quotes", label: "Chương trình", count: i.quotesCount || undefined, href: sec("quotes") });
  // Booking form: sales điền dịch vụ, danh sách khách, phòng rồi bàn giao điều hành (sau khi gửi vẫn sửa được)
  out.push(
    group({ key: "services", label: "Booking form", short: "Booking" }, [
      { key: "services", label: "Dịch vụ", count: i.servicesCount || undefined, href: sec("services") },
      { key: "travellers", label: "Danh sách khách", count: i.travellersCount || undefined, href: sec("travellers") },
      { key: "rooming", label: "Rooming", href: sec("rooming") },
    ]),
  );
  // Phiếu điều tour: chỗ làm việc của điều hành — có từ khi sales gửi
  if (i.sentToOps) out.push({ key: "ops", label: "Phiếu điều tour", short: "Điều hành", href: sec("ops") });
  out.push(
    group({ key: "payments", label: "Tài chính" }, [
      { key: "payments", label: "Invoice", href: sec("payments") },
      { key: "receipts", label: "Thu", href: sec("receipts") },
      { key: "costs", label: "Chi", href: sec("costs") },
    ]),
  );
  if (i.requestId && (i.chatCount || i.chatAlways)) out.push({ key: "chat", label: "Chat", count: i.chatCount && i.chatCount > 1 ? i.chatCount : undefined, href: sec("chat") });
  return out;
}

/** Mục chính (nhóm) đang mở và mục con đang mở */
export function activeNav(items: TripNavItem[], active: TripNavKey): { top?: TripNavItem; sub?: TripNavItem[] } {
  const top = items.find((x) => x.key === active || x.children?.some((c) => c.key === active));
  return { top, sub: top?.children };
}

/** Mục đang mở của booking theo đoạn địa chỉ dưới /bookings/<id> (khung chung bookings/[id]/layout.tsx) */
export function bookingActiveKey(segments: string[]): TripNavKey {
  const s = segments[0];
  if (!s || s === "docs" || s === "follow-up") return "overview";
  if (s === "invoices") return "payments";
  const keys: TripNavKey[] = ["quotes", "payments", "receipts", "costs", "travellers", "ops", "rooming", "services", "chat"];
  return keys.includes(s as TripNavKey) ? (s as TripNavKey) : "overview";
}

const BOOKING_SECTION_LABEL: Partial<Record<TripNavKey, string>> = {
  overview: "Tổng quan", quotes: "Chương trình", services: "Dịch vụ", travellers: "Danh sách khách", rooming: "Rooming",
  ops: "Phiếu điều tour", payments: "Invoice", receipts: "Thu", costs: "Chi", chat: "Chat",
};

/** Tên mục cho đầu trang booking (vd. "Chương trình · RV3", "Invoice") */
export function bookingSectionLabel(segments: string[]): string {
  const key = bookingActiveKey(segments);
  const label = BOOKING_SECTION_LABEL[key] ?? "Tổng quan";
  if (segments[0] === "quotes" && segments[1]) return `${label} · RV${segments[1]}`;
  if (segments[0] === "docs") return "Tài liệu";
  return label;
}
