import { describe, expect, it } from "vitest";
import { defaultInvoiceLines, type CustomerInvoice } from "@/lib/domain/invoice";
import { outOfTour, serviceHealth } from "@/lib/domain/ops";
import { impactText, paxQuantity, planTripChange, programMismatch, programStart, shiftDelta, tripDatesError, untold, type TripBasis, type TripRows } from "@/lib/domain/trip-change";
import { tripDays } from "@/lib/domain/trip-days";
import type { OpsService } from "@/lib/domain/types";

const T = { startDate: "2027-03-10", endDate: "2027-03-14" };
const B: TripBasis & { opsStatus: "IN_PROGRESS" | "NOT_SENT"; acceptedQuoteId?: string; cutOffDate?: string } = {
  ...T, adults: 2, children: 0, landTourVN: 1000, landTourIntl: 0, airfare: 0, currency: "USD", fxRate: 26_000, opsStatus: "IN_PROGRESS",
};
let n = 0;
const S = (o: Partial<OpsService>): OpsService => ({ id: `s${++n}`, bookingId: "b", category: "HOTEL", description: `DV ${n}`, status: "PENDING", unitPrice: 0, quantity: 1, ...o }) as OpsService;
const inv = (o: Partial<CustomerInvoice> = {}): CustomerInvoice => ({
  id: "i", bookingId: "b", invoiceNo: "EA27-0001-INV1", issuedDate: "2027-01-01", currency: "USD", fxRate: 26_000, lines: defaultInvoiceLines(B, 26_000, "USD"), depositLandPct: 30, depositOtherPct: 100,
  installments: [{ id: "dep1", part: "DEPOSIT", label: "Deposit", dueDate: "2027-01-04", amount: null }, { id: "bal", part: "BALANCE", label: "Balance", dueDate: "2027-03-10", amount: null }],
  adjustments: [], docMode: "INVOICE", status: "DRAFT", versions: [], viewCount: 0, ...o,
}) as CustomerInvoice;
const rows = (o: Partial<TripRows> = {}): TripRows => ({ services: [], items: [], assignments: [], busy: [], invoices: [], hasMoney: false, quotes: [], flights: [], paidServices: [], requestedServices: [], ...o });
const text = (p: ReturnType<typeof planTripChange>) => impactText(p.impact).map((x) => x.text).join(" | ");

describe("ngày tour hợp lệ", () => {
  it("gõ nhầm năm, tour quá dài bị chặn; ngày cũ không đổi thì không bắt lỗi", () => {
    const today = "2027-01-01";
    expect(tripDatesError({ startDate: "2062-03-10", endDate: "2062-03-14" }, today)).toHaveProperty("startDate");
    expect(tripDatesError({ startDate: "2027-03-10", endDate: "2027-08-14" }, today)).toHaveProperty("endDate");
    expect(tripDatesError({ startDate: "2027-03-10", endDate: "2027-03-09" }, today)).toHaveProperty("endDate");
    expect(tripDatesError(T, today)).toBeUndefined();
    const old = { startDate: "2023-03-10", endDate: "2023-03-14" };
    expect(tripDatesError(old, today)).toHaveProperty("startDate");
    expect(tripDatesError(old, today, old)).toBeUndefined();
  });
});

