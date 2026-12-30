import { beforeAll, describe, expect, it, vi } from "vitest";

/** Tính giá qua MCP: bảng tính giá gọn + chọn dịch vụ theo mã, lưu bằng save_quote thật trên PGlite */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
import { citiesData } from "@/lib/data/cities";
import { dbWithCatalog, quoteParts } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import type { User } from "@/lib/domain/types";
import { runAction } from "@/lib/mcp/actions";
import { matchesAll, searchCatalog } from "@/lib/mcp/edit-data";
import { contractTerms, findRooms, planServices, priceSheet, refOf, rideIncluded, type SetServicesArgs } from "@/lib/mcp/quote-pricing";
import { quoteForEdit } from "@/lib/mcp/edit-data";
import type { ToolCtx } from "@/lib/mcp/tools";

vi.setConfig({ testTimeout: 60_000 });
let admin: User;
const ctx = async (user = admin): Promise<ToolCtx> => ({ user, d: (await dbWithCatalog()) as never, today: todayISO(), baseUrl: "https://x" });
const set = async (a: SetServicesArgs) => {
  const c = await ctx();
  const { input, quoteId, summary } = await planServices(c, await citiesData(), a);
  await runAction(admin.id, c.d, "https://x", { action: "save_quote", args: { quoteId, input } });
  return summary;
};
const newQuote = async (pax: number, days = 4) => {
  const id = await insertRow((await sql()).query, "request", { customerName: "Ms. Sheet", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax, days, travelStart: todayISO() });
  await runAction(admin.id, (await ctx()).d, "https://x", { action: "create_quote", args: { requestId: id } });
  return (await dbWithCatalog()).quotes.find((q) => q.requestId === id)!.id;
};
const find = async (pred: (p: Awaited<ReturnType<typeof dbWithCatalog>>["products"][number]) => boolean) => (await dbWithCatalog()).products.find((p) => p.active && pred(p))!;
const HANOI = [1, 2, 3].map((dayNo) => ({ dayNo, cityCode: "HANOI" }));

beforeAll(async () => {
  admin = (await dbWithCatalog()).users.find((u) => u.role === "ADMIN")!;
}, 120_000);

describe("price_sheet", () => {
  it("chỉ dịch vụ ở nơi của chương trình, mỗi tuyến xe một dòng, không có khách sạn; tìm phòng theo tên", async () => {
    const id = await newQuote(2);
    const first = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
    expect(first.sheet).toBeUndefined();
    expect(first.cityCodes!.some((x) => x.startsWith("HANOI ("))).toBe(true);
    const all = await priceSheet(await ctx(), await citiesData(), { quoteId: id, cityCodes: (await citiesData()).map((x) => x.code) });
    await set({ quoteId: id, days: HANOI });
    const near = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
    expect(near.count!).toBeGreaterThan(0);
    expect(near.count!).toBeLessThan(all.count!);
    const rows = Object.values(near.sheet!).flat();
    expect(new Set(rows).size).toBe(near.count);
    expect(Object.keys(near.sheet!).some((k) => /khách sạn/i.test(k))).toBe(false);
    const hotel = await find((p) => p.category === "HOTEL" && !!p.cityIds?.length);
    const code = (await citiesData()).find((x) => x.id === hotel.cityIds![0])!.code;
    const r = await priceSheet(await ctx(), await citiesData(), { quoteId: id, cityCodes: [code], rooms: hotel.name.split(" ").reverse().join(" ") });
    expect(r.rooms!.some((x) => x.startsWith(refOf(hotel)))).toBe(true);
    expect(r.sheet).toBeUndefined();
    // Thừa chữ (hạng phòng không có) vẫn ra khách sạn đó
    const extra = await priceSheet(await ctx(), await citiesData(), { quoteId: id, cityCodes: [code], rooms: `${hotel.name.split(/ [—–] /)[0]} Superwindow` });
    expect(extra.rooms!.some((x) => x.startsWith(refOf(hotel)))).toBe(true);
  });
  it("tuyến / vé ít dùng nằm ở more, thêm được bằng mã; vé tự nhập theo số khách", async () => {
    const hn = (await citiesData()).find((x) => x.code === "HANOI")!, region = hn.region;
    const pid = await insertRow((await sql()).query, "product", { name: "Vé Quokka ít dùng", category: "TICKET", unit: "TICKET", region, active: true, cityIds: [hn.id] });
    await insertRow((await sql()).query, "product_price", { productId: pid, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost: 90000, currency: "VND" });
    const id = await newQuote(3);
    await set({ quoteId: id, days: HANOI });
    const r = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
    expect(Object.values(r.sheet!).flat().some((x) => x.includes("Quokka"))).toBe(false);
    expect(r.more!.find((x) => x.includes("Quokka"))).toContain("90000");
    const s = await set({ quoteId: id, add: [{ ref: r.more!.find((x) => x.includes("Quokka"))!.slice(0, 8), days: [2] }], custom: [{ name: "Vé tự nhập", category: "TICKET", days: [2] }, { name: "Xe tự nhập", category: "TRANSPORT", days: [2] }] });
    expect(s.lines.find((x) => x.includes("Quokka"))).toContain("3 × 1 × 90000");
    expect(s.lines.find((x) => x.includes("Vé tự nhập"))).toContain("| 3 × 1 × 0");
    expect(s.lines.find((x) => x.includes("Xe tự nhập"))).toContain("| 1 × 1 × 0");
  });
  it("Marketing không xem danh mục / báo giá → lỗi", async () => {
    const id = await newQuote(2);
    await expect(priceSheet(await ctx({ ...admin, role: "USER" }), await citiesData(), { quoteId: id })).rejects.toThrow(/quyền/);
  });
});

