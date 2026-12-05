import { describe, expect, it } from "vitest";
import { resizeDays } from "@/lib/domain/quote";

const days = [{ dayNo: 1, title: "A" }, { dayNo: 2, title: "B" }, { dayNo: 3, title: "C" }];
const lines = [{ dayNo: 1 }, { dayNo: 3 }, { dayNo: 3 }, { dayNo: null }];

describe("đặt số ngày báo giá", () => {
  it("tăng: thêm ngày trống ở cuối, giữ nguyên ngày + dịch vụ cũ", () => {
    const r = resizeDays(days, lines, 5);
    expect(r.days.map((d) => d.dayNo)).toEqual([1, 2, 3, 4, 5]);
    expect(r.days[0]).toMatchObject({ title: "A" });
    expect(r.lines).toHaveLength(4);
    expect(r.removedLines).toBe(0);
  });
  it("giảm: bỏ các ngày cuối kèm dịch vụ của ngày đó; dịch vụ không theo ngày giữ", () => {
    const r = resizeDays(days, lines, 2);
    expect(r.days.map((d) => d.dayNo)).toEqual([1, 2]);
    expect(r.removedDays).toBe(1);
    expect(r.removedLines).toBe(2);
    expect(r.lines).toEqual([{ dayNo: 1 }, { dayNo: null }]);
  });
  it("giới hạn 1–60", () => {
    expect(resizeDays(days, lines, 0).days).toHaveLength(1);
    expect(resizeDays(days, lines, 99).days).toHaveLength(60);
  });
});

describe("đổi số phòng → dòng phòng/đêm đổi theo", async () => {
  const { syncRoomLines } = await import("@/lib/domain/quote");
  const lines = [
    { unit: "ROOM_NIGHT" as const, quantity: 2 },
    { unit: "ROOM_NIGHT" as const, quantity: 1 },
    { unit: "PAX" as const, quantity: 2 },
  ];
  it("dòng đang dùng số phòng cũ đổi theo; dòng sửa tay / loại khác giữ", () => {
    expect(syncRoomLines(lines, 2, 3).map((l) => l.quantity)).toEqual([3, 1, 2]);
  });
  it("không đổi gì → trả về mảng cũ", () => {
    expect(syncRoomLines(lines, 2, 2)).toBe(lines);
    expect(syncRoomLines(lines, 5, 6)).toBe(lines);
  });
  it("số phòng 0 coi như 1", () => {
    expect(syncRoomLines(lines, 0, 2).map((l) => l.quantity)).toEqual([2, 2, 2]);
  });
});
