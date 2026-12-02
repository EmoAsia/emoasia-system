import { describe, expect, it } from "vitest";
import { defaultInvoiceLines, fmtUsd, invoiceNumber, invoiceTotals, receivedUsd } from "@/lib/domain/invoice";

describe("invoice khách", () => {
  it("khớp mẫu: package + other, cọc 15% land + 100% vé, tổng cọc, còn lại", () => {
    const t = invoiceTotals({
      depositLandPct: 15, depositOtherPct: 100,
      lines: [
        { group: "PACKAGE", description: "6-day tour Vietnam", pax: 7, unitPrice: 299 },
        { group: "OTHER", description: "International flight: Manila - Hanoi round-trip", pax: 7, unitPrice: 605 },
        { group: "OTHER", description: "20kg Check-in Baggage", pax: 3, unitPrice: 50 },
      ],
    });
    expect(t).toMatchObject({ package: 2093, other: 4385, total: 6478, depositLand: 314, depositOther: 4385, totalDeposit: 4699, remaining: 1779 });
    expect(fmtUsd(t.total)).toBe("$6,478");
  });
  it("đã nhận / còn phải trả: khoản USD lấy số USD, khoản VND chia tỉ giá, trừ hoàn tiền", () => {
    const r = receivedUsd([
      { kind: "DEPOSIT", amount: 119_824_500, currency: "USD", originalAmount: 4699 },
      { kind: "BALANCE", amount: 2_550_000, currency: "VND" },
      { kind: "REFUND", amount: 1_275_000, currency: "VND" },
    ], 25_500);
    expect(r).toBe(4699 + 100 - 50);
    expect(invoiceTotals({ depositLandPct: 20, depositOtherPct: 100, lines: [{ group: "PACKAGE", description: "x", pax: 2, unitPrice: 1000 }] }, 500).balanceDue).toBe(1500);
  });
  it("dòng mặc định từ booking (VND → USD)", () => {
    const lines = defaultInvoiceLines({ adults: 6, children: 1, startDate: "2026-12-22", endDate: "2026-12-26", landTourVN: 53_371_500, landTourIntl: 0, airfare: 107_992_500 }, 25_500);
    expect(lines).toEqual([
      { group: "PACKAGE", description: "5-day tour Vietnam", pax: 7, unitPrice: 299 },
      { group: "OTHER", description: "International flight", pax: 7, unitPrice: 605 },
    ]);
    expect(invoiceNumber("221226-S7-DENA-5D-7P", 1)).toBe("221226-S7-DENA-5D-7P-INV1");
  });
});