describe("set_quote_services", () => {
  it("tự tính số lượng, giá, số ngày nước theo guide; giữ điều khoản; gọi lại không thêm trùng; bỏ được", async () => {
    const id = await newQuote(3);
    const blocks = (await quoteParts([id])).quoteBlocks.length;
    expect(blocks).toBeGreaterThan(0);
    const guide = await find((p) => p.category === "GUIDE" && (!p.region || p.region === "NORTH") && p.quoteSort !== undefined && !/đón|tiễn|phụ/i.test(p.name));
    const ticket = await find((p) => p.category === "TICKET" && p.quoteSort !== undefined && !p.perPax);
    const hotel = await find((p) => p.category === "HOTEL" && p.unit === "ROOM_NIGHT");
    const add = [{ ref: refOf(guide), days: [2, 3] }, { ref: refOf(ticket), days: [2] }, { ref: refOf(hotel), days: [1, 2, 3, 4] }];
    const s = await set({ quoteId: id, days: HANOI, add });
    const { quoteLines, quoteBlocks, quoteDays } = await quoteParts([id]);
    const of = (pid: string) => quoteLines.filter((l) => l.productId === pid);
    expect(quoteBlocks).toHaveLength(blocks);
    expect(of(guide.id).map((l) => l.dayNo)).toEqual([2, 3]);
    expect(of(ticket.id)).toMatchObject([{ dayNo: 2, quantity: 3, times: 1 }]);
    // 3 khách = 1,5 phòng × 3 đêm; ngày cuối không có đêm
    expect(of(hotel.id)).toMatchObject([{ dayNo: 1, quantity: 1.5, times: 3 }]);
    expect(s.notes.some((x) => x.includes("ngày cuối"))).toBe(true);
    const water = quoteLines.find((l) => l.category === "WATER");
    if (water) expect(water.times).toBe(2);
    expect(quoteDays.find((d) => d.dayNo === 2)?.meals).toBe("B");
    const q = (await dbWithCatalog()).quotes.find((x) => x.id === id)!;
    expect(q.pricePerPaxUsd).toBeCloseTo(s.pricePerPaxUsd, 2);
    expect(q.totalCost).toBeCloseTo(s.totalCostVnd, 0);

    // Bảng đánh dấu dịch vụ đã có, giá phòng tra = giá đã lưu (đúng các đêm ở)
    const sheet = Object.values((await priceSheet(await ctx(), await citiesData(), { quoteId: id })).sheet!).flat();
    expect(sheet.find((x) => x.startsWith(refOf(guide)))).toContain("ĐÃ CÓ (ngày 2, 3)");
    expect(sheet.filter((x) => x.includes("ĐÃ CÓ (cả tour)")).length).toBe(quoteLines.filter((l) => !l.dayNo).length);
    if (hotel.cityIds?.includes((await citiesData()).find((x) => x.code === "HANOI")!.id)) {
      const room = (await priceSheet(await ctx(), await citiesData(), { quoteId: id, rooms: hotel.name })).rooms!.find((x) => x.startsWith(refOf(hotel)))!;
      expect(room).toContain(`${of(hotel.id)[0].unitCost} (đêm 1–3)`);
    }
    const again = await set({ quoteId: id, add });
    expect(again.lines).toEqual(s.lines);
    expect(again.notes.filter((x) => x.startsWith("Đã có sẵn"))).toHaveLength(3);
    const less = await set({ quoteId: id, remove: [{ ref: refOf(guide), days: [3] }] });
    expect(less.lines).toHaveLength(s.lines.length - 1);
  });
  it("xe: chọn mã loại nào cũng ra xe đúng số khách; seats = loại yêu cầu", async () => {
    const d = await dbWithCatalog();
    const car = await find((p) => p.category === "TRANSPORT" && p.unit === "VEHICLE_TRIP" && p.quoteSort !== undefined && p.vehicleSeats === 7 && d.products.some((x) => x.active && x.vehicleSeats === 29 && x.transportRouteId === p.transportRouteId && !!p.transportRouteId));
    const id = await newQuote(20);
    await set({ quoteId: id, add: [{ ref: refOf(car), days: [1] }, { ref: refOf(car), days: [2], seats: 7 }] });
    const ls = (await quoteParts([id])).quoteLines.filter((l) => l.category === "TRANSPORT").sort((a, b) => a.dayNo! - b.dayNo!);
    expect(ls[0].productId).not.toBe(car.id);
    expect(ls[1].productId).toBe(car.id);
    expect(ls[1].quantity).toBeGreaterThan(1);
  });
  it("xe Sapa: đoàn 14 khách đi xe lớn → nhắc xe từng điểm kèm mã; thêm hoặc bỏ qua thì hết nhắc", async () => {
    const id = await newQuote(14, 4);
    const car = await find((p) => p.name === "Hà Nội - Sapa - Hà Nội (2 ngày)" && p.vehicle === "16 chỗ");
    const s = await set({
      quoteId: id, add: [{ ref: refOf(car), days: [2] }],
      days: [{ dayNo: 1, cityCode: "HANOI" }, { dayNo: 2, cityCode: "SAPA", title: "Hanoi - Sapa - Cat Cat Village" }, { dayNo: 3, cityCode: "HANOI", title: "Fansipan - Hanoi" }],
    });
    const asks = s.notes.filter((x) => x.startsWith("Cần xe trong thị trấn Sapa"));
    expect(asks).toHaveLength(3); // Cát Cát, Fansipan, đưa về khách sạn
    const ref = /ref: "([0-9a-f]{8})", days: \[2\]/.exec(asks.find((x) => x.includes("Cát Cát"))!)![1];
    const next = await set({ quoteId: id, add: [{ ref, days: [2] }], skipCars: ["SAPA:fansipan", "SAPA:town"] });
    expect(next.notes.some((x) => x.startsWith("Cần xe trong"))).toBe(false);
    // Lưu lại, lần sau không hỏi nữa
    const q = (await dbWithCatalog()).quotes.find((x) => x.id === id)!;
    expect(q.coverageSkips).toMatchObject([{ s: "SAPA:fansipan", d: 3 }, { s: "SAPA:town", d: 2 }]);
    expect((await planServices(await ctx(), await citiesData(), { quoteId: id })).summary.notes.some((x) => x.startsWith("Cần xe trong"))).toBe(false);
    const sheet = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
    expect(sheet.rules!.some((x) => x.includes("không vào thị trấn"))).toBe(true);
    await expect(planServices(await ctx(), await citiesData(), { quoteId: id, skipCars: ["SAPA:abc"] })).rejects.toThrow(/SAPA:abc/);
  });
  it("cảnh báo giá như màn soạn: phụ thu cuối tuần chỉ ghi ở hợp đồng, chưa VAT, giá năm cũ", async () => {
    const q = (await sql()).query, start = "2028-05-11"; // thứ 5: đêm 2 là thứ 6
    const base = await find((p) => p.category === "HOTEL" && !!p.supplierId && !!p.cityIds?.length);
    const cityCode = (await citiesData()).find((x) => x.id === base.cityIds![0])!.code;
    const supplierId = await insertRow(q, "supplier", { name: "Zebra Hotel", category: "HOTEL", types: ["HOTEL"], active: true });
    const room = async (name: string, price: Record<string, unknown>) => {
      const pid = await insertRow(q, "product", { name, category: "HOTEL", unit: "ROOM_NIGHT", region: base.region, supplierId, active: true, cityIds: base.cityIds });
      await insertRow(q, "product_price", { productId: pid, season: "NORMAL", validFrom: "2028-01-01", validTo: "2028-12-31", dayType: "ALL", cost: 780000, currency: "VND", ...price });
      return pid;
    };
    const wk = await room("Zebra Hotel — Deluxe", { note: "CN–T5 giá gốc; T6–7 phụ thu (xem note)", vatIncluded: false });
    const old = await room("Okapi Hotel — Deluxe", { validFrom: "2027-01-01", validTo: "2027-12-31" });
    await insertRow(q, "supplier_contract", { code: "HD-THU-MCP", supplierId, validFrom: "2028-01-01", validTo: "2028-12-31", currency: "VND", active: true, note: "Phụ thu cuối tuần T6–T7: +100.000/phòng/đêm. Extra bed 300.000. File: https://x.test/abc" });
    const id = await newQuote(2);
    await q("UPDATE app.quote SET start_date = $1 WHERE id = $2", [start, id]);
    const days = [1, 2, 3].map((dayNo) => ({ dayNo, cityCode }));
    const s = await set({ quoteId: id, days, add: [{ ref: wk, days: [1, 2, 3] }] });
    const note = s.notes.find((x) => x.includes("phụ thu cuối tuần"))!;
    expect(note).toContain("đêm 2, 3");
    expect(note).toContain("+100.000/phòng/đêm");
    expect(note).not.toContain("Extra bed");
    expect(s.notes.some((x) => x.startsWith("Giá chưa gồm VAT"))).toBe(true);
    // Cộng rồi thì thôi nhắc; mới cộng 1 đêm thì còn nhắc đêm kia
    const fee = { name: "Phụ thu cuối tuần Zebra", category: "SURCHARGE" as const, quantity: 1, unitCost: 100_000 };
    expect((await set({ quoteId: id, custom: [{ ...fee, days: [2] }] })).notes.find((x) => x.includes("CHƯA cộng phụ thu cuối tuần"))).toContain("đêm 3:");
    expect((await set({ quoteId: id, custom: [{ ...fee, days: [2, 3] }] })).notes.some((x) => x.includes("CHƯA cộng phụ thu cuối tuần"))).toBe(false);
    const r = await priceSheet(await ctx(), await citiesData(), { quoteId: id, rooms: "Zebra Hotel" });
    expect(r.terms!.join()).toContain("Extra bed 300.000");
    expect(r.terms!.join()).not.toContain("https");
    // Đêm ngày thường: không nhắc cuối tuần; giá năm trước thì nói rõ năm
    const s2 = await set({ quoteId: id, remove: [{ ref: wk }], add: [{ ref: old, days: [1] }] });
    expect(s2.notes.some((x) => x.includes("cuối tuần"))).toBe(false);
    expect(s2.notes.some((x) => x.includes("tạm dùng giá cũ (2027)"))).toBe(true);
  });
  it("bữa ăn: ngày ghi trưa + tối tính 2 bữa, có tour ghép hoặc dòng bữa khác thì trừ; gửi lại kèm quantity = đổi số lượng", async () => {
    const id = await newQuote(2);
    const m1 = await find((p) => p.category === "MEAL" && !/sáng|breakfast/i.test(p.name));
    const m2 = { id: await insertRow((await sql()).query, "product", { name: "Bữa tối thử", category: "MEAL", unit: "MEAL", region: m1.region, active: true }) };
    const tour = await find((p) => p.category === "JOIN_TOUR" && !/[2-9] ?(days|ngày|N)/i.test(p.name));
    const meals = async () => (await quoteParts([id])).quoteLines.filter((l) => l.category === "MEAL").sort((a, b) => (a.dayNo ?? 0) - (b.dayNo ?? 0)).map((l) => [l.dayNo, l.quantity, l.times]);
    await set({ quoteId: id, days: [{ dayNo: 1, cityCode: "HANOI", meals: "L" }, { dayNo: 2, cityCode: "HANOI", meals: "B, L, D" }, { dayNo: 3, cityCode: "HANOI", meals: "B, L, D" }], add: [{ ref: tour.id, days: [3] }, { ref: m1.id, days: [1, 2, 3] }] });
    expect(await meals()).toEqual([[1, 2, 1], [2, 2, 2], [3, 2, 1]]);
    await set({ quoteId: id, add: [{ ref: m1.id, days: [2], quantity: 3 }] });
    expect(await meals()).toEqual([[1, 2, 1], [2, 3, 1], [3, 2, 1]]);
    await set({ quoteId: id, remove: [{ ref: m1.id }], add: [{ ref: m1.id, days: [2] }, { ref: m2.id, days: [2] }] });
    expect(await meals()).toEqual([[2, 2, 1], [2, 2, 1]]);
    // Vé dinner cruise đã gồm bữa tối; vé chỉ ngắm cảnh thì không
    const ticket = async (name: string) => insertRow((await sql()).query, "product", { name, category: "TICKET", unit: "TICKET", region: m1.region, active: true });
    const eat = await ticket("Dinner cruise thử"), see = await ticket("Thuyền thử (ăn tối là thuyền premium) · Chỉ ngắm cảnh");
    await set({ quoteId: id, remove: [{ ref: m1.id }, { ref: m2.id }], add: [{ ref: m1.id, days: [2] }, { ref: eat, days: [2] }] });
    expect(await meals()).toEqual([[2, 2, 1]]);
    await set({ quoteId: id, remove: [{ ref: m1.id }, { ref: eat }], add: [{ ref: m1.id, days: [2] }, { ref: see, days: [2] }] });
    expect(await meals()).toEqual([[2, 2, 2]]);
  });
  it("đặt số ngày + ngày đến ngay trong set_quote_services; giá theo ngày mới; bớt ngày thì bỏ dịch vụ ngày đó", async () => {
    const id = await insertRow((await sql()).query, "request", { customerName: "Ms. NoDate", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax: 2 });
    await runAction(admin.id, (await ctx()).d, "https://x", { action: "create_quote", args: { requestId: id } });
    const quoteId = (await dbWithCatalog()).quotes.find((q) => q.requestId === id)!.id;
    const guide = await find((p) => p.category === "GUIDE" && !!p.cityIds?.length === false);
    const s = await set({ quoteId, startDate: todayISO(), numDays: 4, days: HANOI, add: [{ ref: refOf(guide), days: [2, 4] }] });
    expect(s.notes.some((x) => /Chưa có ngày đến/.test(x))).toBe(false);
    expect((await quoteParts([quoteId])).quoteDays).toHaveLength(4);
    const cut = await set({ quoteId, numDays: 3 });
    expect((await quoteParts([quoteId])).quoteDays).toHaveLength(3);
    expect(cut.notes.find((x) => x.startsWith("Bớt còn 3 ngày"))).toContain(guide.name);
  });
  it("ngày cuối đi sớm: ghi meals rỗng thì không tự điền lại bữa sáng", async () => {
    const quoteId = await newQuote(2), hotel = await find((p) => p.category === "HOTEL" && p.unit === "ROOM_NIGHT");
    await set({ quoteId, days: [...HANOI, { dayNo: 4, title: "Departure", meals: "" }], add: [{ ref: refOf(hotel), days: [1, 2, 3] }] });
    const days = (await quoteParts([quoteId])).quoteDays;
    expect(days.find((x) => x.dayNo === 4)!.meals ?? "").toBe("");
    expect(days.find((x) => x.dayNo === 2)!.meals).toBe("B");
  });
  it("đổi số chỗ xe đang có: thay xe, đủ một chiếc; phụ thu, giường tập thể không nằm trong danh sách phòng; tìm theo loại phòng", async () => {
    const q = (await sql()).query, hn = (await citiesData()).find((x) => x.code === "HANOI")!;
    const price = (productId: string, cost: number) => insertRow(q, "product_price", { productId, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost, currency: "VND" });
    for (const [name, cost] of [["Quoll Inn — Dorm (1 giường)", 100000], ["Quoll Inn — Phụ thu phòng đơn", 150000], ["Quoll Inn — Family Room", 990000], ["Quoll Inn — Superior Double", 700000]] as const)
      await price(await insertRow(q, "product", { name, category: "HOTEL", unit: "ROOM_NIGHT", region: hn.region, active: true, cityIds: [hn.id] }), cost);
    const quoteId = await newQuote(4);
    await set({ quoteId, days: HANOI });
    const fam = await priceSheet(await ctx(), await citiesData(), { quoteId, rooms: "family hanoi" });
    expect(fam.rooms!.some((x) => x.includes("Quoll Inn · Family Room"))).toBe(true);
    expect(fam.rooms!.every((x) => /family/i.test(x))).toBe(true);
    const all = await priceSheet(await ctx(), await citiesData(), { quoteId, rooms: "quoll inn" });
    expect(all.rooms!.some((x) => /Dorm|Phụ thu/.test(x))).toBe(false);
    const d = await dbWithCatalog(), small = d.products.find((p) => p.active && p.unit === "VEHICLE_TRIP" && p.vehicleSeats === 7 && d.products.some((x) => x.active && x.name === p.name && x.vehicleSeats === 16))!;
    await set({ quoteId, add: [{ ref: refOf(small), days: [2] }] });
    const s = await set({ quoteId, add: [{ ref: refOf(small), days: [2], seats: 7 }] });
    expect(s.lines.filter((x) => x.includes(small.name))).toEqual([expect.stringMatching(/7 chỗ \| 1 × 1 ×/)]);
  });
  it("hai hạng phòng cùng đêm: báo thừa phòng; ngày về sớm không tự điền ăn sáng; trả mục Bao gồm, vé bay 0đ không tính là đã gồm; Lăng Bác thứ Hai", async () => {
    const quoteId = await newQuote(5), rooms = (await dbWithCatalog()).products.filter((p) => p.active && p.category === "HOTEL" && p.unit === "ROOM_NIGHT").slice(0, 2);
    const monday = "2027-05-24";
    const s = await set({ quoteId, startDate: monday, days: [{ ...HANOI[0], title: "Hanoi", content: "Visit Ho Chi Minh Mausoleum." }, HANOI[1], HANOI[2], { dayNo: 4, title: "Departure", content: "Pick-up at 04:30 for your flight." }],
      add: rooms.map((p) => ({ ref: refOf(p), days: [1, 2, 3] })), custom: [{ name: "Vé bay thử", category: "FLIGHT", days: [2] }] });
    expect(s.notes.some((x) => x.startsWith("THỪA PHÒNG đêm 1, 2, 3"))).toBe(true);
    expect(s.notes.some((x) => /Ngày 1 là thứ Hai/.test(x))).toBe(true);
    expect(s.included.some((x) => x.startsWith("Accommodation: 3 nights"))).toBe(true);
    expect(s.included.some((x) => x.startsWith("Flights"))).toBe(false);
    expect((await quoteParts([quoteId])).quoteDays.find((x) => x.dayNo === 4)!.meals ?? "").toBe("");
    const ok = await set({ quoteId, add: [{ ref: refOf(rooms[0]), days: [1, 2, 3], quantity: 1 }, { ref: refOf(rooms[1]), days: [1, 2, 3], quantity: 2 }] });
    expect(ok.notes.some((x) => x.startsWith("THỪA PHÒNG"))).toBe(false);
  });
  it("ghi chú hợp đồng: đã gồm ăn sáng thì không nhắc; T7 +100.000 là phụ thu cuối tuần; tàu ngủ đêm thiếu xe thì nhắc", async () => {
    const q = (await sql()).query, city = (code: string) => citiesData().then((x) => x.find((y) => y.code === code)!);
    const hn = await city("HANOI"), hl = await city("HA_LONG");
    const make = async (name: string, note: string, category = "HOTEL", at = hn) => {
      const supplierId = await insertRow(q, "supplier", { name, types: ["HOTEL"], status: "ACTIVE" });
      await insertRow(q, "supplier_contract", { code: name, supplierId, validFrom: "2020-01-01", validTo: "2099-12-31", note });
      const id = await insertRow(q, "product", { name: `${name} — Superior${category === "CRUISE" ? " – 2N1Đ" : ""}`, category, unit: category === "CRUISE" ? "PAX" : "ROOM_NIGHT", region: at.region, active: true, cityIds: [at.id], supplierId, ...(category === "CRUISE" ? { perPax: 2 } : {}) });
      await insertRow(q, "product_price", { productId: id, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost: 800000, currency: "VND" });
      return id;
    };
    const ok = await make("Quenda Lodge", "T7: +100.000/phòng. Giá không ăn sáng thấp hơn 50k\nGồm ăn sáng"), dry = await make("Bilby Lodge", "Ăn sáng buffet thêm 120.000");
    const ship = await make("Numbat Cruise", "", "CRUISE", hl);
    const quoteId = await newQuote(2);
    // 2027-05-21 là thứ Sáu → đêm 2 là thứ Bảy
    const s = await set({ quoteId, startDate: "2027-05-21", days: [HANOI[0], HANOI[1], { dayNo: 3, cityCode: "HA_LONG" }], add: [{ ref: ok, days: [1, 2] }, { ref: ship, days: [3] }] });
    expect(s.notes.some((x) => /Quenda.*Bữa sáng chưa/.test(x))).toBe(false);
    expect(s.notes.some((x) => /CHƯA cộng phụ thu cuối tuần đêm .*2.*Quenda/.test(x))).toBe(true);
    expect(s.notes.some((x) => /Ngày 3 lên tàu ngủ đêm mà chưa có xe/.test(x))).toBe(true);
    const t = await set({ quoteId, remove: [{ ref: ok }], add: [{ ref: dry, days: [1, 2] }], custom: [{ name: "Shared limousine Hanoi - Ha Long", category: "TRANSPORT", days: [3], unitCost: 460000, quantity: 2 }] });
    expect(t.notes.some((x) => /Bilby.*Bữa sáng chưa/.test(x))).toBe(true);
    expect(t.notes.some((x) => /lên tàu ngủ đêm/.test(x))).toBe(false);
    const own = await make("Quokka Cruise", "Đã gồm xe đưa đón Hà Nội 2 chiều, ăn, vé", "CRUISE", hl), sea = await newQuote(2);
    const v = await set({ quoteId: sea, startDate: "2027-05-18", days: [HANOI[0], { dayNo: 2, cityCode: "HA_LONG" }], add: [{ ref: own, days: [2] }] });
    expect(v.notes.some((x) => /lên tàu ngủ đêm/.test(x))).toBe(false);
    expect(v.included.some((x) => /^Cruise: Quokka Cruise.*\(1 night\)/.test(x))).toBe(true);
    // Phụ thu Tết: thêm cho một khách sạn không tắt nhắc của khách sạn kia
    const h1 = await make("Potoroo Inn", "Holiday surcharge 200,000/room/night (Lunar NY)"), h2 = await make("Dibbler Inn", "Lễ Tết: bắt buộc 1 bữa 250.000/người");
    const tet = await newQuote(2), r1 = await set({ quoteId: tet, startDate: "2027-02-06", days: HANOI, add: [{ ref: h1, days: [1] }, { ref: h2, days: [2, 3] }] });
    expect(["Potoroo", "Dibbler"].map((h) => r1.notes.some((x) => x.startsWith(h) && /đêm lễ/.test(x)))).toEqual([true, true]);
    const r2 = await set({ quoteId: tet, custom: [{ name: "Tet surcharge Potoroo", category: "SURCHARGE", days: [1], unitCost: 200000 }] });
    expect(["Potoroo", "Dibbler"].map((h) => r2.notes.some((x) => x.startsWith(h) && /đêm lễ/.test(x)))).toEqual([false, true]);
    const u = await set({ quoteId, custom: [{ name: "Breakfast at Bilby", category: "MEAL", days: [2], unitCost: 120000 }] });
    expect(u.notes.some((x) => /Bữa sáng chưa/.test(x))).toBe(false);
  });
  it("hợp đồng tàu đã gồm xe hay chưa", () => {
    for (const t of ["Gồm xe bus Hà Nội 2 chiều (không dùng trừ 200.000/2 chiều); Limousine +200.000/khách", "Gồm xe limousine 2 chiều (không dùng không giảm)", "Giá/khách, chưa VAT; gồm xe Hà Nội–Tuần Châu 2 chiều (không dùng xe trừ 200.000/2 chiều), ăn", "Giá USD/khách, gồm xe limousine ghép khứ hồi từ phố cổ Hà Nội, chưa VAT", "Đã gồm xe đưa đón Hà Nội 2 chiều, ăn, vé"]) expect(rideIncluded(t), t).toBe(true);
    for (const t of ["Chưa VAT (có bảng giá gồm VAT riêng), chưa xe (Dcar limousine 700.000/khách khứ hồi)", "đã gồm vé tham quan, chưa VAT, chưa xe (shuttle 8 USD, limousine 12 USD /người/chiều)", "Xe limousine HN-HL 460.000/khách 2 chiều", "Chưa gồm VAT 10%, xe (Dcar khứ hồi 500.000/khách)", "gồm tàu riêng, vé tham quan; chưa gồm xe từ/đến SGN"]) expect(rideIncluded(t), t).toBe(false);
  });
  it("điều khoản hợp đồng: tách câu, bỏ link và ghi chú lúc nhập", () => {
    expect(contractTerms("Extra bed 300.000 (Lễ 500.000). Gồm ăn sáng\nGhi chú khi đọc file: abc\nxem https://a.b")).toEqual(["Extra bed 300.000 (Lễ 500.000)", "Gồm ăn sáng"]);
    expect(contractTerms(undefined)).toEqual([]);
  });
  it("mã sai, thiếu ngày, ngày ngoài tour, bản đã khoá → báo lỗi, không ghi", async () => {
    const id = await newQuote(2), ticket = await find((p) => p.category === "TICKET");
    const plan = async (a: Omit<SetServicesArgs, "quoteId">) => planServices(await ctx(), await citiesData(), { quoteId: id, ...a });
    await expect(plan({ add: [{ ref: "ffffffff", days: [1] }] })).rejects.toThrow(/Không có dịch vụ/);
    await expect(plan({ add: [{ ref: refOf(ticket) }] })).rejects.toThrow(/cần ghi days/);
    await expect(plan({ add: [{ ref: refOf(ticket), days: [9] }] })).rejects.toThrow(/không có ngày 9/);
    await expect(plan({ days: [{ dayNo: 1, cityCode: "XX" }] })).rejects.toThrow(/thành phố/);
    const sent = (await dbWithCatalog()).quotes.find((q) => q.status === "SENT" && q.pricingMode !== "MANUAL")!;
    await expect(planServices(await ctx(), await citiesData(), { quoteId: sent.id })).rejects.toThrow(/khoá/);
  });
});

