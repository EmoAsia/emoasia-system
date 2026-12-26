import type { Flight } from "@/lib/domain/flights";
import { describe, expect, it } from "vitest";
import type { BookingFinance } from "@/lib/domain/finance";
import { findMentions, mentionQuery, mentionedIds } from "@/lib/domain/mention";
import type { Quote } from "@/lib/domain/quote";
import type { Booking, Lead, User } from "@/lib/domain/types";
import { dueLabel, todayTasks } from "@/lib/today";
import { followUpAfterQuote } from "@/lib/domain/dates";

const people = [
  { id: "1", name: "Phạm Thu Trang" },
  { id: "2", name: "Phạm Thu" },
  { id: "3", name: "Lê Minh" },
];

describe("@nhắc tên", () => {
  it("nhận tên dài nhất, không phân biệt hoa thường", () => {
    const s = findMentions("Chị @phạm thu trang xem giúp, cc @Lê Minh.", people);
    expect(s.map((x) => x.user.id)).toEqual(["1", "3"]);
  });
  it("không nhận email hoặc tên dính chữ", () => {
    expect(findMentions("mail a@Lê Minh.com", people)).toHaveLength(0);
    expect(findMentions("@Lê Minhh", people)).toHaveLength(0);
  });
  it("bỏ trùng và bỏ chính người viết", () => {
    expect(mentionedIds("@Lê Minh @Lê Minh @Phạm Thu", people, "2")).toEqual(["3"]);
  });
  it("từ khoá đang gõ sau @", () => {
    expect(mentionQuery("xin chào @Tra", 13)).toEqual({ start: 9, query: "Tra" });
    expect(mentionQuery("a@b", 3)).toBeNull();
    expect(mentionQuery("@a\nb", 4)).toBeNull();
  });
});

const user = (p: Partial<User>): User =>
  ({ id: "u", email: "u@x", name: "U", role: "SALES", active: true, loginMethods: [], ...p }) as User;
const lead = (p: Partial<Lead>): Lead => ({ id: "r", customerName: "A", receivedAt: "2026-11-01", status: "QUOTED", ...p });
const bk = (p: Partial<Booking>): Booking => ({
  id: "b", bookingNo: "EA26-0001", code: "X", requestId: "r", salesId: "u", customerName: "A", adults: 2, children: 0, closedAt: "2026-11-01",
  startDate: "2026-12-20", endDate: "2026-12-25", status: "ACTIVE", landTourVN: 0, landTourIntl: 0, airfare: 0, opsStatus: "NOT_SENT", ...p,
});
const fin = (p: Partial<BookingFinance>): BookingFinance => ({
  price: 100, sold: 100, fxProfit: 0, feeProfit: 0, feesIn: 0, unbooked: 0, drift: 0, inRate: 1, revenue: 100, awaiting: 0, refundDue: 0, cost: 0, profit: 100, marginPct: 100, minMargin: 17, marginFlag: null, paid: 0, receivable: 100, dues: [], overpaid: 0, overdue: 0, credited: 0, fxDiff: 0, holding: 0,
  supplierPaid: 0, supplierDue: 0, supplierOver: 0, ended: false, pendingServices: 0, ...p,
});

