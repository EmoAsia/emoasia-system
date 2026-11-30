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
  createdAt: string;
}

export const MESSAGE_VARS: { key: string; label: string }[] = [
  { key: "first_name", label: "Tên gọi khách (bỏ Mr./Ms.)" },
  { key: "customer", label: "Tên khách đầy đủ" },
  { key: "sales", label: "Tên sales phụ trách" },
  { key: "code", label: "Code tour" },
  { key: "start_date", label: "Ngày bắt đầu" },
  { key: "end_date", label: "Ngày kết thúc" },
  { key: "pax", label: "Số khách" },
  { key: "days", label: "Số ngày" },
  { key: "total", label: "Tổng giá" },
  { key: "paid", label: "Đã thu" },
  { key: "balance", label: "Còn phải thu" },
  { key: "next_due_amount", label: "Số tiền đợt kế tiếp" },
  { key: "next_due_date", label: "Hạn đợt kế tiếp" },
];

/** Tên gọi: bỏ danh xưng, lấy từ đầu tiên ("Ms. Alice Walker" → "Alice") */
export function firstName(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").replace(/^(mr|mrs|ms|miss|dr|mx)\.?\s+/i, "").trim().split(/\s+/);
  return parts[0] || name;
}

const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")} VND`;

export interface MessageContext {
  customer: string;
  sales?: string;
  code?: string;
  startDate?: string;
  endDate?: string;
  pax?: number;
  days?: number;
  total?: number;
  paid?: number;
  nextDue?: { amount: number; dueDate: string };
}

export function messageVars(c: MessageContext): Record<string, string> {
  const balance = c.total !== undefined ? c.total - (c.paid ?? 0) : undefined;
  return {
    first_name: firstName(c.customer),
    customer: c.customer,
    sales: c.sales ?? "EmoAsia Travel",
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
  };
}

/** Thay {{biến}}; biến không có dữ liệu để nguyên dạng [biến] cho người gửi tự điền */
export function renderTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => (vars[k] ? vars[k] : `[${k}]`));
}

/** Link mở WhatsApp với nội dung soạn sẵn (số điện thoại chỉ giữ chữ số) */
export function whatsappLink(phone: string | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(email: string | undefined, subject: string, body: string): string {
  return `mailto:${(email ?? "").replace(/[\s,;<>]/g, "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