it("tìm khách sạn: từ hiếm trong tên quyết định, trả đủ hạng phòng, hạng khớp xếp đầu", () => {
  const g = (name: string, ...rooms: string[]) => ({ key: name, category: "HOTEL" as const, name, options: rooms.map((r) => ({ label: r, product: { id: `${name}|${r}`, name: `${name} — ${r}`, category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, active: true } })) });
  const gs = [g("Babeeni", "Family", "Deluxe Double"), g("Sapa Family Hotel", "Deluxe"), g("Family House", "Deluxe"), g("Babylon Grand Hotel (3* +)", "Suite", "Deluxe Double"), g("Grand Sapa", "Deluxe"),
    g("The View Sapa", "Deluxe view núi"), g("Mountain Lodge View", "Deluxe"), g("The Sail - 3* +", "Deluxe"), g("Hanoi Sail Hotel", "Deluxe"), g("Amanda Cruise Halong", "Junior Suite"), g("Dragon's Pearl Cruise", "Deluxe")];
  const ids = (q: string, skip?: string[]) => findRooms(gs, q, skip).rooms.map((p) => p.id);
  expect(ids("Babeeni Family Deluxe").slice(0, 2).sort()).toEqual(["Babeeni|Deluxe Double", "Babeeni|Family"]);
  expect(ids("Babylon Grand Deluxe Window")[0]).toBe("Babylon Grand Hotel (3* +)|Deluxe Double");
  expect(ids("The View deluxe mountain view")[0]).toBe("The View Sapa|Deluxe view núi");
  expect(ids("The Sail Hotel")).toEqual(["The Sail - 3* +|Deluxe"]);
  expect(ids("Amanda Pearl")[0]).toBe("Amanda Cruise Halong|Junior Suite");
  expect(findRooms(gs, "Khách sạn Zzz")).toEqual({ rooms: [], near: false, noName: false, unmatched: [] });
  expect(findRooms(gs, "Amanda Pearl").unmatched).toEqual(["pearl"]);
  expect(findRooms(gs, "Babeeni Family Deluxe").unmatched).toEqual([]);
  // Chữ đầu của tên không khớp → chỉ là tên gần giống
  expect(findRooms(gs, "Cosmos Family")).toMatchObject({ near: true });
  expect(findRooms(gs, "Hue hotel 4 star", ["Hue"]).noName).toBe(true);
});