describe("dời hay giữ", () => {
  it("đổi cả hai ngày = dời tour; chỉ đổi ngày đến = khách đến sớm / muộn, giữ dịch vụ; người dùng chọn thì theo người dùng", () => {
    expect(shiftDelta(T, { startDate: "2027-03-17", endDate: "2027-03-21" })).toBe(7);
    expect(shiftDelta(T, { startDate: "2027-03-09", endDate: "2027-03-14" })).toBe(0);
    expect(shiftDelta(T, { startDate: "2027-03-09", endDate: "2027-03-14" }, true)).toBe(-1);
    expect(shiftDelta(T, { startDate: "2027-03-17", endDate: "2027-03-21" }, false)).toBe(0);
    expect(shiftDelta(T, { startDate: "2027-03-10", endDate: "2027-03-16" })).toBe(0);
  });

  it("đã gửi điều hành: dịch vụ đã đặt về Chưa đặt, khách tự đặt giữ tình trạng, hạn chốt + chuyến bay + trùng lịch được báo", () => {
    const first = S({ status: "BOOKED", bookingRef: "X1", date: "2027-03-10", checkOut: "2027-03-12" });
    const p = planTripChange({ ...B, cutOffDate: "2027-03-03" }, { ...B, startDate: "2027-03-17", endDate: "2027-03-21" }, rows({
      services: [first, S({ status: "BOOKED", selfBooked: true, date: "2027-03-11" }), S({ status: "CANCELLED", date: "2027-03-11" })],
      assignments: [{ id: "a", resourceId: "g", bookingId: "b", dateFrom: "2027-03-10", dateTo: "2027-03-14", name: "Guide A" }],
      busy: [{ id: "z", resourceId: "g", bookingId: "c", dateFrom: "2027-03-20", dateTo: "2027-03-25", booking: "EA27-0009" }],
      flights: [{ direction: "ARRIVAL", flightNo: "VN1", depDate: "2027-03-10", arrDate: "2027-03-10" }], paidServices: [first.id, "khác"], requestedServices: [],
    }));
    expect(text(p)).toContain("1 dịch vụ đã trả tiền, hỏi NCC chuyển sang ngày mới hay hoàn");
    expect(p.services[0].patch).toMatchObject({ date: "2027-03-17", checkOut: "2027-03-19", status: "PENDING", confirmedAt: null });
    expect(p.services[0].patch.supplierNote).toContain("X1");
    expect(p.services[1].patch).toEqual({ date: "2027-03-18" });
    expect(p.cutOffDate).toBe("2027-03-10");
    expect(p.impact).toMatchObject({ delta: 7, moved: 2, reconfirm: 1, outside: [], clashes: ["Guide A (EA27-0009)"], flights: ["VN1"] });
    expect(text(p)).toContain("Dời 2 dịch vụ +7 ngày");
  });

  it("dòng Cần huỷ với NCC giữ ngày cũ (chỗ đang giữ là của ngày cũ)", () => {
    const x = S({ status: "BOOKED", date: "2027-03-10", pendingAction: "CANCEL" });
    const p = planTripChange(B, { ...B, startDate: "2027-03-17", endDate: "2027-03-21" }, rows({ services: [x] }));
    expect(p.services).toEqual([]);
    expect(p.impact).toMatchObject({ moved: 0, reconfirm: 0, outside: [] });
  });

  it("rút ngắn tour: không dời gì, báo dịch vụ + phân công rơi ra ngoài", () => {
    const p = planTripChange(B, { ...B, endDate: "2027-03-12" }, rows({
      services: [S({ description: "Hotel cuối", date: "2027-03-11", checkOut: "2027-03-14" }), S({ date: "2027-03-10" })],
      assignments: [{ id: "a", resourceId: "g", bookingId: "b", dateFrom: "2027-03-10", dateTo: "2027-03-14", name: "Guide A" }],
    }));
    expect(p.services).toEqual([]);
    expect(p.assignments).toEqual([]);
    expect(p.impact.outside).toEqual(["Hotel cuối", "phân công Guide A"]);
  });
});

describe("ngoài ngày tour", () => {
  const out = (o: Partial<OpsService>) => outOfTour(S(o), T);
  it("đêm trước, đêm sau, visa, bay đêm không tính là lệch", () => {
    expect(out({ date: "2027-03-09", checkOut: "2027-03-10" })).toBe(false);
    expect(out({ date: "2027-03-14", checkOut: "2027-03-16" })).toBe(false);
    expect(out({ category: "VISA", date: "2027-02-20" })).toBe(false);
    expect(out({ category: "FLIGHT", date: "2027-03-09" })).toBe(false);
    expect(out({ status: "CANCELLED", date: "2027-01-01" })).toBe(false);
  });
  it("còn lại là lệch", () => {
    expect(out({ date: "2027-03-01", checkOut: "2027-03-03" })).toBe(true);
    expect(out({ date: "2027-03-12", checkOut: "2027-03-15" })).toBe(true);
    expect(out({ category: "TRANSPORT", date: "2027-03-15" })).toBe(true);
    expect(out({ category: "TICKET", date: "2027-03-09" })).toBe(true);
    expect(out({ category: "FLIGHT", date: "2027-03-17" })).toBe(true);
  });
  it("đầu trang không được xanh khi còn dịch vụ lệch ngày hoặc cần đổi với NCC", () => {
    const ok = S({ status: "BOOKED", date: "2027-03-10" });
    expect(serviceHealth([ok], T)).toMatchObject({ booked: 1, total: 1, ok: true });
    expect(serviceHealth([ok, S({ status: "BOOKED", date: "2027-03-20" })], T)).toMatchObject({ booked: 2, outside: 1, ok: false });
    expect(serviceHealth([{ ...ok, pendingAction: "CHANGE" }], T)).toMatchObject({ pending: 1, ok: false });
  });
});

