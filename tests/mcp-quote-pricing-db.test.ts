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
import { planServices, priceSheet, refOf, type SetServicesArgs } from "@/lib/mcp/quote-pricing";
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
    const all = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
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
    const guide = await find((p) => p.category === "GUIDE" && p.quoteSort !== undefined && !/đón|tiễn|phụ/i.test(p.name));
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
    expect(asks).toHaveLength(2);
    const ref = /ref: "([0-9a-f]{8})", days: \[2\]/.exec(asks.find((x) => x.includes("Cát Cát"))!)![1];
    const next = await set({ quoteId: id, add: [{ ref, days: [2] }], skipCars: ["SAPA:fansipan"] });
    expect(next.notes.some((x) => x.startsWith("Cần xe trong"))).toBe(false);
    // Lưu lại, lần sau không hỏi nữa
    const q = (await dbWithCatalog()).quotes.find((x) => x.id === id)!;
    expect(q.coverageSkips).toMatchObject([{ s: "SAPA:fansipan", d: 3 }]);
    expect((await planServices(await ctx(), await citiesData(), { quoteId: id })).summary.notes.some((x) => x.startsWith("Cần xe trong"))).toBe(false);
    const sheet = await priceSheet(await ctx(), await citiesData(), { quoteId: id });
    expect(sheet.rules!.some((x) => x.includes("không vào thị trấn"))).toBe(true);
    await expect(planServices(await ctx(), await citiesData(), { quoteId: id, skipCars: ["SAPA:abc"] })).rejects.toThrow(/SAPA:abc/);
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

it("search_catalog: đủ từ là ra, không cần đúng thứ tự / dấu", async () => {
  expect(matchesAll("pho co don", "Đón sân bay → KS phố cổ")).toBe(true);
  expect(matchesAll("—", "abc")).toBe(false);
  const p = await find((x) => x.category === "TICKET" && x.name.split(" ").length > 1);
  expect(searchCatalog(await ctx(), await citiesData(), { query: p.name.split(" ").reverse().join(" ") }).results.map((r) => r.productId)).toContain(p.id);
});