it("tìm khách sạn theo nơi + số sao: mỗi nơi 1 dòng, không lẫn thành phố khác", async () => {
  const id = await newQuote(2, 3), cities = await citiesData(), d = await dbWithCatalog();
  const hotel = await find((p) => p.category === "HOTEL" && !!p.cityIds?.length && !!p.supplierId && !!d.suppliers.find((x) => x.id === p.supplierId)?.star);
  const star = Math.floor(Number(d.suppliers.find((x) => x.id === hotel.supplierId)!.star)), city = cities.find((x) => x.id === hotel.cityIds![0])!;
  await set({ quoteId: id, days: [{ dayNo: 1, cityCode: city.code }, { dayNo: 2, cityCode: city.code }] });
  const r = await priceSheet(await ctx(), cities, { quoteId: id, rooms: `${star} sao ${city.nameEn}` });
  expect(r.rooms!.length).toBeGreaterThan(0);
  expect(r.rooms!.every((x) => x.includes(`${city.code} ${star}*`))).toBe(true);
  expect((await priceSheet(await ctx(), cities, { quoteId: id, rooms: "Zzzqq Hotel" })).note).toContain("KHÔNG có");
});

it("số khách, dịch vụ ngoài danh mục, ngày trống: ghi vào báo giá và nhắc", async () => {
  const id = await newQuote(3, 5);
  const ticket = await find((p) => p.category === "TICKET" && p.quoteSort !== undefined && !p.perPax);
  await set({ quoteId: id, add: [{ ref: refOf(ticket), days: [2] }] });
  const s = await set({
    quoteId: id, guests: { adults: 2, children: 1, infants: 1 }, days: [{ dayNo: 3, title: "Vung Tau by private car" }, { dayNo: 4, title: "Free day" }],
    custom: [{ name: "Vé máy bay Hà Nội – Đà Nẵng", category: "FLIGHT", days: [2] }],
  });
  const q = (await dbWithCatalog()).quotes.find((x) => x.id === id)!;
  expect(q).toMatchObject({ adults: 2, children: 1, infants: 1 });
  const ls = (await quoteParts([id])).quoteLines;
  expect(ls.find((l) => l.productId === ticket.id)?.quantity).toBe(3);
  expect(ls.find((l) => l.category === "FLIGHT")).toMatchObject({ name: "Vé máy bay Hà Nội – Đà Nẵng", dayNo: 2, quantity: 3, unitCost: 0 });
  expect(s.notes.find((x) => x.startsWith("CHƯA CÓ GIÁ"))).toContain("Vé máy bay");
  expect(s.notes.find((x) => x.includes("chưa có xe / tour / vé"))).toContain("Ngày 3 ");
  expect(s.guests).toMatchObject({ adults: 2, children: 1, infants: 1 });
  expect((s as { pricePerChildUsd?: number }).pricePerChildUsd).toBeLessThan(s.pricePerPaxUsd);
  // Gửi lại cùng tên = sửa dòng đó, không thêm trùng; remove = bỏ
  const F = { name: "Vé máy bay Hà Nội – Đà Nẵng", category: "FLIGHT" as const };
  const flights = async () => (await quoteParts([id])).quoteLines.filter((l) => l.category === "FLIGHT");
  await set({ quoteId: id, custom: [{ ...F, unitCost: 2_000_000 }] });
  expect(await flights()).toMatchObject([{ dayNo: 2, quantity: 3, unitCost: 2_000_000 }]);
  await set({ quoteId: id, custom: [{ ...F, quantity: 2 }] });
  expect(await flights()).toMatchObject([{ quantity: 2, unitCost: 2_000_000 }]);
  await set({ quoteId: id, custom: [{ ...F, remove: true }, { name: "Xe Vũng Tàu", category: "TRANSPORT", days: [3] }] });
  expect(await flights()).toEqual([]);
  // Vẫn nhắc ở lần gọi sau; đổi số khách thì vé theo số mới
  const more = await set({ quoteId: id, guests: { adults: 6 } });
  expect(more.notes.some((x) => x.startsWith("CHƯA CÓ GIÁ"))).toBe(true);
  expect((await quoteParts([id])).quoteLines.find((l) => l.productId === ticket.id)?.quantity).toBe(6);
});

