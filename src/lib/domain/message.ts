import { fmtInv } from "./invoice";

/** Ngày kiểu tiếng Anh cho tin gửi khách: "20 Jan 2027" */
const enDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Mẫu tin gửi khách */
export interface MessageTemplate {
  id: string;
  name: string;
  stage?: string;
  subject?: string;
  body: string;
  sort: number;
  active: boolean;
}

export interface MessageLog {
  id: string;
  requestId?: string;
  bookingId?: string;
  userId: string;
  templateId?: string;
  channel: "WHATSAPP" | "EMAIL" | "COPY";
  body: string;
  /** Email gửi từ app (docs/EMAIL.md): SENT đã gửi · LOGGED chế độ thử, không gửi. Trống = mở ứng dụng email */
  emailStatus?: "SENT" | "LOGGED";
  /** Người nhận (To, CC) — chỉ email gửi từ app */
  emailTo?: string;
  createdAt: string;
}

export const MESSAGE_VARS: { key: string; label: string }[] = [
  { key: "first_name", label: "Tên gọi khách (bỏ Mr./Ms.)" },
  { key: "customer", label: "Tên khách đầy đủ" },
  { key: "sales", label: "Tên sales phụ trách" },
  { key: "booking_no", label: "Số booking (gửi khách)" },
  { key: "start_date", label: "Ngày bắt đầu" },
  { key: "end_date", label: "Ngày kết thúc" },
  { key: "pax", label: "Số khách" },
  { key: "days", label: "Số ngày" },
  { key: "total", label: "Tổng giá" },
  { key: "paid", label: "Đã thu" },
  { key: "balance", label: "Còn phải thu" },
  { key: "next_due_amount", label: "Số tiền đợt kế tiếp" },
  { key: "next_due_date", label: "Hạn đợt kế tiếp" },
  { key: "invoice_link", label: "Link invoice" },
  { key: "program_link", label: "Link chương trình (báo giá)" },
  { key: "voucher_link", label: "Link xác nhận cuối" },
  { key: "price_per_pax", label: "Giá / khách (báo giá)" },
  { key: "valid_until", label: "Hạn báo giá" },
  { key: "revision", label: "Số bản báo giá (RV)" },
];

/** Mẫu tin chỉ dùng được khi đã có booking (số booking, tiền, đợt thanh toán; hoặc gợi ý cho giai đoạn sau chốt) */
export const needsBooking = (t: Pick<MessageTemplate, "stage" | "body">): boolean =>
  (!!t.stage && t.stage !== "LEAD" && t.stage !== "QUOTE") || /\{\{\s*(booking_no|voucher_link|total|paid|balance|next_due_amount|next_due_date|invoice_link)\s*\}\}/i.test(t.body);

/** Tên gọi: bỏ danh xưng, lấy từ đầu tiên ("Ms. Alice Walker" → "Alice") */
export function firstName(name: string): string {
  // Danh xưng có thể lặp: "Mr & Mrs Smith" → "Smith"
  const parts = name.replace(/\(.*?\)/g, "").trim().replace(/^((mr|mrs|ms|miss|dr|mx)\.?\s+((&|\+|and)\s+)?)+/i, "").trim().split(/\s+/);
  return parts[0] || name;
}

/** Số tiền VND hiện cho khách theo tiền tệ booking: booking USD → USD theo tỷ giá của booking (db/0150) */
export const customerMoney = (vnd: number, b: { currency?: "VND" | "USD"; fxRate?: number }) =>
  b.currency === "USD" ? fmtInv("USD", Math.round(vnd / (b.fxRate || 1))) : fmtInv("VND", vnd);

export interface MessageContext {
  customer: string;
  sales?: string;
  bookingNo?: string;
  startDate?: string;
  endDate?: string;
  /** Số khách, có thể là khoảng "4–6" */
  pax?: number | string;
  days?: number;
  /** Số tiền: số VND (booking tính bằng USD thì hiện USD theo tỷ giá của booking — db/0150), hoặc chữ đã định dạng theo invoice */
  total?: number | string;
  /** Đã thu / còn phải thu quy theo tỷ giá booking (BookingFinance.credited / receivable) */
  paid?: number | string;
  balance?: number | string;
  nextDue?: { amount: string; dueDate: string };
  invoiceLink?: string;
  currency?: "VND" | "USD";
  fxRate?: number;
  /** Gửi báo giá: link chương trình, giá / khách đã định dạng, hạn báo giá, số RV */
  programLink?: string;
  /** Link xác nhận cuối (/v/…) của booking */
  voucherLink?: string;
  pricePerPax?: string;
  validUntil?: string;
  revision?: number;
}

