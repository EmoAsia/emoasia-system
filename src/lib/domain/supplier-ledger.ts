/**
 * Sổ công nợ nhà cung cấp — một nguồn tính duy nhất cho mọi trang:
 * Trả NCC (/operations/payables), phải trả & dòng tiền (/finance),
 * danh sách / hồ sơ NCC (/suppliers) và cảnh báo NCC.
 *
 * Quy tắc tính một dịch vụ vào nợ NCC (`countsAsSupplierCost`):
 * - booking đã gửi điều hành (chưa gửi = sales mới dự kiến, chưa đặt với NCC);
 * - dịch vụ không huỷ, hoặc là dòng phí huỷ (CANCELLATION) — giống quyết toán / MISA.
 * Huỷ booking không tự huỷ dịch vụ: điều hành huỷ từng dịch vụ với NCC, phần chưa huỷ vẫn là nợ.
 */
import type { Supplier } from "./catalog";
import { overpaidOf, serviceAmount } from "./finance";
import { payeeKey, supplierDueDate, supplierKey } from "./suppliers";
import type { Booking, ISODate, OpsService, SupplierPayment } from "./types";

export function countsAsSupplierCost(s: Pick<OpsService, "status" | "category">, b: Pick<Booking, "opsStatus"> | undefined): boolean {
  if (!b || b.opsStatus === "NOT_SENT") return false;
  return s.status !== "CANCELLED" || s.category === "CANCELLATION";
}

/** Một dịch vụ trong sổ NCC */
export interface SupplierLine {
  service: OpsService;
  booking: Booking;
  /** Khoá gom NCC: id hồ sơ NCC, không có thì tên đã chuẩn hoá */
  key: string;
  name: string;
  supplierId?: string;
  amount: number;
  payments: SupplierPayment[];
  paid: number;
  /** Đã nằm trong tiền guide đang giữ (tạm ứng / thu hộ) — chờ quyết toán guide, không trả thẳng nữa */
  covered: number;
  /** Còn phải trả */
  due: number;
  /** Hạn trả: hạn cọc NCC → điều khoản thanh toán của NCC → ngày dịch vụ → ngày khởi hành */
  dueDate?: ISODate;
}

type Terms = (supplierId: string) => Pick<Supplier, "paymentMethod" | "paymentDays"> | undefined;

/** `cover`: phần đã nằm trong tiền guide giữ — `guideCover(d)` */
export function supplierLines(services: OpsService[], payments: SupplierPayment[], bookings: Booking[], termsOf?: Terms, cover?: ReadonlyMap<string, number>): SupplierLine[] {
  const byService = new Map<string, SupplierPayment[]>();
  for (const p of payments) byService.set(p.opsServiceId, [...(byService.get(p.opsServiceId) ?? []), p]);
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const out: SupplierLine[] = [];
  for (const s of services) {
    const b = byId.get(s.bookingId);
    if (!b || !countsAsSupplierCost(s, b)) continue;
    const name = s.supplierName?.trim() || "Chưa có nhà cung cấp";
    const key = payeeKey(s) ?? `name:${supplierKey(name) || "unknown"}`;
    const pays = byService.get(s.id) ?? [];
    const amount = serviceAmount(s);
    const paid = pays.reduce((t, p) => t + p.amount, 0);
    const covered = cover?.get(s.id) ?? 0;
    const terms = s.supplierId ? termsOf?.(s.supplierId) : undefined;
    out.push({ service: s, booking: b, key, name, supplierId: s.supplierId, amount, payments: pays, paid, covered, due: amount - paid - covered, dueDate: supplierDueDate(terms, s.date ?? b.startDate, s.depositDue) });
  }
  return out;
}

/** Phần còn nợ của một dòng (bỏ sai lệch làm tròn) */
export const isOutstanding = (l: Pick<SupplierLine, "due">) => l.due > 0.5;

