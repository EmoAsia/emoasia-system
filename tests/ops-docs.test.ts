import { describe, expect, it } from "vitest";
import { outstandingBySupplier, roomingCsv, roomingList } from "@/lib/domain/ops-docs";
import type { Booking, OpsService } from "@/lib/domain/types";

describe("rooming list & trả NCC", () => {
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
    expect(csv).toContain("(chưa xếp),,Bob Ray");
  });
  it("còn phải trả theo NCC, bỏ huỷ và khoản đã trả đủ; hạn = hạn cọc hoặc ngày dịch vụ", () => {
    const b = (id: string, status: Booking["status"] = "RECEIVED") => ({ id, code: id, status }) as Booking;
    const s = (p: Partial<OpsService>) => ({ id: "s", bookingId: "b1", category: "HOTEL", description: "x", status: "BOOKED", unitPrice: 100, quantity: 1, ...p }) as OpsService;
    const g = outstandingBySupplier(
      [s({ id: "a", supplierName: "KS A", date: "2027-03-10" }), s({ id: "b", supplierName: "KS A", depositDue: "2027-02-01" }), s({ id: "c", supplierName: "Xe", status: "CANCELLED" }), s({ id: "d", supplierName: "Xe", bookingId: "b2" }), s({ id: "e", supplierName: "Xe" })],
      [{ id: "p", opsServiceId: "a", date: "2027-01-01", amount: 40 }, { id: "q", opsServiceId: "e", date: "2027-01-01", amount: 100 }],
      [b("b1"), b("b2", "CANCELLED")],
    );
    expect(g.map((x) => [x.name, x.total, x.items.map((i) => i.service.id)])).toEqual([["KS A", 160, ["b", "a"]]]);
  });
});
