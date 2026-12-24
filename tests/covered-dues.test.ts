import { describe, expect, it } from "vitest";
import { coveredDues } from "@/lib/domain/schedule";

describe("coveredDues", () => {
  const dues = [{ id: "dep", remaining: 6_987_000 }, { id: "bal", remaining: 16_303_000 }];
  it("tiền đang chờ phủ hết đợt đầu, đợt sau vẫn còn", () => expect([...coveredDues(dues, 6_987_000)]).toEqual(["dep"]));
  it("thiếu tiền thì không phủ đợt nào", () => expect(coveredDues(dues, 3_000_000).size).toBe(0));
  it("lệch vài nghìn đồng do tỷ giá vẫn coi là đủ", () => expect([...coveredDues(dues, 6_985_000)]).toEqual(["dep"]));
  it("không có tiền chờ", () => expect(coveredDues(dues, 0).size).toBe(0));
});
