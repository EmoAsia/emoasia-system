/**
 * Xuất chứng từ sang MISA (F3). Cột theo dạng chung của mẫu import MISA SME (Ngày hạch toán, Ngày chứng từ, Số chứng từ,
 * Đối tượng, Diễn giải, TK Nợ, TK Có, Số tiền…). Tài khoản mặc định theo TT200/TT133 — KẾ TOÁN XÁC NHẬN trước khi import thật.
 */
import { monthOf, recognitionDate, type BookingAdjustment, type FinAccount, type FinCategory, type FinEntry, type GuideLedgerEntry, type SalesInvoice } from "./accounting";
import { serviceAmount } from "./finance";
import { entryAllocations } from "./pnl";
import type { Booking, ID, OpsService, Payment, SupplierPayment } from "./types";

/** Tài khoản mặc định (sửa được ở đây khi kế toán chốt hệ thống TK) */
export const MISA_ACCOUNTS = {
  receivable: "131", // Phải thu khách hàng
  payable: "331", // Phải trả người bán
  advance: "141", // Tạm ứng (guide)
  revenue: "5113", // Doanh thu cung cấp dịch vụ
  vatOut: "33311", // Thuế GTGT đầu ra
  vatIn: "1331", // Thuế GTGT được khấu trừ
  cogs: "632", // Giá vốn
  fee: "6427", // Chi phí dịch vụ mua ngoài (phí ngân hàng / cổng)
  otherIncome: "711",
  otherExpense: "811",
  prepaid: "242", // Chi phí trả trước (khoản chi phân bổ nhiều tháng / hạch toán tháng khác)
  unassignedCash: "1121", // Quỹ chưa rõ → mặc định NH VND
} as const;

export type MisaRow = (string | number)[];

const dmy = (iso: string) => iso.split("-").reverse().join("/");

export interface MisaInput {
  month: string;
  bookings: Booking[];
  payments: Payment[];
  services: OpsService[];
  supplierPayments: SupplierPayment[];
  ledger: GuideLedgerEntry[];
  entries: FinEntry[];
  /** Danh mục thu / chi → TK đối ứng */
  categories?: FinCategory[];
  accounts: FinAccount[];
  invoices: SalesInvoice[];
  adjustments: BookingAdjustment[];
  guideName: (id: ID) => string;
}

export interface MisaExport {
  receipts: MisaRow[];
  payments: MisaRow[];
  sales: MisaRow[];
  purchases: MisaRow[];
  journals: MisaRow[];
}

export const RECEIPT_HEADER = ["Ngày hạch toán", "Ngày chứng từ", "Số chứng từ", "Mã đối tượng", "Tên đối tượng", "Lý do / Diễn giải", "TK Nợ", "TK Có", "Số tiền", "Loại tiền", "Tỷ giá", "Số tiền nguyên tệ", "Mã booking"];
export const SALES_HEADER = ["Ngày hạch toán", "Ngày chứng từ", "Số chứng từ", "Mã khách hàng", "Tên khách hàng", "Mã số thuế", "Diễn giải", "TK Nợ", "TK Có doanh thu", "Doanh thu chưa thuế", "Thuế suất %", "TK thuế", "Tiền thuế", "Tổng thanh toán", "Số hoá đơn", "Ngày hoá đơn"];
export const PURCHASE_HEADER = ["Ngày hạch toán", "Ngày chứng từ", "Số chứng từ", "Mã NCC", "Tên NCC", "Diễn giải", "TK Nợ (giá vốn)", "TK Có", "Giá trị chưa thuế", "TK thuế", "Tiền thuế", "Tổng", "Số hoá đơn", "Ngày nhận hoá đơn", "Mã booking"];
export const JOURNAL_HEADER = ["Ngày hạch toán", "Ngày chứng từ", "Số chứng từ", "Diễn giải", "TK Nợ", "TK Có", "Số tiền", "Mã đối tượng", "Mã booking"];

