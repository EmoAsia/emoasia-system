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
  { key: "code", label: "Code tour (nội bộ)" },
  { key: "start_date", label: "Ngày bắt đầu" },
  { key: "end_date", label: "Ngày kết thúc" },
  { key: "pax", label: "Số khách" },
  { key: "days", label: "Số ngày" },
  { key: "total", label: "Tổng giá" },
  { key: "paid", label: "Đã thu" },
  { key: "balance", label: "Còn phải thu" },
  { key: "next_due_amount", label: "Số tiền đợt kế tiếp" },
  { key: "next_due_date", label: "Hạn đợt kế tiếp" },
  { key: "program_link", label: "Link chương trình (báo giá)" },
  { key: "price_per_pax", label: "Giá / khách (báo giá)" },
  { key: "valid_until", label: "Hạn báo giá" },
  { key: "revision", label: "Số bản báo giá (RV)" },
];

/** Tên gọi: bỏ danh xưng, lấy từ đầu tiên ("Ms. Alice Walker" → "Alice") */
export function firstName(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").replace(/^(mr|mrs|ms|miss|dr|mx)\.?\s+/i, "").trim().split(/\s+/);
  return parts[0] || name;
}

const vndText = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;

export interface MessageContext {
  customer: string;
  sales?: string;
  bookingNo?: string;
  code?: string;
  startDate?: string;
  endDate?: string;
  pax?: number;
  days?: number;
  /** Số tiền (VND) — booking tính bằng USD thì hiện USD theo tỷ giá của booking (db/0150) */
  total?: number;
  paid?: number;
  nextDue?: { amount: number; dueDate: string };
  currency?: "VND" | "USD";
  fxRate?: number;
  /** Gửi báo giá: link chương trình, giá / khách đã định dạng, hạn báo giá, số RV */
  programLink?: string;
  pricePerPax?: string;
  validUntil?: string;
  revision?: number;
}

export function messageVars(c: MessageContext): Record<string, string> {
  const balance = c.total !== undefined ? c.total - (c.paid ?? 0) : undefined;
  const vnd = (n: number) => (c.currency === "USD" ? `${Math.round(n / (c.fxRate || 1)).toLocaleString("en-US")} USD` : vndText(n));
  return {
    first_name: firstName(c.customer),
    customer: c.customer,
    sales: c.sales ?? "EmoAsia Travel",
    booking_no: c.bookingNo ?? "",
    code: c.code ?? "",
    start_date: c.startDate ? enDate(c.startDate) : "",
    end_date: c.endDate ? enDate(c.endDate) : "",
    pax: c.pax ? String(c.pax) : "",
    days: c.days ? String(c.days) : "",
    total: c.total !== undefined ? vnd(c.total) : "",
    paid: c.paid !== undefined ? vnd(c.paid) : "",
    balance: balance !== undefined ? vnd(balance) : "",
    next_due_amount: c.nextDue ? vnd(c.nextDue.amount) : balance !== undefined ? vnd(balance) : "",
    next_due_date: c.nextDue ? enDate(c.nextDue.dueDate) : "",
    program_link: c.programLink ?? "",
    price_per_pax: c.pricePerPax ?? "",
    valid_until: c.validUntil ? enDate(c.validUntil) : "",
    revision: c.revision ? String(c.revision) : "",
  };
}

/** Thay {{biến}}; biến không có dữ liệu để nguyên dạng [biến] cho người gửi tự điền */
export function renderTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => (vars[k] ? vars[k] : `[${k}]`));
}

/** Chèn link trước lời chào cuối ("Best regards…") nếu có, không thì thêm vào cuối */
export function insertLink(body: string, link: string): string {
  const m = body.match(/\n\s*\n(?=(best|kind|warm)\s+regards|regards|thanks|thank you|cheers)/i);
  if (m && m.index !== undefined) return `${body.slice(0, m.index)}\n\n${link}${body.slice(m.index)}`;
  return `${body.trimEnd()}\n\n${link}`;
}

/** Link mở WhatsApp với nội dung soạn sẵn (số điện thoại chỉ giữ chữ số) */
export function whatsappLink(phone: string | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(email: string | undefined, subject: string, body: string): string {
  return `mailto:${(email ?? "").replace(/[\s,;<>]/g, "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
