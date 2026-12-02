/**
 * Dữ liệu GIẢ trình diễn Kế toán & quyết toán (F1–F3) trên bản demo / local:
 * quỹ, phí thu tiền, guide thu hộ + tạm ứng, dự toán ↔ thực tế, phát sinh, phiếu chờ duyệt / đã duyệt,
 * hoá đơn đầu ra / đầu vào, số dư đầu kỳ, sao kê, 1 tháng đã khoá sổ.
 */
import { settlementFigures, settlementSnapshot, type FinAccount } from "../domain/accounting";
import { addDays } from "../domain/dates";
import { serviceAmount } from "../domain/finance";
import type { Booking } from "../domain/types";
import type { DB } from "./seed";

/** Giống danh sách mặc định trong db/0103_finance.sql */
const ACCOUNTS: Omit<FinAccount, "id">[] = [
  { name: "Tiền mặt văn phòng", kind: "CASH", currency: "VND", ledgerCode: "1111", active: true, sort: 10 },
  { name: "TK công ty VND", kind: "BANK", currency: "VND", ledgerCode: "1121", active: true, sort: 20 },
  { name: "TK công ty USD", kind: "BANK", currency: "USD", ledgerCode: "1122", active: true, sort: 30 },
  { name: "OnePay", kind: "GATEWAY", currency: "VND", ledgerCode: "1131", active: true, sort: 40 },
  { name: "9Pay", kind: "GATEWAY", currency: "VND", ledgerCode: "1131", active: true, sort: 50 },
  { name: "Wise", kind: "GATEWAY", currency: "USD", ledgerCode: "1131", active: true, sort: 60 },
  { name: "Western Union", kind: "GATEWAY", currency: "USD", ledgerCode: "1131", active: true, sort: 70 },
  { name: "POS thẻ", kind: "POS", currency: "VND", ledgerCode: "1131", active: true, sort: 80 },
  { name: "TK cá nhân", kind: "PERSONAL", currency: "VND", active: true, sort: 90 },
];

