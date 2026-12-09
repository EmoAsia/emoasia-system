import { describe, expect, it } from "vitest";
import { agingBySupplier, bankUnverified, groupAlerts, supplierAlerts, type AlertInput } from "@/lib/domain/supplier-alerts";

const today = "2026-12-09";
const base = (over: Partial<AlertInput> = {}): AlertInput => ({
  today,
  suppliers: [
    { id: "s1", name: "KS A", status: "ACTIVE", active: true, types: ["HOTEL"], paymentMethod: "AFTER_SERVICE" },
    { id: "s2", name: "Xe B", status: "INACTIVE", active: false, types: ["TRANSPORT"] },
  ],
  products: [
    { id: "p1", name: "KS A Deluxe", supplierId: "s1", active: true },
    { id: "p2", name: "KS A Suite", supplierId: "s1", active: true },
    { id: "p3", name: "Xe 16 chỗ", active: true, needsReview: true },
  ],
  prices: [],
  contractsOf: new Map(),
  contactsOf: new Map([["s1", [{}]]]),
  banksOf: new Map([["s1", [{ isDefault: true, verifiedAt: "2026-01-01T00:00:00Z" }]]]),
  owed: new Map(),
  inUse: new Set(["s1"]),
  ...over,
});
const kinds = (x: AlertInput) => supplierAlerts(x).map((a) => `${a.kind}:${a.supplierId ?? ""}:${a.productId ?? ""}`);

describe("supplierAlerts", () => {
  it("hợp đồng sắp hết hạn, trừ khi đã có hợp đồng gia hạn", () => {
    const c1 = { id: "c1", code: "HD1", validFrom: "2026-01-01", validTo: "2027-01-15", active: true };
    expect(kinds(base({ contractsOf: new Map([["s1", [c1]]]) }))).toContain("contract_expiring:s1:");
    const c2 = { id: "c2", code: "HD2", validFrom: "2027-01-16", validTo: "2027-12-31", active: true };
    expect(kinds(base({ contractsOf: new Map([["s1", [c1, c2]]]) }))).not.toContain("contract_expiring:s1:");
  });

  it("hợp đồng đã hết hạn chỉ nhắc NCC đang dùng", () => {
    const c = { id: "c1", code: "HD1", validFrom: "2025-01-01", validTo: "2025-12-31", active: true };
    expect(kinds(base({ contractsOf: new Map([["s1", [c]]]) }))).toContain("contract_expired:s1:");
    expect(kinds(base({ contractsOf: new Map([["s1", [c]]]), inUse: new Set() }))).not.toContain("contract_expired:s1:");
  });

  it("giá hết trong 30 ngày, chưa có kỳ sau", () => {
    const prices = [
      { productId: "p1", validTo: "2026-12-31" },
      { productId: "p2", validTo: "2026-12-31" },
      { productId: "p2", validTo: "2027-06-30" },
      { productId: "p1", supplierId: "s2", validTo: "2026-12-20" }, // NCC ngưng → bỏ
    ];
    const k = kinds(base({ prices }));
    expect(k).toContain("price_expiring:s1:p1");
    expect(k).not.toContain("price_expiring:s1:p2");
    expect(k.some((x) => x.includes(":s2:"))).toBe(false);
  });

  it("giá vượt hạn hợp đồng", () => {
    const c = { id: "c1", code: "HD1", validFrom: "2026-01-01", validTo: "2026-12-31", active: true };
    const k = kinds(base({ contractsOf: new Map([["s1", [c]]]), prices: [{ productId: "p1", contractId: "c1", validTo: "2027-03-31" }] }));
    expect(k).toContain("price_after_contract:s1:p1");
  });

  it("thiếu thông tin + TK chưa xác minh khi còn nợ", () => {
    const k = kinds(base({ contactsOf: new Map(), banksOf: new Map([["s1", [{ isDefault: true }]]]), owed: new Map([["s1", 1000]]) }));
    expect(k).toContain("missing_info:s1:");
    expect(k).toContain("unverified_bank:s1:");
    const miss = supplierAlerts(base({ banksOf: new Map() })).find((a) => a.kind === "missing_info");
    expect(miss?.text).toContain("tài khoản ngân hàng");
  });

  it("lựa chọn cần rà (không NCC) và gom theo NCC", () => {
    const a = supplierAlerts(base({ prices: [{ productId: "p1", validTo: "2026-12-20" }] }));
    expect(a.map((x) => x.kind)).toContain("option_review");
    const g = groupAlerts(a);
    expect(g[0].supplierId).toBe("s1");
    expect(g.find((x) => !x.supplierId)?.alerts[0].kind).toBe("option_review");
  });
});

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