describe("đổi số khách", () => {
  it("chỉ loại tính theo đầu khách đang đúng số khách cũ mới đổi; trẻ em miễn vé thì theo người lớn", () => {
    const was = { adults: 2, children: 1 }, next = { adults: 4, children: 1 };
    expect(paxQuantity({ category: "TICKET", quantity: 3 }, was, next)).toBe(5);
    expect(paxQuantity({ category: "TICKET", quantity: 2 }, was, next)).toBe(4);
    expect(paxQuantity({ category: "MEAL", quantity: 6 }, was, next)).toBeUndefined();
    expect(paxQuantity({ category: "HOTEL", quantity: 3 }, was, next)).toBeUndefined();
  });
  it("đã gửi điều hành: chỉ đổi nháp Booking form (phiếu điều tour chờ Gửi cập nhật), nhắc phòng, xe, giá, RV chính", () => {
    const item = { id: "f", bookingId: "b", category: "TICKET", description: "Vé", quantity: 2, sort: 1, date: "2027-03-11" } as const;
    const o = rows({
      services: [S({ category: "TICKET", quantity: 2, formItemId: "f" }), S({ category: "HOTEL", quantity: 4 }), S({ category: "TRANSPORT" })], items: [item],
      quotes: [{ id: "q", revision: 2, status: "ACCEPTED", startDate: T.startDate, adults: 2, children: 0 }],
    });
    const p = planTripChange({ ...B, acceptedQuoteId: "q" }, { ...B, adults: 5 }, o);
    expect(p.items).toEqual([{ id: "f", patch: { quantity: 5 } }]);
    expect(p.services).toEqual([]);
    expect(p.impact).toMatchObject({ quantities: 1, quantitiesUnsent: true, hotels: 1, vehicles: 1, programPax: { revision: 2, pax: 2 }, samePrice: true });
    // Chưa gửi: phiếu còn ẩn đổi luôn
    const q = planTripChange({ ...B, opsStatus: "NOT_SENT" }, { ...B, adults: 5 }, o);
    expect(q.services.map((x) => x.patch)).toEqual([{ quantity: 5 }]);
    expect(q.impact.quantitiesUnsent).toBe(false);
  });
});

describe("invoice theo booking", () => {
  it("nháp app tự sinh: tính lại theo giá + số khách; đã sửa tay, đã gửi, đã có tiền thì giữ và báo", () => {
    const next = { ...B, adults: 4, landTourVN: 2000 };
    const p = planTripChange(B, next, rows({ invoices: [inv()] }));
    expect(p.invoices[0].patch.lines).toEqual([{ group: "PACKAGE", description: "5-day tour Vietnam", pax: 4, unitPrice: 500 }]);
    expect(p.impact.invoicesSynced).toEqual(["EA27-0001-INV1"]);
    for (const o of [{ invoices: [inv({ status: "SENT" })] }, { invoices: [inv()], hasMoney: true }, { invoices: [inv({ lines: [{ group: "PACKAGE", description: "Tour", pax: 2, unitPrice: 500 }] })] }, { invoices: [inv(), inv({ id: "j", invoiceNo: "INV2" })] }]) {
      const x = planTripChange(B, next, rows(o));
      expect(x.invoices).toEqual([]);
      expect(x.impact.invoicesOff.length).toBeGreaterThan(0);
    }
  });
  it("hạn đúng ngày đến cũ theo ngày đến mới; hạn rơi sau ngày đến mới kéo về ngày đến; hạn sớm hơn giữ nguyên", () => {
    const one = inv({ status: "SENT", installments: [{ id: "a", part: "DEPOSIT", label: "D", dueDate: "2027-01-04", amount: null }, { id: "b", part: "BALANCE", label: "1", dueDate: "2027-03-01", amount: 100 }, { id: "c", part: "BALANCE", label: "2", dueDate: "2027-03-10", amount: null }] });
    const p = planTripChange(B, { ...B, startDate: "2027-02-20", endDate: "2027-02-24" }, rows({ invoices: [one] }));
    expect(p.invoices[0].patch.installments!.map((x) => x.dueDate)).toEqual(["2027-01-04", "2027-02-20", "2027-02-20"]);
    expect(p.invoices[0].patch.lines).toBeUndefined();
  });
});