export function seedFinance(db: DB, id: (p: string) => string, today: string) {
  db.finAccounts = ACCOUNTS.map((a) => ({ ...a, id: id("acc") }));
  const acc = (name: string) => db.finAccounts.find((a) => a.name === name)!.id;
  const admin = db.users.find((u) => u.role === "ADMIN")!;
  const opsUser = db.users.find((u) => u.role === "OPERATOR") ?? admin;
  const guides = db.resources.filter((r) => r.kind === "GUIDE");
  const svcOf = (b: Booking) => db.services.filter((s) => s.bookingId === b.id);

  // Quỹ cho thanh toán đã có: cọc qua OnePay (phí 2,2%) / Wise, phần còn lại chuyển khoản công ty
  db.payments.forEach((p, i) => {
    if (p.kind === "DEPOSIT") {
      p.accountId = i % 3 === 0 ? acc("Wise") : acc("OnePay");
      p.method = i % 3 === 0 ? "Wise" : "OnePay";
      p.fee = Math.round(p.amount * (i % 3 === 0 ? 0.006 : 0.022));
    } else {
      p.accountId = acc("TK công ty VND");
      p.method = "Bank Transfer";
    }
  });
  db.supplierPayments.forEach((sp) => (sp.accountId = acc("TK công ty VND")));

  // Dự toán cho booking đã gửi điều hành: từ phiếu điều tour, xe/guide dự toán thấp hơn thực tế một chút
  for (const b of db.bookings.filter((x) => x.opsStatus !== "NOT_SENT")) {
    const lines = svcOf(b).filter((s) => s.status !== "CANCELLED").map((s) => ({
      category: s.category, description: s.description, supplierName: s.supplierName,
      amount: Math.round(serviceAmount(s) * (s.category === "TRANSPORT" ? 0.92 : 1)),
    }));
    db.budgets.push({
      id: id("bud"), bookingId: b.id, price: b.landTourVN + b.landTourIntl + b.airfare, cost: lines.reduce((t, l) => t + l.amount, 0),
      lines, source: "SEND_TO_OPS", createdById: b.salesId,
    });
  }

  const ended = db.bookings
    .filter((b) => b.opsStatus === "COMPLETED" && b.status !== "CANCELLED" && b.endDate < today)
    .sort((a, x) => (a.endDate < x.endDate ? -1 : 1));
  // 2 tour cũ nhất: đã quyết toán trên sổ cũ
  for (const b of ended.slice(0, 2)) Object.assign(b, { settlementStatus: "APPROVED", settlementLegacy: true, settledAt: `${addDays(today, -20)}T03:00:00.000Z`, settlementNote: "Quyết toán trên sổ cũ (trước khi dùng app)" });
  const [approved, submitted, open] = ended.slice(2);

  /** Guide thu phần còn lại bằng tiền mặt, được tạm ứng, chi hộ vé, nộp lại đủ (hoặc chưa nộp) */
  const guideFlow = (b: Booking, guideIdx: number, returnAll: boolean) => {
    const g = guides[guideIdx % guides.length];
    const bal = db.payments.find((p) => p.bookingId === b.id && p.kind === "BALANCE");
    if (bal) {
      bal.collectedByResourceId = g.id;
      bal.accountId = undefined;
      bal.method = `Guide ${g.name} thu tiền mặt`;
    }
    const advance = 6_000_000;
    db.guideLedger.push({ id: id("gl"), bookingId: b.id, resourceId: g.id, kind: "ADVANCE", amount: advance, date: b.startDate, accountId: acc("Tiền mặt văn phòng"), note: "Tạm ứng vé, ăn trưa", createdById: opsUser.id });
    const ticket = svcOf(b).find((s) => s.category === "TICKET" || s.category === "OTHER");
    let spent = 0;
    if (ticket) {
      const paid = db.supplierPayments.filter((x) => x.opsServiceId === ticket.id).reduce((t, x) => t + x.amount, 0);
      const amt = Math.min(serviceAmount(ticket) - paid, 4_500_000);
      if (amt > 0) {
        const spId = id("sp");
        db.supplierPayments.push({ id: spId, opsServiceId: ticket.id, date: addDays(b.startDate, 1), amount: amt, method: `Guide ${g.name} chi`, createdById: opsUser.id });
        db.guideLedger.push({ id: id("gl"), bookingId: b.id, resourceId: g.id, kind: "SPEND", amount: amt, date: addDays(b.startDate, 1), opsServiceId: ticket.id, supplierPaymentId: spId, receiptUrl: "https://example.com/receipt-demo.jpg", note: "Vé tham quan", createdById: opsUser.id });
        spent += amt;
      }
    }
    const holding = advance + (bal?.amount ?? 0) - spent;
    if (returnAll && holding > 0) {
      db.guideLedger.push({ id: id("gl"), bookingId: b.id, resourceId: g.id, kind: "RETURN", amount: holding, date: addDays(b.endDate, 1), accountId: acc("Tiền mặt văn phòng"), note: "Nộp lại sau tour", createdById: opsUser.id });
    } else if (!returnAll && holding > 2_000_000) {
      db.guideLedger.push({ id: id("gl"), bookingId: b.id, resourceId: g.id, kind: "RETURN", amount: holding - 1_500_000, date: addDays(b.endDate, 1), accountId: acc("Tiền mặt văn phòng"), note: "Nộp lại một phần", createdById: opsUser.id });
    }
  };

  const figures = (b: Booking) =>
    settlementFigures({
      booking: b, services: svcOf(b), payments: db.payments.filter((p) => p.bookingId === b.id), supplierPayments: db.supplierPayments,
      adjustments: db.adjustments.filter((a) => a.bookingId === b.id), ledger: db.guideLedger.filter((g) => g.bookingId === b.id),
      budget: db.budgets.find((x) => x.bookingId === b.id),
    });

  if (approved) {
    guideFlow(approved, 0, true);
    approved.vatRequired = true;
    approved.invoiceBuyerName = `${approved.customerName} (demo)`;
    approved.invoiceTaxCode = "0100000000";
    const f = figures(approved);
    db.salesInvoices.push({ id: id("inv"), bookingId: approved.id, invoiceNo: "0000101", invoiceDate: addDays(approved.endDate, 2), amount: f.revenue, vatRate: 8, vatAmount: Math.round((f.revenue * 8) / 108), createdById: admin.id });
    const at = `${addDays(approved.endDate, 4)}T08:00:00.000Z`;
    Object.assign(approved, {
      settlementStatus: "APPROVED", settlementSubmittedAt: `${addDays(approved.endDate, 3)}T08:00:00.000Z`, settlementSubmittedById: opsUser.id,
      settledAt: at, settledById: admin.id, settlementSnapshot: settlementSnapshot(f, at),
    });
  }
  if (submitted) {
    guideFlow(submitted, 1, true);
    db.adjustments.push({ id: id("adj"), bookingId: submitted.id, kind: "EXTRA", amount: 1_800_000, date: submitted.endDate, reason: "Phụ thu phòng đơn 2 đêm (demo)", createdById: opsUser.id });
    const extra = db.payments.find((p) => p.bookingId === submitted.id && p.kind === "BALANCE");
    db.payments.push({ id: id("pay"), bookingId: submitted.id, date: submitted.endDate, amount: 1_800_000, currency: "VND", kind: "BALANCE", accountId: acc("POS thẻ"), method: "POS thẻ", fee: 39_600, note: "Thu phụ thu bằng thẻ", collectedByUserId: extra ? undefined : admin.id });
    submitted.vatRequired = false;
    Object.assign(submitted, { settlementStatus: "SUBMITTED", settlementSubmittedAt: `${addDays(today, -1)}T09:00:00.000Z`, settlementSubmittedById: opsUser.id, settlementNote: "Xe phát sinh thêm 1 buổi tối (demo)" });
  }
  if (open) {
    guideFlow(open, 2, false); // guide còn giữ 1,5tr → chưa gửi được
    open.vatRequired = true;
    open.invoiceBuyerName = `${open.customerName} Co., Ltd (demo)`;
  }

  // Hoá đơn NCC: dịch vụ khách sạn của tour đã kết thúc có VAT
  for (const s of db.services.filter((x) => x.category === "HOTEL" && ended.some((b) => b.id === x.bookingId))) {
    s.vat = "VAT";
    if (s.invoiceNo) {
      s.invoiceAmount = serviceAmount(s);
      s.invoiceVatAmount = Math.round((serviceAmount(s) * 8) / 108);
    }
  }

  // Số dư đầu kỳ, phí ngân hàng, sao kê, khoá sổ tháng trước nữa
  const first = `${addDays(today, -75).slice(0, 7)}-01`;
  db.finEntries.push(
    { id: id("fe"), accountId: acc("Tiền mặt văn phòng"), date: first, kind: "OPENING", amount: 50_000_000, note: "Số dư đầu kỳ (demo)", createdById: admin.id },
    { id: id("fe"), accountId: acc("TK công ty VND"), date: first, kind: "OPENING", amount: 800_000_000, note: "Số dư đầu kỳ (demo)", createdById: admin.id },
    { id: id("fe"), accountId: acc("TK công ty VND"), date: addDays(today, -10), kind: "BANK_FEE", amount: -165_000, note: "Phí quản lý tài khoản (demo)", createdById: admin.id },
  );
  const locked = addDays(`${today.slice(0, 7)}-01`, -40).slice(0, 7);
  db.finPeriods.push({ id: id("per"), month: locked, lockedAt: `${addDays(today, -12)}T02:00:00.000Z`, lockedById: admin.id, note: "Demo" });
}