it("search_catalog: đủ từ là ra, không cần đúng thứ tự / dấu", async () => {
  expect(matchesAll("pho co don", "Đón sân bay → KS phố cổ")).toBe(true);
  expect(matchesAll("—", "abc")).toBe(false);
  const p = await find((x) => x.category === "TICKET" && x.name.split(" ").length > 1);
  expect(searchCatalog(await ctx(), await citiesData(), { query: p.name.split(" ").reverse().join(" ") }).results.map((r) => r.productId)).toContain(p.id);
});

it("tên có chữ chung / thành phố ở đầu vẫn là đúng tên, không báo gần giống", () => {
  const g = (name: string) => ({ key: name, category: "HOTEL" as const, name, options: [{ label: "Deluxe", product: { id: name, name: `${name} — Deluxe`, category: "HOTEL" as const, unit: "ROOM_NIGHT" as const, active: true } }] });
  const gs = [g("Hotel Quokka Waters Classy"), g("Hanoi Wombat Hotel & Spa"), g("Hội An Historic Hotel")];
  expect(findRooms(gs, "Quokka Waters", [], ["Hanoi"]).near).toBe(false);
  expect(findRooms(gs, "Wombat", [], ["Hanoi"]).near).toBe(false);
  expect(findRooms(gs, "Hội An Historic", ["Hoi An"]).near).toBe(false);
  expect(findRooms(gs, "Cosmos Waters", [], ["Hanoi"]).near).toBe(true);
});

