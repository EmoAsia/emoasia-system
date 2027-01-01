import { beforeAll, expect, it, vi } from "vitest";

/** Tìm ngày trong tour mẫu và chép vào báo giá (MCP) */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => new Map() }));
import { todayISO } from "@/lib/domain/dates";
import { citiesData } from "@/lib/data/cities";
import { dbWithCatalog } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { runAction } from "@/lib/mcp/actions";
import { quoteForEdit } from "@/lib/mcp/edit-data";
import { planServices } from "@/lib/mcp/quote-pricing";
import { findTourDays, tourDayByRef, type TourDayData } from "@/lib/mcp/tour-days";
import type { ToolCtx } from "@/lib/mcp/tools";

vi.setConfig({ testTimeout: 60_000 });
let c: ToolCtx, data: TourDayData, quoteId: string;
const T3 = "dddddddd-0000-4000-8000-000000000003";
const T1 = "aaaaaaaa-0000-4000-8000-000000000001", T2 = "bbbbbbbb-0000-4000-8000-000000000002";

beforeAll(async () => {
  const d = await dbWithCatalog(), admin = d.users.find((u) => u.role === "ADMIN")!, cities = await citiesData();
  const hoiAn = cities.find((x) => x.code === "HOI_AN")!.id, product = d.products.find((p) => p.active)!;
  data = {
    tours: [{ id: T1, name: "Central 3D", durationDays: 3, active: true }, { id: T2, name: "Old tour", durationDays: 1, active: false }] as TourDayData["tours"],
    days: [
      { tourProductId: T1, dayNo: 1, title: "Arrival in Da Nang" },
      { tourProductId: T1, dayNo: 2, title: "Quokka Village – Hoi An", meals: "B/L", cityId: hoiAn, descriptionEn: "Morning at My Son Sanctuary, then a lantern boat." },
      { tourProductId: T1, dayNo: 3, title: "Fly to Saigon", descriptionEn: "Fly." },
      { tourProductId: T2, dayNo: 1, title: "My Son" },
    ] as TourDayData["days"],
    lines: [{ tourProductId: T1, dayNo: 2, productId: product.id, name: "Vé mẫu" }] as TourDayData["lines"],
  };
  const id = await insertRow((await sql()).query, "request", { customerName: "Ms. Days", receivedAt: "2026-12-01", status: "NEW", legacySource: "2026", pax: 2, days: 3, travelStart: todayISO() });
  quoteId = ((await runAction(admin.id, d, "https://x", { action: "create_quote", args: { requestId: id } })) as unknown as { quoteId: string }).quoteId;
  c = { user: admin, d: (await dbWithCatalog()) as never, today: todayISO(), baseUrl: "https://x" };
}, 120_000);

it("tìm theo điểm chỉ có trong nội dung, bỏ tour đã ngưng, kèm mã dịch vụ của ngày", async () => {
  const cities = await citiesData();
  const r = findTourDays(c, data, cities, { query: "my son" });
  expect(r.days).toHaveLength(1);
  expect(r.days[0]).toMatch(/^aaaaaaaa:2 \| Quokka Village – Hoi An \| Hoi An \| B\/L \| Central 3D \(ngày 2\/3\) \| My Son Sanctuary \| [0-9a-f]{8} Vé mẫu$/);
  expect(findTourDays(c, data, cities, { cityCode: "HOI_AN" }).total).toBe(1);
  expect(findTourDays(c, data, cities, { query: "ha giang loop" })).toMatchObject({ total: 0, note: expect.stringContaining("KHÔNG") });
  expect(findTourDays(c, data, cities, { query: "my son helicopter" }).note).toMatch(/Không ngày nào có đủ/);
  expect(() => findTourDays(c, data, cities, {})).toThrow(/query/);
  // Chép cùng ngày qua tour khác: chỉ trả một; trùng mỗi chữ ngắn thì không tính là khớp
  const twice = { ...data, tours: [...data.tours, { ...data.tours[0], id: T3, name: "Copy" }], days: [...data.days, { ...data.days[1], tourProductId: T3 }] };
  expect(findTourDays(c, twice, cities, { query: "my son" }).days).toHaveLength(1);
  expect(findTourDays(c, { ...data, days: [{ ...data.days[0], title: "Ha Long Bay" }] }, cities, { query: "ha giang" }).total).toBe(0);
  expect(findTourDays(c, data, cities, { read: ["aaaaaaaa:2"] }).days[0]).toMatchObject({ ref: "aaaaaaaa:2", content: expect.stringContaining("My Son") });
});

it("chép ngày vào báo giá, ô gửi kèm đè lên, ngày cuối không nghỉ đêm; nhắc chặng bay chưa có vé", async () => {
  const cities = await citiesData(), day = (ref: string) => tourDayByRef(c, data, ref);
  const { input, summary } = await planServices(c, cities, { quoteId, days: [{ dayNo: 1, fromTour: "aaaaaaaa:2", meals: "D" }, { dayNo: 2, fromTour: "aaaaaaaa:3" }, { dayNo: 3, fromTour: "aaaaaaaa:2" }] }, day);
  expect(input.days[0]).toMatchObject({ title: "Quokka Village – Hoi An", meals: "D", overnight: "Hoi An", descriptionEn: expect.stringContaining("My Son") });
  expect(input.days[2]).toMatchObject({ title: "Quokka Village – Hoi An", cityId: null, overnight: "" });
  expect(summary.notes.some((x) => /Ngày 2 có chặng bay/.test(x))).toBe(true);
  expect(input.lines.length).toBe((await quoteForEdit(c, quoteId)).input.lines.length);
  await expect(planServices(c, cities, { quoteId, days: [{ dayNo: 1, fromTour: "cccccccc:1" }] }, day)).rejects.toThrow(/find_tour_days/);
});

it("tên thành phố là một ý, nhận mã sân bay / cách viết khác; ngày chưa có nội dung không trả ra", async () => {
  const cities = await citiesData(), T4 = "eeeeeeee-0000-4000-8000-000000000004";
  const more: TourDayData = { ...data, tours: [...data.tours, { id: T4, name: "City names", durationDays: 3, active: true }] as TourDayData["tours"], days: [
    { tourProductId: T4, dayNo: 1, title: "Trang An boat and Nha Tho Da", descriptionEn: "Ninh Binh." },
    { tourProductId: T4, dayNo: 2, title: "Saigon Arrival", descriptionEn: "Welcome.", cityId: cities.find((x) => x.code === "SAIGON")!.id },
    { tourProductId: T4, dayNo: 3, title: "Saigon empty day", descriptionEn: "" },
  ] as TourDayData["days"] };
  expect(findTourDays(c, more, cities, { query: "nha trang" })).toMatchObject({ total: 0 });
  for (const a of [{ query: "arrival ho chi minh" }, { query: "hcmc arrival" }, { cityCode: "SGN" }, { cityCode: "HCM" }]) {
    const r = findTourDays(c, more, cities, a) as { days: string[] };
    expect(r.days.map((x) => x.split(" | ")[1]), JSON.stringify(a)).toContain("Saigon Arrival");
    expect(r.days.some((x) => x.includes("empty day"))).toBe(false);
  }
});
