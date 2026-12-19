import { describe, expect, it } from "vitest";
import { agingBySupplier, bankUnverified } from "@/lib/domain/supplier-alerts";

const today = "2026-12-09";

describe("bankUnverified / agingBySupplier", () => {
  it("TK mặc định quyết định", () => {
    expect(bankUnverified([])).toBe(true);
    expect(bankUnverified([{ isDefault: false, verifiedAt: "x" }, { isDefault: true }])).toBe(true);
    expect(bankUnverified([{ isDefault: true, verifiedAt: "x" }])).toBe(false);
  });
  it("chia tuổi nợ, >60 ngày lên trước", () => {
    const r = agingBySupplier([
      { key: "a", name: "A", items: [{ due: 100, dueDate: "2026-12-20" }, { due: 50, dueDate: "2026-12-01" }] },
      { key: "b", name: "B", items: [{ due: 10, dueDate: "2026-09-01" }] },
    ], today);
    expect(r[0].key).toBe("b");
    expect(r[0].d60).toBe(10);
    expect(r[1]).toMatchObject({ notDue: 100, d1_30: 50, overdue: 50, total: 150 });
  });
});
