import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { addDays, todayISO } from "@/lib/domain/dates";
import { BOOKING_STATUSES, OPS_STATUSES, REQUEST_STATUSES, ROLES } from "@/lib/domain/types";

/** Dữ liệu mẫu chạy local: đủ case cho từng màn, dữ liệu nối với nhau đúng */
const today = todayISO();
const d = createSeed(today);

describe("seed — đủ case", () => {
  it("booking mẫu Emma vẫn đứng đầu, người dùng đầu là Quản trị", () => {
    expect(d.bookings[0].customerName).toBe("Ms. Emma Carter");
    expect(d.users[0].role).toBe("ADMIN");
  });
  it("mỗi vai trò có ít nhất 1 người dùng", () => {
    for (const r of ROLES) expect(d.users.some((u) => u.role === r), r).toBe(true);
    expect(new Set(d.users.map((u) => u.email)).size).toBe(d.users.length);
  });
  it("request ở mọi trạng thái, có request chưa gán sales và follow-up quá hạn", () => {
    for (const s of REQUEST_STATUSES) expect(d.requests.some((r) => r.status === s), s).toBe(true);
    expect(d.requests.some((r) => !r.salesId)).toBe(true);
    expect(d.requests.some((r) => r.nextFollowUpAt && r.nextFollowUpAt < today && r.status !== "WON" && r.status !== "LOST")).toBe(true);
    expect(d.quotes.some((q) => q.pricingMode === "MANUAL" && (q.priceLines?.length ?? 0) > 0)).toBe(true);
    expect(d.quotes.some((q) => (q.paxTiers?.length ?? 0) > 0)).toBe(true);
  });
  it("booking ở mọi trạng thái bán / điều hành / quyết toán", () => {
    for (const s of BOOKING_STATUSES) expect(d.bookings.some((b) => b.status === s), s).toBe(true);
    for (const s of OPS_STATUSES) expect(d.bookings.some((b) => b.opsStatus === s), s).toBe(true);
    for (const s of ["OPEN", "SUBMITTED", "APPROVED"]) expect(d.bookings.some((b) => b.settlementStatus === s), s).toBe(true);
    expect(d.bookings.some((b) => !b.requestId && b.settlementLegacy)).toBe(true);
    expect(d.bookings.some((b) => b.startDate <= today && b.endDate >= today && b.status !== "CANCELLED")).toBe(true);
    expect(d.bookings.some((b) => b.startDate > today && b.startDate <= addDays(today, 3))).toBe(true);
    expect(d.bookings.some((b) => b.adults >= 20 && b.supportSalesId)).toBe(true);
  });
  it("tiền: USD + VND, hoàn tiền, guide thu hộ, phí, trả NCC gộp, sổ guide, khoá sổ", () => {
    expect(d.payments.some((p) => p.currency === "USD") && d.payments.some((p) => p.currency === "VND")).toBe(true);
    expect(d.payments.some((p) => p.kind === "REFUND")).toBe(true);
    expect(d.payments.some((p) => p.collectedByResourceId)).toBe(true);
    expect(d.payments.some((p) => (p.fee ?? 0) > 0)).toBe(true);
    const batches = d.supplierPayments.filter((p) => p.batchId).map((p) => d.services.find((s) => s.id === p.opsServiceId)!.bookingId);
    expect(new Set(batches).size).toBeGreaterThan(1);
    for (const k of ["ADVANCE", "SPEND", "RETURN"]) expect(d.guideLedger.some((g) => g.kind === k), k).toBe(true);
    expect(d.adjustments.length).toBeGreaterThan(0);
    expect(d.finPeriods.length).toBe(1);
    expect(d.bookings.filter((b) => b.settlementStatus === "APPROVED" && !b.settlementLegacy).every((b) => b.settlementSnapshot)).toBe(true);
  });
  it("booking rải ít nhất 4 tháng khác nhau (báo cáo tháng / hoa hồng)", () => {
    expect(new Set(d.bookings.map((b) => b.endDate.slice(0, 7))).size).toBeGreaterThanOrEqual(4);
  });
});

describe("seed — dữ liệu nối đúng", () => {
  const ids = (xs: { id: string }[]) => new Set(xs.map((x) => x.id));
  const bookings = ids(d.bookings);
  const users = ids(d.users);
  it("mọi khoản thuộc booking / dịch vụ / người dùng có thật", () => {
    for (const x of [...d.payments, ...d.services, ...d.travellers, ...d.customerInvoices, ...d.guideLedger, ...d.adjustments, ...d.budgets, ...d.assignments]) {
      expect(bookings.has(x.bookingId)).toBe(true);
    }
    const services = ids(d.services);
    for (const p of d.supplierPayments) expect(services.has(p.opsServiceId)).toBe(true);
    for (const b of d.bookings) {
      expect(users.has(b.salesId)).toBe(true);
      if (b.opsOwnerId) expect(users.has(b.opsOwnerId)).toBe(true);
      if (b.requestId) expect(d.requests.find((r) => r.id === b.requestId)?.bookingId).toBe(b.id);
      expect(b.endDate >= b.startDate).toBe(true);
    }
    for (const r of d.requests) if (r.salesId) expect(users.has(r.salesId)).toBe(true);
  });
  it("không số tiền âm / NaN", () => {
    for (const x of [...d.payments, ...d.supplierPayments]) expect(Number.isFinite(x.amount) && x.amount > 0).toBe(true);
    for (const s of d.services) expect(Number.isFinite(s.unitPrice * s.quantity)).toBe(true);
  });
});
