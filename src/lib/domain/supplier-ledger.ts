/**
 * Sổ công nợ nhà cung cấp — một nguồn tính duy nhất cho mọi trang:
 * Trả NCC (/operations/payables), phải trả & dòng tiền (/finance),
 * danh sách / hồ sơ NCC (/suppliers) và cảnh báo NCC.
 *
 * Quy tắc tính một dịch vụ vào nợ NCC (`countsAsSupplierCost`):
 * - booking đã gửi điều hành (chưa gửi = sales mới dự kiến, chưa đặt với NCC);
 * - dịch vụ còn phải trả (`owesSupplier`): không huỷ, NCC không từ chối, không phải dòng Chi phí chuẩn của booking import.
 * Dịch vụ chưa được NCC xác nhận vẫn tính (dự trù tiền ra); màn trả tiền ghi rõ tình trạng và không tick sẵn.
 * Huỷ booking không tự huỷ dịch vụ: điều hành huỷ từng dịch vụ với NCC, phần chưa huỷ vẫn là nợ.
 */
import { overpaidOf, serviceAmount } from "./finance";
import { monthEnd } from "./finance/reports";
import { depositMet, isImportCostLine, owesSupplier, payeeKey, supplierDueDate, supplierKey, type PayTerms } from "./suppliers";
import type { Booking, ISODate, OpsService, SupplierPayment } from "./types";

export const countsAsSupplierCost = (s: Pick<OpsService, "status" | "description" | "supplierId" | "resourceId">, b: Pick<Booking, "opsStatus"> | undefined): boolean => !!b && b.opsStatus !== "NOT_SENT" && owesSupplier(s);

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
  /** Hạn trả: hạn cọc NCC (tới khi trả đủ cọc) → điều khoản thanh toán của NCC → ngày dịch vụ → ngày đến */
  dueDate?: ISODate;
}

type Terms = (supplierId: string) => PayTerms | undefined;

/** Hạn trả phần còn lại của 1 dịch vụ; `paid` = đã trả (nơi nhắc việc cộng cả phần đang đề nghị) */
export const serviceDueDate = (s: Pick<OpsService, "date" | "checkOut" | "depositDue" | "unitPrice" | "quantity">, b: Pick<Booking, "startDate">, terms: PayTerms | undefined, paid: number): ISODate | undefined =>
  supplierDueDate(terms, { date: s.date ?? b.startDate, checkOut: s.checkOut }, s.depositDue && !depositMet(serviceAmount(s), paid, terms?.depositPct) ? s.depositDue : undefined);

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
    out.push({ service: s, booking: b, key, name, supplierId: s.supplierId, amount, payments: pays, paid, covered, due: amount - paid - covered, dueDate: serviceDueDate(s, b, terms, paid + covered) });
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

/** Kỳ đối chiếu với NCC: cả tháng hoặc nửa tháng (nhà xe, nhà hàng hay chốt ngày 15 và cuối tháng) */
export function statementPeriod(month: string, half?: string): { from: ISODate; to: ISODate; half: "" | "1" | "2" } {
  const end = monthEnd(month);
  return half === "1" ? { from: `${month}-01`, to: `${month}-15`, half } : half === "2" ? { from: `${month}-16`, to: end, half } : { from: `${month}-01`, to: end, half: "" };
}

export interface SupplierStatement {
  /** Công ty nợ NCC đầu / cuối kỳ (âm = NCC đang giữ tiền của công ty: cọc trước, trả thừa, chưa hoàn) */
  opening: number;
  incurred: number;
  paid: number;
  closing: number;
  /** Dịch vụ dùng trong kỳ, theo ngày */
  lines: SupplierLine[];
  /** Tiền trả (+) / NCC hoàn (−) trong kỳ */
  payments: { payment: SupplierPayment; service: OpsService; booking: Booking }[];
}

/**
 * Bảng đối chiếu với 1 NCC: đầu kỳ + phát sinh (theo ngày dùng) − đã trả = cuối kỳ. `services`: mọi dịch vụ của NCC, kể cả đã huỷ —
 * tiền đã trả cho dịch vụ huỷ vẫn là tiền NCC đang giữ.
 */
export function supplierStatement(services: OpsService[], payments: SupplierPayment[], bookings: Booking[], from: ISODate, to: ISODate, termsOf?: Terms): SupplierStatement {
  const all = supplierLines(services, payments, bookings, termsOf), used = (l: SupplierLine) => l.service.date ?? l.booking.endDate;
  const bk = new Map(bookings.map((b) => [b.id, b])), sv = new Map(services.filter((s) => bk.has(s.bookingId)).map((s) => [s.id, s]));
  const mine = payments.filter((p) => sv.has(p.opsServiceId));
  const cost = (ls: SupplierLine[]) => ls.reduce((t, l) => t + l.amount, 0), sum = (ps: SupplierPayment[]) => ps.reduce((t, p) => t + p.amount, 0);
  const opening = cost(all.filter((l) => used(l) < from)) - sum(mine.filter((p) => p.date < from));
  const lines = all.filter((l) => used(l) >= from && used(l) <= to).sort((a, b) => used(a).localeCompare(used(b)));
  const inPeriod = mine.filter((p) => p.date >= from && p.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  const incurred = cost(lines), paid = sum(inPeriod);
  return {
    opening, incurred, paid, closing: opening + incurred - paid, lines,
    payments: inPeriod.map((payment) => { const service = sv.get(payment.opsServiceId)!; return { payment, service, booking: bk.get(service.bookingId)! }; }),
  };
}

/**
 * Dịch vụ đã dùng xong mà chưa nhận hoá đơn của NCC. Bỏ: chưa xác nhận, khách tự đặt, guide, phí huỷ, chi phí chuẩn import, NCC không xuất VAT, giá 0.
 */
export const missingInvoice = (s: OpsService, b: Pick<Booking, "opsStatus"> | undefined, today: ISODate): boolean =>
  !!b && b.opsStatus !== "NOT_SENT" && s.status === "BOOKED" && !s.invoiceReceivedAt && !s.selfBooked && !s.resourceId && s.category !== "CANCELLATION"
  && !isImportCostLine(s) && s.vat !== "NO_VAT" && serviceAmount(s) > 0.5 && !!s.date && (s.checkOut ?? s.date) < today;