describe("việc hôm nay", () => {
  const today = "2026-11-30";
  it("khách đã xác nhận chương trình: nhắc 1 lần (không lặp ở follow-up); request đã Không chốt thì thôi", () => {
    const quote = (requestId: string) => ({ id: `q-${requestId}`, requestId, revision: 1, status: "ACCEPTED", customerConfirmedAt: "2026-11-30 09:00:00", customerConfirmName: "Vera" }) as Quote;
    const tasks = todayTasks({
      user: user({}), today, bookings: [], finance: new Map(),
      requests: [lead({ id: "r1", salesId: "u", nextFollowUpAt: today }), lead({ id: "r2", salesId: "u", status: "LOST" })],
      quotes: [quote("r1"), quote("r2")],
    });
    expect(tasks.map((t) => t.key)).toEqual(["conf-q-r1"]);
  });
  it("sales: follow-up đến hạn, request mới, cọc quá hạn, chưa gửi điều hành", () => {
    const me = user({});
    const tasks = todayTasks({
      user: me,
      today,
      requests: [
        lead({ id: "r1", nextFollowUpAt: "2026-11-28", salesId: "u" }),
        lead({ id: "r2", nextFollowUpAt: "2026-12-05", salesId: "u" }),
        lead({ id: "r3", status: "NEW", salesId: "u" }),
        lead({ id: "r4", nextFollowUpAt: "2026-11-28", salesId: "other" }),
      ],
      bookings: [bk({ id: "b1" })],
      finance: new Map([["b1", fin({ dues: [{ id: "d1", bookingId: "b1", label: "Cọc", part: "DEPOSIT", dueDate: "2026-11-25", amount: 30, covered: 0, remaining: 30, currency: "VND", owed: 30, state: "OVERDUE", waiting: false }] })]]),
    });
    const kinds = tasks.map((t) => `${t.kind}:${t.key}`);
    expect(kinds).toContain("follow_up:fu-r1");
    expect(kinds).not.toContain("follow_up:fu-r2");
    expect(kinds).not.toContain("follow_up:fu-r4");
    expect(kinds).toContain("new_lead:lead-r3");
    expect(kinds).toContain("payment:pay-b1");
    expect(kinds).toContain("send_to_ops:ops-b1");
    // việc gấp lên trước
    expect(tasks[0].urgency).toBe(0);
  });
  it("thu tiền: invoice USD nói số USD khách thấy, VND nói đồng", () => {
    const due = (p: object) => ({ id: "d", bookingId: "b1", label: "Deposit", part: "DEPOSIT" as const, dueDate: "2026-12-01", amount: 5_023_500, covered: 0, remaining: 5_023_500, currency: "USD" as const, owed: 197, state: "DUE_SOON" as const, waiting: false, ...p });
    const text = (dues: ReturnType<typeof due>[]) => todayTasks({ user: user({}), today, requests: [], bookings: [bk({ id: "b1" })], finance: new Map([["b1", fin({ dues })]]) }).find((t) => t.kind === "payment")!.detail;
    expect(text([due({})])).toBe("Deposit: còn $197");
    expect(text([due({ currency: "VND", owed: 5_023_500 })])).toBe("Deposit: còn 5.023.500đ");
  });
  it("sales: xin thông tin đoàn (≤ 30 ngày) và gửi xác nhận cuối (≤ 7 ngày, đã gửi điều hành)", () => {
    const me = user({});
    // Đủ chuyến đến + về cho mọi booking có "VN1" trong ghi chú (dựng chuyến bay có cấu trúc)
    const flightsOf = (b: Booking): Flight[] => (b.flightsInfo ? (["ARRIVAL", "DEPARTURE"] as const).map((direction, i) => ({
      id: `${b.id}-${i}`, bookingId: b.id, direction, flightNo: "VN1", depAirport: "SYD", arrAirport: "HAN", depDate: b.startDate, depTime: "10:00", arrDate: b.startDate, arrTime: "12:00", travellerIds: [], bookedBy: "CUSTOMER",
    })) : []);
    const run = (b: Booking, travellers: { bookingId: string; name: string; passportNo?: string; passportExpiry?: string; visaStatus?: "EXEMPT" }[] = []) =>
      todayTasks({ user: me, today, requests: [], bookings: [b], finance: new Map([[b.id, fin({ paid: 100, receivable: 0 })]]), travellers, flights: flightsOf(b) });
    // Còn 20 ngày, chưa có khách / chuyến bay → nhắc, link sang tab Danh sách khách
    const t1 = run(bk({ id: "g1" })).find((t) => t.kind === "guest_info")!;
    expect(t1).toMatchObject({ key: "gi-g1", urgency: 1, href: "/bookings/g1/travellers" });
    expect(t1.detail).toContain("danh sách khách 0/2");
    expect(t1.detail).toContain("chuyến bay");
    // Đủ khách + hộ chiếu + chuyến bay → không nhắc; hộ chiếu sắp hết hạn → nhắc
    const ok = [{ bookingId: "g2", name: "A", passportNo: "P1", passportExpiry: "2028-01-01", visaStatus: "EXEMPT" as const }, { bookingId: "g2", name: "B", passportNo: "P2", visaStatus: "EXEMPT" as const }];
    expect(run(bk({ id: "g2", flightsInfo: "VN1" }), ok.map((x) => ({ ...x, visaStatus: undefined }))).find((t) => t.kind === "guest_info")!.detail).toContain("visa");
    expect(run(bk({ id: "g2", flightsInfo: "VN1" }), ok).some((t) => t.kind === "guest_info")).toBe(false);
    const soon = [{ ...ok[0], passportExpiry: "2027-03-01" }, ok[1]];
    expect(run(bk({ id: "g2", flightsInfo: "VN1" }), soon).find((t) => t.kind === "guest_info")!.detail).toContain("hộ chiếu sắp hết hạn");
    // Còn xa (> 30 ngày) → chưa nhắc
    expect(run(bk({ id: "g3", startDate: "2027-02-10", endDate: "2027-02-15" })).some((t) => t.kind === "guest_info")).toBe(false);
    // Sắp đi, đã gửi điều hành, chưa gửi xác nhận cuối → việc của sales, mở Phiếu điều tour
    const dep = run(bk({ id: "g4", startDate: "2026-12-03", endDate: "2026-12-06", opsStatus: "IN_PROGRESS", flightsInfo: "VN1" }), ok.map((x) => ({ ...x, bookingId: "g4" }))).find((t) => t.kind === "departing")!;
    expect(dep).toMatchObject({ urgency: 1, href: "/bookings/g4/ops" });
    expect(dep.detail).toContain("xác nhận cuối");
    const done = run(bk({ id: "g5", startDate: "2026-12-03", endDate: "2026-12-06", opsStatus: "IN_PROGRESS", finalConfirmationAt: "2026-11-29T00:00:00Z" })).find((t) => t.kind === "departing")!;
    expect(done.urgency).toBe(2);
    expect(done.detail).not.toContain("xác nhận cuối");
    // Booking của sales khác → không nhắc
    expect(run(bk({ id: "g6", salesId: "other" })).some((t) => t.kind === "guest_info")).toBe(false);
  });
  it("điều hành: dịch vụ chờ xác nhận và tour xong chưa chốt phiếu", () => {
    const op = user({ id: "op", role: "OPERATOR" });
    const tasks = todayTasks({
      user: op,
      today,
      requests: [],
      bookings: [
        bk({ id: "b1", opsStatus: "IN_PROGRESS", startDate: "2026-12-03", endDate: "2026-12-08", opsOwnerId: "op" }),
        bk({ id: "b2", opsStatus: "IN_PROGRESS", startDate: "2026-11-20", endDate: "2026-11-25", opsOwnerId: "op" }),
        // của điều hành khác / chưa phân công → Ops không thấy booking (quản lý phân công)
        bk({ id: "b3", opsStatus: "IN_PROGRESS", startDate: "2026-12-04", endDate: "2026-12-06", opsOwnerId: "other" }),
        bk({ id: "b4", opsStatus: "IN_PROGRESS", startDate: "2027-02-01", endDate: "2027-02-06" }),
      ],
      finance: new Map([["b1", fin({ pendingServices: 2 })], ["b2", fin({})], ["b3", fin({ pendingServices: 1 })], ["b4", fin({})]]),
      services: [{ id: "h", bookingId: "b1", category: "HOTEL", description: "KS", supplierName: "KS A", status: "ON_HOLD", holdUntil: "2026-12-01", unitPrice: 0, quantity: 1 }],
    });
    // b1: còn 3 ngày → checklist thiếu; giữ chỗ hết hạn ngày mai
    expect(tasks.map((t) => t.key).sort()).toEqual(["chk-b1", "close-b2", "hold-h", "nocod-b1", "pend-b1"]);
  });
  it("điều hành: nhắc cut-off và tour sắp đi chỉ có chi phí import", () => {
    const op = user({ id: "op", role: "OPERATOR" });
    const imp = (bookingId: string) => ({ id: `i-${bookingId}`, bookingId, category: "OTHER" as const, description: "Chi phí chuẩn (import)", status: "BOOKED" as const, unitPrice: 10, quantity: 1 });
    const tasks = todayTasks({
      user: op,
      today,
      requests: [],
      bookings: [
        bk({ id: "c1", opsStatus: "IN_PROGRESS", opsOwnerId: "op", cutOffDate: "2026-12-02", startDate: "2026-12-20" }), // còn 2 ngày
        bk({ id: "c2", opsStatus: "IN_PROGRESS", opsOwnerId: "op", cutOffDate: "2026-11-28", startDate: "2026-12-20" }), // quá cut-off
        bk({ id: "c3", opsStatus: "IN_PROGRESS", opsOwnerId: "op", cutOffDate: "2026-12-10", startDate: "2026-12-20" }), // còn xa
        bk({ id: "c4", opsStatus: "COMPLETED", opsOwnerId: "op", cutOffDate: "2026-12-01", startDate: "2026-12-20" }), // điều xong
        bk({ id: "m1", opsStatus: "IN_PROGRESS", opsOwnerId: "op", startDate: "2026-12-05", endDate: "2026-12-08" }), // chỉ có dòng import
        bk({ id: "m2", opsStatus: "IN_PROGRESS", opsOwnerId: "op", startDate: "2027-01-20", endDate: "2027-01-25" }), // còn xa
      ],
      finance: new Map(["c1", "c2", "c3", "c4", "m1", "m2"].map((k) => [k, fin({})])),
      services: [imp("m1"), imp("m2")],
    });
    const keys = tasks.map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(["cod-c1", "cod-c2", "imp-m1"]));
    expect(keys).not.toContain("cod-c3");
    expect(keys).not.toContain("cod-c4");
    expect(keys).not.toContain("imp-m2");
    expect(tasks.find((t) => t.key === "cod-c2")?.detail).toMatch(/quá cut-off/);
    // m1 khởi hành trong 30 ngày, chưa có cut-off → nhắc nhập; m2 còn xa → không nhắc; c1 đã có cut-off
    expect(keys).toContain("nocod-m1");
    expect(keys).not.toContain("nocod-m2");
    expect(keys).not.toContain("nocod-c1");
  });

  it("điều hành: đón / tiễn bay hôm nay (gấp) và ngày mai", () => {
    const op = user({ id: "op", role: "OPERATOR" });
    const b = bk({ id: "fb", startDate: "2026-11-30", endDate: "2026-12-01", opsStatus: "IN_PROGRESS", opsOwnerId: "op" });
    const f = (p: Partial<Flight>): Flight => ({ id: "x", bookingId: "fb", direction: "ARRIVAL", flightNo: "VN782", depAirport: "SYD", arrAirport: "HAN", depDate: "2026-11-29", depTime: "23:55", arrDate: "2026-11-30", arrTime: "06:55", travellerIds: [], bookedBy: "CUSTOMER", ...p });
    const flights = [f({ id: "a" }), f({ id: "d", direction: "DEPARTURE", flightNo: "VN783", depAirport: "HAN", arrAirport: "SYD", depDate: "2026-12-01", depTime: "21:35", arrDate: "2026-12-02" })];
    const tasks = todayTasks({ user: op, today, requests: [], bookings: [b], finance: new Map([[b.id, fin({})]]), flights }).filter((t) => t.kind === "flight");
    expect(tasks.map((t) => [t.urgency, t.detail])).toEqual([
      [0, "Hôm nay đón bay VN782 · hạ cánh HAN 06:55"],
      [1, "Ngày mai tiễn bay VN783 · cất cánh HAN 21:35"],
    ]);
    // Chưa gửi điều hành → không nhắc điều hành
    expect(todayTasks({ user: op, today, requests: [], bookings: [{ ...b, opsStatus: "NOT_SENT" }], finance: new Map(), flights }).some((t) => t.kind === "flight")).toBe(false);
  });
  it("hẹn follow-up sau khi gửi báo giá", () => {
    expect(followUpAfterQuote(undefined, "2026-12-02")).toBe("2026-12-05");
    expect(followUpAfterQuote("2026-11-20", "2026-12-02")).toBe("2026-12-05");
    expect(followUpAfterQuote("2026-12-10", "2026-12-02")).toBe("2026-12-10");
  });
  it("quản lý: request chưa chia", () => {
    const m = user({ id: "m", role: "MANAGER" });
    const tasks = todayTasks({ user: m, today, requests: [lead({ id: "r9", status: "NEW" })], bookings: [], finance: new Map() });
    expect(tasks.map((t) => t.key)).toEqual(["lead-r9"]);
    expect(tasks[0].ownerId).toBeUndefined();
    expect(tasks[0].tripId).toBe("r9");
  });
  it("gắn người phụ trách: việc bán hàng → sales, việc điều hành → điều hành phụ trách", () => {
    const m = user({ id: "m", role: "MANAGER" });
    const tasks = todayTasks({
      user: m, today, requests: [lead({ id: "r1", nextFollowUpAt: "2026-11-28", salesId: "s1" })],
      bookings: [bk({ id: "b1", salesId: "s1", opsOwnerId: "o1", opsStatus: "IN_PROGRESS", startDate: "2026-12-02", endDate: "2026-12-05", cutOffDate: "2026-11-29" })],
      finance: new Map([["b1", fin({ receivable: 0 })]]),
    });
    expect(tasks.find((t) => t.kind === "follow_up")?.ownerId).toBe("s1");
    const cod = tasks.find((t) => t.kind === "cutoff");
    expect(cod?.ownerId).toBe("o1");
    expect(cod?.tripId).toBe("b1");
  });
  it("nhãn hạn", () => {
    expect(dueLabel("2026-11-27", today)?.text).toBe("Quá hạn 3 ngày");
    expect(dueLabel(today, today)?.text).toBe("Hôm nay");
    expect(dueLabel("2026-12-01", today)?.text).toBe("Ngày mai");
    expect(dueLabel("2026-12-03", today)?.text).toBe("Còn 3 ngày");
  });
});
