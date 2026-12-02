import { describe, expect, it } from "vitest";
import { matchScore, suggestLinks } from "@/lib/domain/link";

const b = { id: "b", code: "101226-S7-VICTOR-5D-5P", customerName: "Mr. Victor Tran", phone: "+84 912 345 678", email: "v@x.com", salesId: "s7", closedAt: "2026-11-20" };
const r = (p: Record<string, unknown>) => ({ id: "r", code: "", customerName: "Someone", receivedAt: "2026-11-01", salesId: "s7", ...p }) as never;

describe("gợi ý nối request ↔ booking", () => {
  it("khớp theo SĐT / email / tên, cộng điểm cùng sales", () => {
    const m = matchScore(b, r({ phone: "0912345678", customerName: "Victor Tran" }))!;
    expect(m.reasons).toEqual(["cùng SĐT", "cùng tên", "cùng sales"]);
    expect(m.score).toBe(115);
  });
  it("không khớp khi request nhận sau ngày chốt quá 3 ngày hoặc trước hơn 1 năm", () => {
    expect(matchScore(b, r({ customerName: "Victor Tran", receivedAt: "2026-11-30" }))).toBeNull();
    expect(matchScore(b, r({ customerName: "Victor Tran", receivedAt: "2025-10-01" }))).toBeNull();
    expect(matchScore(b, r({ customerName: "Other" }))).toBeNull();
  });
  it("xếp ứng viên điểm cao trước", () => {
    const s = suggestLinks([b], [r({ id: "a", customerName: "Victor Tran" }), r({ id: "c", code: "101226-s7-victor-5d-5p" })]);
    expect(s.get("b")!.map((x) => x.requestId)).toEqual(["c", "a"]);
  });
});
