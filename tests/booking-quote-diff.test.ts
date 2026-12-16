import { describe, expect, it } from "vitest";
import { diffQuoteVsSent } from "@/lib/domain/booking-form";

const snap = (id: string, description: string, date: string, quantity = 1) => ({ id, category: "HOTEL" as const, description, date, quantity, sort: 0 });

describe("diffQuoteVsSent", () => {
  it("chưa gửi → null", () => expect(diffQuoteVsSent(undefined, [])).toBeNull());
  it("mới / đổi / giữ / cần huỷ", () => {
    const sent = [snap("a", "KS A", "2027-03-01"), snap("b", "KS B", "2027-03-02"), snap("c", "Xe", "2027-03-03")];
    const r = diffQuoteVsSent(sent, [
      { category: "HOTEL", description: "KS A", date: "2027-03-01", quantity: 1 },
      { category: "HOTEL", description: "KS B", date: "2027-03-02", quantity: 2 },
      { category: "HOTEL", description: "KS D", date: "2027-03-04", quantity: 1 },
    ])!;
    expect(r.kinds).toEqual(["SAME", "CHANGED", "NEW"]);
    expect(r.removed.map((x) => x.id)).toEqual(["c"]);
    expect(r.counts).toEqual({ added: 1, changed: 1, removed: 1 });
  });
});
