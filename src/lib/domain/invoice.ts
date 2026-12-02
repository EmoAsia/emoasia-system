/**
 * Invoice thanh toán gửi khách (USD) — theo mẫu "…-invoice" của sales:
 * Package Rate (1) + Other Service (2) → Total Cost; cọc X% land tour + Y% dịch vụ khác (vé máy bay, hành lý…) → Total deposit; Remaining balance.
 * Hàm thuần, có test (tests/invoice.test.ts).
 */
import type { Booking, ID, ISODate, Payment } from "./types";

export const INVOICE_GROUPS = ["PACKAGE", "OTHER"] as const;
export type InvoiceGroup = (typeof INVOICE_GROUPS)[number];
export const INVOICE_GROUP_LABEL: Record<InvoiceGroup, string> = { PACKAGE: "Package Rate (1)", OTHER: "Other Service (2)" };

export interface InvoiceLine {
  group: InvoiceGroup;
  description: string;
  pax: number;
  /** USD / khách */
  unitPrice: number;
}

export interface CustomerInvoice {
  id: ID;
  bookingId: ID;
  invoiceNo: string;
  issuedDate: ISODate;
  currency: "USD";
  fxRate: number;
  lines: InvoiceLine[];
  depositLandPct: number;
  depositOtherPct: number;
  /** Hiện "Amount received" + "Balance due" (invoice đòi phần còn lại) */
  showReceived: boolean;
  notes?: string;
  status: "DRAFT" | "SENT";
  token?: string;
  sentAt?: string;
  viewCount: number;
  firstViewedAt?: string;
  lastViewedAt?: string;
  createdById?: ID;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvoiceTotals {
  package: number;
  other: number;
  total: number;
  depositLand: number;
  depositOther: number;
  totalDeposit: number;
  remaining: number;
  /** Khách đã trả (USD), khi showReceived */
  received: number;
  balanceDue: number;
}

const usd = (n: number) => Math.round(n);
export const lineTotal = (l: Pick<InvoiceLine, "pax" | "unitPrice">) => usd((l.pax || 0) * (l.unitPrice || 0));

/** Tiền khách đã trả quy USD: khoản USD lấy đúng số USD; khoản VND chia tỉ giá của invoice */
export function receivedUsd(payments: Pick<Payment, "kind" | "amount" | "currency" | "originalAmount">[], fxRate: number): number {
  return usd(payments.reduce((t, p) => {
    const v = p.currency === "USD" && p.originalAmount ? p.originalAmount : p.amount / (fxRate || 1);
    return t + (p.kind === "REFUND" ? -v : v);
  }, 0));
}

export function invoiceTotals(inv: Pick<CustomerInvoice, "lines" | "depositLandPct" | "depositOtherPct">, received = 0): InvoiceTotals {
  const sum = (g: InvoiceGroup) => inv.lines.filter((l) => l.group === g).reduce((t, l) => t + lineTotal(l), 0);
  const pkg = sum("PACKAGE");
  const other = sum("OTHER");
  const depositLand = usd((pkg * inv.depositLandPct) / 100);
  const depositOther = usd((other * inv.depositOtherPct) / 100);
  const total = pkg + other;
  return {
    package: pkg, other, total, depositLand, depositOther,
    totalDeposit: depositLand + depositOther,
    remaining: total - depositLand - depositOther,
    received,
    balanceDue: total - received,
  };
}

/** Dòng mặc định từ booking (giá VND → USD theo tỉ giá); sales sửa lại mô tả / tách dòng trước khi gửi */
export function defaultInvoiceLines(b: Pick<Booking, "adults" | "children" | "startDate" | "endDate" | "landTourVN" | "landTourIntl" | "airfare">, fxRate: number): InvoiceLine[] {
  const pax = Math.max(1, (b.adults || 0) + (b.children || 0));
  const days = Math.round((Date.parse(b.endDate) - Date.parse(b.startDate)) / 86_400_000) + 1;
  const per = (vnd: number) => usd(vnd / pax / (fxRate || 1));
  const lines: InvoiceLine[] = [];
  if (b.landTourVN > 0) lines.push({ group: "PACKAGE", description: `${days}-day tour Vietnam`, pax, unitPrice: per(b.landTourVN) });
  if (b.landTourIntl > 0) lines.push({ group: "PACKAGE", description: "Land tour (international)", pax, unitPrice: per(b.landTourIntl) });
  if (b.airfare > 0) lines.push({ group: "OTHER", description: "International flight", pax, unitPrice: per(b.airfare) });
  return lines;
}

/** Số invoice: <code booking>-INV<n> */
export const invoiceNumber = (code: string, n: number) => `${code}-INV${n}`;

export const fmtUsd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US")}`;
