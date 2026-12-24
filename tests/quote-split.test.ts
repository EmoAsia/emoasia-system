import { describe, expect, it } from "vitest";
import { quoteTotals, type QuoteLine } from "@/lib/domain/quote";
import { autoQty, manualUnit } from "@/lib/domain/quote-auto";
import { catalogTier, mainSplit, programPriceTable, type PaxTier } from "@/lib/domain/quote-tiers";

const q = { adults: 4, children: 0, rooms: 2, marginLand: 20, marginFlight: 0, marginOverseas: 10, usdRate: 25_000 };
const L = (o: Partial<QuoteLine>): QuoteLine => ({ sort: 0, category: "TICKET", name: "x", unit: "PAX", unitCost: 0, quantity: 4, times: 1, ...o });
const land = L({ category: "TRANSPORT", unit: "VEHICLE_TRIP", unitCost: 16_000_000, quantity: 1 }); // bán 20tr = 200 USD / khách
const cam = L({ category: "OVERSEAS_TOUR", unitCost: 2_250_000 }); // bán 100 USD / khách
const air = L({ category: "FLIGHT", unitCost: 1_250_000 }); // 50 USD / khách
const lines = [land, cam, air];
const full = { ...q, pricePerPaxUsd: quoteTotals(q, lines).pricePerPaxUsd };
const auto = (n: number, ls = lines): PaxTier => { const r = catalogTier(q, ls, n); return { pax: n, price: r.landPerPaxUsd, auto: true, overseas: r.overseasPerPaxUsd }; };
const show = (x: Parameters<typeof programPriceTable>[0], ls = lines) => programPriceTable(x, ls).map((r) => `${r.label}: ${r.value}`);

describe("tách land VN / tour nước ngoài / vé máy bay", () => {
  it("nhóm đang báo", () => expect(mainSplit(full, lines)).toMatchObject({ landPerPax: 300, overseasPerPax: 100, flightPerPax: 50 }));
  it("cỡ nhóm tự tính: tour nước ngoài 1 dòng riêng, cộng lại đủ tổng", () => {
    expect(show({ ...full, paxTiers: [auto(8)] })).toEqual(["Land tour – group of 4: 200 USD / person", "Land tour – group of 8: 100 USD / person", "Overseas land tour: 100 USD / person", "Airfares: 50 USD / person", "Total package – group of 4: 350 USD / person"]);
    const noAir = [land, cam];
    expect(show({ ...q, pricePerPaxUsd: 300, paxTiers: [auto(8, noAir)] }, noAir).at(-1)).toBe("Total package – group of 4: 300 USD / person");
  });
  it("báo khách VND", () => expect(show({ ...full, currency: "VND", paxTiers: [auto(8)] }).slice(0, 3)).toEqual(["Land tour – group of 4: 5,000,000 VND / person", "Land tour – group of 8: 2,500,000 VND / person", "Overseas land tour: 2,500,000 VND / person"]));
  it("sửa tay, bản lưu trước đây, hoặc giá khác theo cỡ nhóm → giữ gộp, ghi rõ", () => {
    const merged = "Land tour incl. overseas – group of 4: 300 USD / person";
    expect(show({ ...full, paxTiers: [{ pax: 8, price: 190 }] })[0]).toBe(merged);
    expect(show({ ...full, paxTiers: [{ pax: 8, price: 190, auto: true }] })[0]).toBe(merged);
    expect(show({ ...full, paxTiers: [{ pax: 8, price: 190, auto: true, overseas: 70 }] })[0]).toBe(merged);
  });
  it("không có tour nước ngoài → như cũ", () => {
    const ls = [land, air];
    expect(show({ ...q, pricePerPaxUsd: 250, paxTiers: [auto(8, ls)] }, ls)).toEqual(["Land tour – group of 4: 200 USD / person", "Land tour – group of 8: 100 USD / person", "Airfares: 50 USD / person", "Total package – group of 4: 250 USD / person"]);
  });
  it("dòng tự nhập vé / tour nước ngoài tính theo khách → cỡ nhóm khác nhân đúng", () => {
    expect(manualUnit("OVERSEAS_TOUR")).toBe("PAX");
    expect(autoQty({ category: "FLIGHT", unit: manualUnit("FLIGHT") }, { pax: 4, rooms: 2, days: 4, guideDays: 0 }).quantity).toBe(4);
    expect(manualUnit("TICKET")).toBe("ITEM");
  });
});
