import { describe, expect, it } from "vitest";
import { bookingAttention, itineraryDays } from "@/lib/domain/booking-attention";
import type { OpsService, Traveller } from "@/lib/domain/types";
import type { DueStatus } from "@/lib/domain/schedule";

const svc = (p: Partial<OpsService>): OpsService => ({ id: p.id ?? "s1", bookingId: "b", category: "HOTEL", description: "Hotel", status: "BOOKED", unitPrice: 1_000_000, quantity: 1, ...p });
const tr = (p: Partial<Traveller> = {}): Traveller => ({ id: Math.random().toString(), bookingId: "b", name: "A", passportNo: "X1", visaStatus: "EXEMPT", room: "R1", ...p });
const base = {
  booking: { adults: 2, children: 0, startDate: "2026-12-20", endDate: "2026-12-24", opsStatus: "IN_PROGRESS" as const, status: "RECEIVED" as const, finalConfirmationAt: "x" },
  services: [svc({})],
  travellers: [tr(), tr()],
  flights: [{ direction: "ARRIVAL" as const }, { direction: "DEPARTURE" as const }],
  dues: [] as DueStatus[],
  paid: 1,
  receivable: 0,
  paidBySvc: new Map<string, number>([["s1", 1_000_000]]),
  guideHeld: 0,
  today: "2026-12-01",
};
const keys = (x: Parameters<typeof bookingAttention>[0]) => bookingAttention(x).map((i) => i.key);

describe("bookingAttention", () => {
  it("không có việc khi mọi thứ đủ", () => {
    expect(bookingAttention(base)).toEqual([]);
  });
  it("dịch vụ chưa xác nhận, NCC từ chối, giữ chỗ sắp hết", () => {
    const k = keys({ ...base, services: [svc({ id: "a", status: "REQUESTED" }), svc({ id: "b", status: "DECLINED" }), svc({ id: "c", status: "ON_HOLD", holdUntil: "2026-12-02" })] });
    expect(k).toEqual(expect.arrayContaining(["open", "declined", "hold"]));
    expect(bookingAttention({ ...base, services: [svc({ status: "DECLINED" })] })[0].tone).toBe("red");
  });
  it("chưa gửi điều hành: không lặp mục bàn giao", () => {
    const k = keys({ ...base, booking: { ...base.booking, opsStatus: "NOT_SENT" }, services: [svc({ status: "PENDING" })], travellers: [], paid: 0 });
    expect(k).toEqual([]);
  });
  it("khách, hộ chiếu sắp hết hạn, chưa xếp phòng", () => {
    const k = keys({ ...base, travellers: [tr({ passportExpiry: "2027-01-01", room: "" })] });
    expect(k).toEqual(expect.arrayContaining(["travellers", "passport-expiry", "rooming"]));
  });
  it("tiền: quá hạn, hạn trả NCC, sau tour còn nợ + guide giữ tiền", () => {
    const due = { id: "d", bookingId: "b", label: "Cọc", dueDate: "2026-11-20", amount: 5, covered: 0, remaining: 5, state: "OVERDUE" } as DueStatus;
    expect(keys({ ...base, dues: [due] })).toContain("due-overdue");
    expect(keys({ ...base, paidBySvc: new Map(), services: [svc({ depositDue: "2026-12-03" })] })).toContain("supplier-pay");
    const after = keys({ ...base, today: "2026-12-30", receivable: 10, guideHeld: 100, services: [svc({ status: "REQUESTED" })] });
    expect(after).toEqual(["receivable", "guide"]);
  });
  it("booking huỷ: không có gì", () => {
    expect(bookingAttention({ ...base, booking: { ...base.booking, status: "CANCELLED" }, receivable: 10 })).toEqual([]);
  });
});

describe("itineraryDays", () => {
  it("ghép tiêu đề chương trình + khách sạn nghỉ đêm", () => {
    const days = itineraryDays({
      startDate: "2026-12-20", endDate: "2026-12-22",
      days: [{ dayNo: 1, title: "Arrive Hanoi" }],
      services: [svc({ date: "2026-12-20", checkOut: "2026-12-22", supplierName: "H1" }), svc({ id: "x", status: "CANCELLED", date: "2026-12-21" })],
    });
    expect(days.map((x) => [x.date, x.title, x.hotels.map((h) => h.supplierName)])).toEqual([
      ["2026-12-20", "Arrive Hanoi", ["H1"]],
      ["2026-12-21", undefined, ["H1"]],
      ["2026-12-22", undefined, []],
    ]);
  });
});