/** Mã đối tượng: khách = code booking (không có danh mục KH trong MISA), NCC = tên viết liền không dấu */
export const supplierCode = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20) || "NCC";

export function misaExport(x: MisaInput): MisaExport {
  const yymm = x.month.slice(2).replace("-", "");
  const inMonth = (d: string) => monthOf(d) === x.month;
  const bk = new Map(x.bookings.map((b) => [b.id, b]));
  const svc = new Map(x.services.map((s) => [s.id, s]));
  const acc = new Map(x.accounts.map((a) => [a.id, a]));
  const cashTk = (id?: ID) => (id && acc.get(id)?.ledgerCode) || MISA_ACCOUNTS.unassignedCash;
  const seq = { PT: 0, PC: 0, BH: 0, MH: 0, NVK: 0 };
  const no = (k: keyof typeof seq) => `${k}${yymm}-${String(++seq[k]).padStart(3, "0")}`;

  const receipts: MisaRow[] = [RECEIPT_HEADER];
  const payments: MisaRow[] = [RECEIPT_HEADER];
  const journals: MisaRow[] = [JOURNAL_HEADER];

  // Khách trả (công ty nhận trực tiếp) / hoàn tiền / phí thu tiền
  for (const p of x.payments.filter((p) => inMonth(p.date)).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const b = bk.get(p.bookingId);
    const code = b?.code ?? "";
    const name = b?.customerName ?? "";
    const usd = p.currency === "USD";
    if (p.collectedByResourceId) {
      // Guide thu hộ: Nợ 141 (guide giữ) / Có 131
      journals.push([dmy(p.date), dmy(p.date), no("NVK"), `Guide ${x.guideName(p.collectedByResourceId)} thu hộ khách ${code}`, MISA_ACCOUNTS.advance, MISA_ACCOUNTS.receivable, p.amount, code, code]);
    } else if (p.kind === "REFUND") {
      payments.push([dmy(p.date), dmy(p.date), no("PC"), code, name, `Hoàn tiền khách ${code}`, MISA_ACCOUNTS.receivable, cashTk(p.accountId), p.amount, p.currency, usd ? p.fxRate ?? "" : "", usd ? p.originalAmount ?? "" : "", code]);
    } else {
      receipts.push([dmy(p.date), dmy(p.date), no("PT"), code, name, `Thu tiền khách ${code}${p.kind === "DEPOSIT" ? " (cọc)" : ""}`, cashTk(p.accountId), MISA_ACCOUNTS.receivable, p.amount, p.currency, usd ? p.fxRate ?? "" : "", usd ? p.originalAmount ?? "" : "", code]);
    }
    if (p.fee) payments.push([dmy(p.date), dmy(p.date), no("PC"), "", acc.get(p.accountId ?? "")?.name ?? "", `Phí thu tiền ${code}`, MISA_ACCOUNTS.fee, cashTk(p.accountId), p.fee, "VND", "", "", code]);
  }

  // Trả NCC (không tính khoản guide chi hộ — hạch toán ở bút toán 141)
  const guideSp = new Set(x.ledger.map((e) => e.supplierPaymentId).filter(Boolean));
  for (const sp of x.supplierPayments.filter((p) => inMonth(p.date) && !guideSp.has(p.id)).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const s = svc.get(sp.opsServiceId);
    const b = s ? bk.get(s.bookingId) : undefined;
    const sup = s?.supplierName ?? "";
    payments.push([dmy(sp.date), dmy(sp.date), no("PC"), supplierCode(sup), sup, `Trả NCC ${sup} · ${s?.description ?? ""} · ${b?.code ?? ""}`.trim(), MISA_ACCOUNTS.payable, cashTk(sp.accountId), sp.amount, "VND", "", "", b?.code ?? ""]);
  }

  // Sổ guide
  for (const e of x.ledger.filter((e) => inMonth(e.date)).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const code = bk.get(e.bookingId)?.code ?? "";
    const g = x.guideName(e.resourceId);
    if (e.kind === "ADVANCE" || e.kind === "TOPUP") {
      payments.push([dmy(e.date), dmy(e.date), no("PC"), "", g, `${e.kind === "ADVANCE" ? "Tạm ứng" : "Trả thêm"} guide ${g} · ${code}`, MISA_ACCOUNTS.advance, cashTk(e.accountId), e.amount, "VND", "", "", code]);
    } else if (e.kind === "RETURN") {
      receipts.push([dmy(e.date), dmy(e.date), no("PT"), "", g, `Guide ${g} nộp lại · ${code}`, cashTk(e.accountId), MISA_ACCOUNTS.advance, e.amount, "VND", "", "", code]);
    } else {
      const s = e.opsServiceId ? svc.get(e.opsServiceId) : undefined;
      // Chi hộ trả NCC: Nợ 331 / Có 141; chi lặt vặt không gắn dịch vụ: Nợ 632 / Có 141
      journals.push([dmy(e.date), dmy(e.date), no("NVK"), `Guide ${g} chi ${s ? `trả ${s.supplierName ?? ""} · ${s.description}` : e.note ?? "chi phí tour"} · ${code}`, s ? MISA_ACCOUNTS.payable : MISA_ACCOUNTS.cogs, MISA_ACCOUNTS.advance, e.amount, s ? supplierCode(s.supplierName ?? "") : "", code]);
    }
  }

  // Bút toán quỹ khác (thu / chi ngoài tour theo danh mục)
  const cats = new Map((x.categories ?? []).map((c) => [c.id, c]));
  const entryTk = (e: FinEntry) => {
    const c = e.categoryId ? cats.get(e.categoryId) : undefined;
    if (c?.ledgerCode) return c.ledgerCode;
    if (e.kind === "BANK_FEE") return MISA_ACCOUNTS.fee;
    return e.amount > 0 ? MISA_ACCOUNTS.otherIncome : MISA_ACCOUNTS.otherExpense;
  };
  /** Khoản chi vào lãi lỗ nhưng hạch toán ở tháng khác / nhiều tháng → qua 242 rồi phân bổ */
  const deferred = (e: FinEntry) => {
    if (e.amount >= 0 || e.kind === "TRANSFER" || e.kind === "OPENING") return false;
    if (e.categoryId && cats.get(e.categoryId)?.plGroup === "NON_PL") return false;
    const parts = entryAllocations(e);
    return parts.length > 1 || parts[0].month !== monthOf(e.date);
  };
  for (const e of x.entries.filter((e) => inMonth(e.date) && e.kind !== "OPENING")) {
    const tk = cashTk(e.accountId);
    const who = e.counterparty ?? "";
    const memo = [e.note, e.docNo && `CT ${e.docNo}`].filter(Boolean).join(" · ");
    if (e.kind === "TRANSFER") {
      if (e.amount > 0) journals.push([dmy(e.date), dmy(e.date), no("NVK"), e.note ?? "Chuyển quỹ", tk, "", e.amount, "", ""]);
      else journals.push([dmy(e.date), dmy(e.date), no("NVK"), e.note ?? "Chuyển quỹ", "", tk, -e.amount, "", ""]);
    } else if (e.amount > 0) {
      receipts.push([dmy(e.date), dmy(e.date), no("PT"), "", who, memo || "Thu khác", tk, entryTk(e), e.amount, "VND", "", "", ""]);
    } else {
      payments.push([dmy(e.date), dmy(e.date), no("PC"), "", who, memo || "Chi khác", deferred(e) ? MISA_ACCOUNTS.prepaid : entryTk(e), tk, -e.amount, "VND", "", "", ""]);
    }
  }
  // Phân bổ chi phí trả trước vào tháng xuất: Nợ TK chi phí / Có 242
  const lastDay = (() => {
    const [yy, mm] = x.month.split("-").map(Number);
    return `${x.month}-${String(new Date(yy, mm, 0).getDate()).padStart(2, "0")}`;
  })();
  for (const e of x.entries.filter(deferred)) {
    const parts = entryAllocations(e);
    const i = parts.findIndex((a) => a.month === x.month);
    if (i < 0) continue;
    journals.push([dmy(lastDay), dmy(e.date), no("NVK"), `Phân bổ ${i + 1}/${parts.length}: ${e.note ?? "chi phí trả trước"}`, entryTk(e), MISA_ACCOUNTS.prepaid, -parts[i].amount, "", ""]);
  }

  // Doanh thu & giá vốn theo tour ghi nhận trong tháng (ngày kết thúc tour)
  const sales: MisaRow[] = [SALES_HEADER];
  const purchases: MisaRow[] = [PURCHASE_HEADER];
  for (const b of x.bookings.filter((b) => monthOf(recognitionDate(b)) === x.month).sort((a, c) => (a.endDate < c.endDate ? -1 : 1))) {
    const adjs = x.adjustments.filter((a) => a.bookingId === b.id);
    const delta = adjs.reduce((t, a) => t + (a.kind === "EXTRA" || a.kind === "CANCEL_FEE" ? a.amount : -a.amount), 0);
    const revenue = b.status === "CANCELLED"
      ? adjs.filter((a) => a.kind === "CANCEL_FEE").reduce((t, a) => t + a.amount, 0)
      : (b.landTourVN || 0) + (b.landTourIntl || 0) + (b.airfare || 0) + delta;
    const date = dmy(recognitionDate(b));
    const invs = x.invoices.filter((i) => i.bookingId === b.id);
    if (revenue > 0) {
      if (invs.length) {
        const invTotal = invs.reduce((t, i) => t + i.amount, 0);
        for (const i of invs) {
          sales.push([date, dmy(i.invoiceDate), no("BH"), b.code, b.invoiceBuyerName ?? b.customerName, b.invoiceTaxCode ?? "", `Doanh thu tour ${b.code}`, MISA_ACCOUNTS.receivable, MISA_ACCOUNTS.revenue, i.amount - i.vatAmount, i.vatRate, MISA_ACCOUNTS.vatOut, i.vatAmount, i.amount, i.invoiceNo, dmy(i.invoiceDate)]);
        }
        // Phần doanh thu không xuất hoá đơn
        if (revenue - invTotal >= 1) sales.push([date, date, no("BH"), b.code, b.customerName, "", `Doanh thu tour ${b.code} (không xuất HĐ)`, MISA_ACCOUNTS.receivable, MISA_ACCOUNTS.revenue, revenue - invTotal, "", "", 0, revenue - invTotal, "", ""]);
      } else {
        sales.push([date, date, no("BH"), b.code, b.customerName, "", `Doanh thu tour ${b.code}${b.vatRequired ? " (chờ xuất HĐ)" : ""}`, MISA_ACCOUNTS.receivable, MISA_ACCOUNTS.revenue, revenue, "", "", 0, revenue, "", ""]);
      }
    }
    for (const s of x.services.filter((s) => s.bookingId === b.id && (s.status !== "CANCELLED" || s.category === "CANCELLATION"))) {
      const total = serviceAmount(s);
      if (!total) continue;
      const vat = s.invoiceVatAmount ?? 0;
      const sup = s.supplierName ?? "";
      purchases.push([date, s.invoiceReceivedAt ? dmy(s.invoiceReceivedAt) : date, no("MH"), supplierCode(sup), sup, `${s.description} · ${b.code}`, MISA_ACCOUNTS.cogs, MISA_ACCOUNTS.payable, total - vat, vat ? MISA_ACCOUNTS.vatIn : "", vat, total, s.invoiceNo ?? "", s.invoiceReceivedAt ? dmy(s.invoiceReceivedAt) : "", b.code]);
    }
  }

  return { receipts, payments, sales, purchases, journals };
}
