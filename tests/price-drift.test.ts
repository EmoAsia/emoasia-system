import { describe, expect, it } from "vitest";
import { priceDrift } from "@/lib/domain/price-drift";

const sold = { landTourVN: 20_000_000, landTourIntl: 0, airfare: 4_000_000 };
const main = { id: "q1", price: { landTourVN: 23_000_000, landTourIntl: 0, airfare: 4_000_000 } };

describe("priceDrift", () => {
  it("không có RV chính / giá khớp → không cảnh báo", () => {
    expect(priceDrift(sold, undefined, [])).toBeNull();
    expect(priceDrift(sold, { id: "q1", price: sold }, [])).toBeNull();
  });
  it("lệch → cảnh báo kèm chênh", () => {
    expect(priceDrift(sold, main, [])).toEqual({ quoteTotal: 27_000_000, soldTotal: 24_000_000, diff: 3_000_000 });
  });
  it("đã Giữ đúng số này → ẩn; RV hoặc giá đổi → hiện lại", () => {
    const keep = { action: "price.keep", detail: { quoteId: "q1", quoteTotal: 27_000_000, before: sold } };
    expect(priceDrift(sold, main, [keep])).toBeNull();
    expect(priceDrift(sold, { ...main, price: { ...main.price, landTourVN: 24_000_000 } }, [keep])).not.toBeNull();
    expect(priceDrift(sold, { ...main, id: "q2" }, [keep])).not.toBeNull();
    expect(priceDrift({ ...sold, landTourVN: 21_000_000 }, main, [keep])).not.toBeNull();
  });
  it("bản chính không có giá (0) → không cảnh báo", () => {
    expect(priceDrift(sold, { id: "q1", price: { landTourVN: 0, landTourIntl: 0, airfare: 0 } }, [])).toBeNull();
  });
});