it("tìm tàu ngủ đêm theo nơi; câu tìm nói thành phố thì tìm được cả khi chưa điền nơi nghỉ", async () => {
  const id = await newQuote(2, 3), cities = await citiesData();
  const city = cities.find((x) => x.code === "HA_LONG")!;
  const pid = await insertRow((await sql()).query, "product", { name: "Quokka Cruise 2N1Đ — Cabin", category: "CRUISE", unit: "ROOM_NIGHT", region: city.region, active: true, cityIds: [city.id] });
  await insertRow((await sql()).query, "product_price", { productId: pid, season: "NORMAL", validFrom: "2020-01-01", validTo: "2099-12-31", dayType: "ALL", cost: 4000000, currency: "VND" });
  const boats = await priceSheet(await ctx(), cities, { quoteId: id, rooms: `tàu 2n1đ ${city.nameEn}` });
  expect(boats.rooms!.some((x) => x.includes("Quokka Cruise"))).toBe(true);
  const cruises = new Set((await dbWithCatalog()).products.filter((p) => p.category === "CRUISE").map((p) => refOf(p)));
  expect(boats.rooms!.every((x) => cruises.has(x.slice(0, 8)))).toBe(true);
  expect((await priceSheet(await ctx(), cities, { quoteId: id, rooms: `khách sạn ${city.nameEn}` })).cityCodes).toBeUndefined();
});

it("ghi nội dung ngày, tên, lời mở đầu mà không gửi lại cả báo giá; create_quote trả quoteId", async () => {
  const rid = await insertRow((await sql()).query, "request", { customerName: "Ms. Content", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax: 2, days: 3, travelStart: todayISO() });
  const made = (await runAction(admin.id, (await ctx()).d, "https://x", { action: "create_quote", args: { requestId: rid } })) as unknown as { quoteId: string };
  const s1 = await set({ quoteId: made.quoteId, days: [...HANOI.slice(0, 2), { dayNo: 3, content: "Free morning." }], title: "Hanoi Break", intro: "Dear Ms. Content", validUntil: "2099-01-31" });
  await set({ quoteId: made.quoteId, days: [{ dayNo: 2, content: "Old Quarter walk." }] });
  const { input } = await quoteForEdit(await ctx(), made.quoteId);
  expect(input.days.map((x) => x.descriptionEn)).toEqual([expect.any(String), "Old Quarter walk.", "Free morning."]);
  expect(input).toMatchObject({ title: "Hanoi Break", introEn: "Dear Ms. Content", validUntil: "2099-01-31" });
  expect(input.lines.length).toBe(s1.lines.length);
});