describe("chương trình chính", () => {
  const Q = (o = {}) => ({ id: "q", revision: 2, status: "ACCEPTED" as const, startDate: "2027-03-10", adults: 2, children: 0, customerConfirmedAt: "2027-01-01T00:00:00Z", ...o });
  it("dời theo booking và hỏi khách xác nhận lại; nháp chỉ dời khi đang đúng ngày cũ; bản đã gửi khác giữ nguyên", () => {
    const next = { ...B, startDate: "2027-03-17", endDate: "2027-03-21" };
    const quotes = [Q(), Q({ id: "d1", revision: 3, status: "DRAFT", customerConfirmedAt: undefined }), Q({ id: "d2", revision: 4, status: "DRAFT", startDate: "2027-05-01" }), Q({ id: "s", revision: 5, status: "SENT" })];
    const p = planTripChange({ ...B, acceptedQuoteId: "q" }, next, rows({ quotes }));
    expect(p.quotes).toEqual([{ id: "q", patch: { startDate: "2027-03-17", reconfirm: true, draft: false } }, { id: "d1", patch: { startDate: "2027-03-17", reconfirm: false, draft: true } }]);
    expect(p.impact).toMatchObject({ quotes: [2, 3], reconfirmProgram: 2 });
  });
  it("lệch ngày / số ngày / số khách với booking", () => {
    const q = Q();
    expect(programMismatch(q, 5, { ...T, adults: 2, children: 0 })).toBeUndefined();
    expect(programMismatch(q, 5, { startDate: "2027-03-20", endDate: "2027-03-24", adults: 5, children: 0 })).toEqual({ program: "từ 10/03/2027, 2 khách", booking: "từ 20/03/2027, 5 khách" });
    expect(programMismatch(q, 5, { ...T, endDate: "2027-03-15", adults: 2, children: 0 })).toEqual({ program: "5 ngày", booking: "6 ngày" });
    expect(programMismatch({ ...q, itinerarySource: "LINK" }, 1, { ...T, adults: 2, children: 0 })).toBeUndefined();
  });
  it("khách đến sớm 1 ngày, giữ dịch vụ: Lịch chuyến đi vẫn đặt chương trình đúng ngày", () => {
    const b = { startDate: "2027-03-09", endDate: "2027-03-14" };
    const from = programStart(Q(), b);
    const { days } = tripDays(b, [{ dayNo: 1, title: "Arrival" }, { dayNo: 2, title: "Halong" }], [], from);
    expect(days.slice(0, 3).map((x) => x.title)).toEqual([undefined, "Arrival", "Halong"]);
    // Đặt nhầm bản của ngày khác hẳn → theo ngày đến
    expect(programStart(Q({ startDate: "2027-06-01" }), b)).toBe("2027-03-09");
  });
});

it("lưu xong chỉ nhắc điều hộp thoại chưa kịp báo", () => {
  const lines = [{ text: "Dời 8 dịch vụ +30 ngày" }, { text: "RV1 vẫn tính cho 3 khách", warn: true }];
  expect(untold(lines, "Dời 8 dịch vụ +30 ngày\r\nRV1 vẫn tính cho 3 khách")).toEqual([]);
  expect(untold(lines, "Dời 8 dịch vụ +30 ngày")).toEqual(["RV1 vẫn tính cho 3 khách"]);
  expect(untold(lines, null)).toHaveLength(2);
});
