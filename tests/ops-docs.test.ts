import { describe, expect, it } from "vitest";
import { roomingCsv, roomingList } from "@/lib/domain/ops-docs";

describe("rooming list", () => {
  const ts = [
    { id: "1", name: "Alice Walker", room: "R2 TWN" },
    { id: "2", name: "Tom Walker", room: "R10 DBL" },
    { id: "3", name: "Ann Lee", room: "R2 TWN" },
    { id: "4", name: "Bob Ray" },
  ];
  it("gom theo phòng, sắp xếp số phòng tự nhiên", () => {
    const r = roomingList(ts);
    expect(r.rooms.map((x) => [x.room, x.guests.map((g) => g.name)])).toEqual([["R2 TWN", ["Alice Walker", "Ann Lee"]], ["R10 DBL", ["Tom Walker"]]]);
    expect(r.unassigned.map((x) => x.name)).toEqual(["Bob Ray"]);
  });
  it("CSV có BOM, số đêm, ô có dấu phẩy được bọc ngoặc kép", () => {
    const csv = roomingCsv({ code: "X1", customerName: "Walker, Alice" }, { description: "Hoa Sen", date: "2027-03-10", checkOut: "2027-03-12" }, ts);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain('"Walker, Alice (X1)"');
    expect(csv).toContain("Nights,2");
    expect(csv).toContain("(unassigned),,Bob Ray");
  });
});
