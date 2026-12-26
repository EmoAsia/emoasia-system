import { describe, expect, it } from "vitest";
import { cancelFeeOf, parsePolicy, policyLabel, policyPct, policyText, type CancelTier } from "@/lib/domain/cancel-policy";
import type { OpsService } from "@/lib/domain/types";

const P: CancelTier[] = [{ under: 7, pct: 100 }, { under: 30, pct: 30 }, { under: 14, pct: 50 }];
const sv = (o: Partial<OpsService> = {}) => ({ status: "BOOKED", date: "2027-01-31", unitPrice: 1_500_000, quantity: 4, ...o }) as OpsService;

describe("chính sách huỷ của NCC", () => {
  it("% theo số ngày còn lại, đúng ở mép mốc; đã qua ngày dùng = mốc gần nhất", () => {
    expect([45, 30, 29, 14, 13, 7, 6, 0, -2].map((d) => policyPct(P, d))).toEqual([0, 0, 30, 30, 50, 50, 100, 100, 100]);
  });

  it("đọc / ghi dạng chữ, câu tóm tắt; báo lỗi mốc sai", () => {
    expect(policyText(P)).toBe("30:30,14:50,7:100");
    expect(parsePolicy("7:100, 30:30,14:50")).toEqual({ tiers: [{ under: 30, pct: 30 }, { under: 14, pct: 50 }, { under: 7, pct: 100 }] });
    expect(parsePolicy("")).toEqual({ tiers: [] });
    expect(policyLabel(P)).toBe("Từ 30 ngày: miễn phí · 14–29 ngày: 30% · 7–13 ngày: 50% · dưới 7 ngày: 100%");
    expect([policyLabel([]), policyLabel(undefined)]).toEqual([undefined, undefined]);
    for (const bad of ["0:50", "400:50", "7.5:50", "7:0", "7:101", "7:", ":50", "7:50,7:60", "14:100,7:50"]) expect(parsePolicy(bad), bad).toHaveProperty("error");
  });

  it("phí điền sẵn: theo mốc × thành tiền; NCC chưa có chính sách / chưa xác nhận / không có ngày → số đã trả", () => {
    expect(cancelFeeOf(sv(), P, 0, "2027-01-21")).toEqual({ fee: 3_000_000, why: "Theo chính sách NCC: còn 10 ngày tới ngày dùng 31/01/2027, phí 50%" });
    expect(cancelFeeOf(sv(), P, 2_000_000, "2026-12-01")).toEqual({ fee: 0, why: "Theo chính sách NCC: còn 61 ngày tới ngày dùng 31/01/2027, miễn phí" });
    for (const [s, p] of [[sv(), undefined], [sv(), []], [sv({ status: "REQUESTED" }), P], [sv({ date: undefined }), P]] as const) expect(cancelFeeOf(s, p as CancelTier[] | undefined, 2_000_000, "2027-01-30")).toEqual({ fee: 2_000_000 });
  });
});