/** Tên hiển thị của nhóm: tên ghi nhiều nhất */
function commonName(lines: Pick<SupplierLine, "name">[]): string {
  const n = new Map<string, number>();
  for (const l of lines) n.set(l.name, (n.get(l.name) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

export interface SupplierGroup {
  key: string;
  name: string;
  supplierId?: string;
  items: SupplierLine[];
  total: number;
}

/** Các khoản còn phải trả, gom theo NCC; sắp theo hạn sớm nhất */
export function outstandingBySupplier(services: OpsService[], payments: SupplierPayment[], bookings: Booking[], termsOf?: Terms, cover?: ReadonlyMap<string, number>): SupplierGroup[] {
  const groups = new Map<string, SupplierLine[]>();
  for (const l of supplierLines(services, payments, bookings, termsOf, cover).filter(isOutstanding)) groups.set(l.key, [...(groups.get(l.key) ?? []), l]);
  const byDue = (a: { dueDate?: ISODate }, c: { dueDate?: ISODate }) => (a.dueDate ?? "9").localeCompare(c.dueDate ?? "9");
  return [...groups.entries()]
    .map(([key, items]) => ({ key, name: commonName(items), supplierId: items[0].supplierId, items: items.sort(byDue), total: items.reduce((t, l) => t + l.due, 0) }))
    .sort((a, c) => byDue(a.items[0], c.items[0]));
}

/** NCC còn phải hoàn cho 1 dịch vụ: huỷ không mất phí, phí huỷ nhỏ hơn cọc, giảm giá sau khi trả */
export interface SupplierOver {
  service: OpsService;
  booking: Booking;
  name: string;
  supplierId?: string;
  paid: number;
  over: number;
}

/** Các khoản NCC phải hoàn, nhiều tiền trước */
export function supplierOverpaid(services: OpsService[], payments: SupplierPayment[], bookings: Booking[]): SupplierOver[] {
  const paid = new Map<string, number>();
  for (const p of payments) paid.set(p.opsServiceId, (paid.get(p.opsServiceId) ?? 0) + p.amount);
  const byId = new Map(bookings.map((b) => [b.id, b]));
  return services.flatMap((s) => {
    const n = paid.get(s.id) ?? 0, booking = n > 0 ? byId.get(s.bookingId) : undefined;
    const over = booking ? overpaidOf(s, n) : 0;
    return over ? [{ service: s, booking: booking!, name: s.supplierName?.trim() || "Chưa có nhà cung cấp", supplierId: s.supplierId, paid: n, over }] : [];
  }).sort((a, b) => b.over - a.over);
}

export interface SupplierRecon {
  key: string;
  name: string;
  services: number;
  /** Phát sinh trong kỳ (theo ngày dịch vụ, không có ngày → ngày kết thúc tour) */
  incurred: number;
  paidInPeriod: number;
  /** Luỹ kế tới cuối kỳ */
  totalCost: number;
  totalPaid: number;
  balance: number;
  vatServices: number;
  missingInvoices: number;
}

const monthOf = (d: ISODate) => d.slice(0, 7);

/** Đối chiếu công nợ NCC theo tháng (phát sinh / đã trả trong kỳ, luỹ kế, thiếu hoá đơn) */
export function supplierReconciliation(month: string, lines: SupplierLine[]): SupplierRecon[] {
  const end = `${month}-31`;
  const groups = new Map<string, SupplierLine[]>();
  for (const l of lines) groups.set(l.key, [...(groups.get(l.key) ?? []), l]);
  const out: SupplierRecon[] = [];
  for (const [key, ls] of groups) {
    const r: SupplierRecon = { key, name: commonName(ls), services: 0, incurred: 0, paidInPeriod: 0, totalCost: 0, totalPaid: 0, balance: 0, vatServices: 0, missingInvoices: 0 };
    for (const l of ls) {
      const s = l.service;
      const d = s.date ?? l.booking.endDate;
      if (d <= end) {
        r.totalCost += l.amount;
        if (monthOf(d) === month) {
          r.incurred += l.amount;
          r.services++;
          if (s.vat === "VAT") {
            r.vatServices++;
            if (!s.invoiceNo) r.missingInvoices++;
          }
        }
      }
      for (const p of l.payments) {
        if (p.date <= end) r.totalPaid += p.amount;
        if (monthOf(p.date) === month) r.paidInPeriod += p.amount;
      }
    }
    r.balance = r.totalCost - r.totalPaid;
    if (r.incurred || r.paidInPeriod || Math.abs(r.balance) >= 1) out.push(r);
  }
  return out.sort((a, x) => x.balance - a.balance);
}
