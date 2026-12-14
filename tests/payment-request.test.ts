import { describe, expect, it } from "vitest";
import { isOpenRequest, payRequestError, requestedByService, serviceRequestState, type PaymentRequest, type PaymentRequestLine } from "@/lib/domain/payment-request";

const req = (id: string, status: PaymentRequest["status"], at: string, extra: Partial<PaymentRequest> = {}): PaymentRequest =>
  ({ id, status, kind: "FULL", amount: 0, currency: "VND", attachments: [], requestedAt: at, ...extra });
const line = (requestId: string, opsServiceId: string, amount: number): PaymentRequestLine => ({ id: `${requestId}-${opsServiceId}`, requestId, bookingId: "b", opsServiceId, amount });

describe("payment request", () => {
  it("đề nghị đang chạy = chờ lập lệnh / chờ NH duyệt", () => {
    expect(isOpenRequest({ status: "PENDING" })).toBe(true);
    expect(isOpenRequest({ status: "ORDERED" })).toBe(true);
    expect(isOpenRequest({ status: "PAID" })).toBe(false);
    expect(isOpenRequest({ status: "REJECTED" })).toBe(false);
  });

  it("cộng số đang đề nghị theo dịch vụ, bỏ đề nghị đã chi / từ chối", () => {
    const reqs = [req("r1", "PENDING", "2026-12-01"), req("r2", "ORDERED", "2026-12-02"), req("r3", "PAID", "2026-11-01"), req("r4", "REJECTED", "2026-11-02")];
    const lines = [line("r1", "s1", 100), line("r2", "s1", 50), line("r3", "s1", 999), line("r4", "s2", 70)];
    const m = requestedByService(reqs, lines);
    expect(m.get("s1")).toBe(150);
    expect(m.has("s2")).toBe(false);
  });

  it("tình trạng dịch vụ: ưu tiên đề nghị đang chạy, không thì đề nghị mới nhất", () => {
    const reqs = [req("r1", "REJECTED", "2026-12-01", { rejectReason: "thiếu hoá đơn" }), req("r2", "PENDING", "2026-11-01")];
    const lines = [line("r1", "s1", 100), line("r2", "s1", 40)];
    expect(serviceRequestState("s1", reqs, lines)).toEqual({ status: "PENDING", amount: 40, reason: undefined });
    expect(serviceRequestState("s1", [reqs[0]], [lines[0]])).toEqual({ status: "REJECTED", amount: 100, reason: "thiếu hoá đơn" });
    expect(serviceRequestState("s9", reqs, lines)).toBeUndefined();
  });

  it("kiểm tra đề nghị: 1 NCC, có số tiền, không vượt phần còn lại", () => {
    const base = { serviceId: "s1", amount: 100, supplierKey: "a", due: 300, requested: 0, label: "Khách sạn" };
    expect(payRequestError([])).toBeTruthy();
    expect(payRequestError([base])).toBeUndefined();
    expect(payRequestError([base, { ...base, serviceId: "s2", supplierKey: "b" }])).toMatch(/1 nhà cung cấp/);
    expect(payRequestError([{ ...base, amount: 0 }])).toMatch(/Nhập số tiền/);
    expect(payRequestError([{ ...base, amount: 250, requested: 100 }])).toMatch(/chỉ còn 200/);
  });
});