export function messageVars(c: MessageContext): Record<string, string> {
  const amount = (n?: number | string) => (typeof n === "number" ? customerMoney(n, c) : n ?? "");
  const balance = amount(c.balance ?? (typeof c.total === "number" ? c.total - Number(c.paid ?? 0) : undefined));
  return {
    first_name: firstName(c.customer),
    customer: c.customer,
    sales: c.sales ?? "EmoAsia Travel",
    booking_no: c.bookingNo ?? "",
    // Code tour chỉ dùng nội bộ: mẫu cũ còn {{code}} thì ra số booking
    code: c.bookingNo ?? "",
    start_date: c.startDate ? enDate(c.startDate) : "",
    end_date: c.endDate ? enDate(c.endDate) : "",
    pax: c.pax ? String(c.pax) : "",
    days: c.days ? String(c.days) : "",
    total: amount(c.total),
    paid: amount(c.paid),
    balance,
    next_due_amount: c.nextDue?.amount ?? balance,
    next_due_date: c.nextDue ? enDate(c.nextDue.dueDate) : "",
    invoice_link: c.invoiceLink ?? "",
    program_link: c.programLink ?? "",
    voucher_link: c.voucherLink ?? "",
    price_per_pax: c.pricePerPax ?? "",
    valid_until: c.validUntil ? enDate(c.validUntil) : "",
    revision: c.revision ? String(c.revision) : "",
  };
}

/** Thay {{biến}}; biến không có dữ liệu để nguyên dạng [biến] cho người gửi tự điền */
export function renderTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, x: string) => {
    const k = x.toLowerCase();
    return vars[k] ? vars[k] : `[${k}]`;
  });
}

/** Nhãn các chỗ còn trống "[next_due_date]" trong tin đã soạn (biến không có dữ liệu mà chưa điền tay) */
export function unfilledVars(text: string): string[] {
  const label = new Map([...MESSAGE_VARS.map((v) => [v.key, v.label] as const), ["code", "Số booking (gửi khách)"] as const]);
  return [...new Set([...text.matchAll(/\[([a-z_]+)\]/g)].flatMap((m) => label.get(m[1]) ?? []))];
}

/** Biến lạ trong mẫu tin ({{gõ sai}}) — lưu lại thì khách nhận chữ trong ngoặc */
export function unknownVars(text: string): string[] {
  const keys = new Set(MESSAGE_VARS.map((v) => v.key));
  return [...new Set([...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]).filter((k) => !keys.has(k.toLowerCase())))];
}

/** Chèn link trước lời chào cuối ("Best regards…") nếu có, không thì thêm vào cuối */
export function insertLink(body: string, link: string): string {
  const m = body.match(/\n\s*\n(?=(best|kind|warm)\s+regards|regards|thanks|thank you|cheers)/i);
  if (m && m.index !== undefined) return `${body.slice(0, m.index)}\n\n${link}${body.slice(m.index)}`;
  return `${body.trimEnd()}\n\n${link}`;
}

/**
 * Số cho link wa.me: chỉ chữ số, có mã nước (bỏ 00 đầu, "+84 (0)…"). `country = "VN"` (số của NCC, nhân viên): "0900 000 123" → 84900000123.
 * Số khách không rõ nước thì không đoán mã — đoán sai là mở chat với người khác.
 */
export function waDigits(phone: string | undefined, country?: "VN"): string {
  const d = (phone ?? "").replace(/\D/g, "").replace(/^00/, "").replace(/^840(?=\d{9}$)/, "84");
  return country === "VN" ? d.replace(/^0(?=\d{9}$)/, "84") : d;
}

/** Link mở WhatsApp với nội dung soạn sẵn */
export function whatsappLink(phone: string | undefined, text: string, country?: "VN"): string {
  return `https://wa.me/${waDigits(phone, country)}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(email: string | undefined, subject: string, body: string): string {
  return `mailto:${(email ?? "").replace(/[\s,;<>]/g, "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
