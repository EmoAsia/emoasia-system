import { describe, expect, it } from "vitest";
import { diffForm, diffQuoteVsSent, diffSummary, formItemFromService, otherService, planFormFromQuote, planOpsSync, snapshotOf, type FormItem, type FormSnap } from "@/lib/domain/booking-form";
import type { OpsService } from "@/lib/domain/types";

const item = (id: string, x: Partial<FormItem> = {}): FormItem => ({
  id, bookingId: "b1", category: "HOTEL", description: `KS ${id}`, quantity: 2, sort: 1, date: "2027-03-01", checkOut: "2027-03-02", ...x,
});
const snap = (id: string, x: Partial<FormSnap> = {}): FormSnap => { const { bookingId: _b, removed: _r, ...s } = item(id, x); return s; };
const svc = (id: string, formItemId: string, x: Partial<OpsService> = {}): OpsService => ({
  id, bookingId: "b1", formItemId, category: "HOTEL", description: `KS ${formItemId}`, quantity: 2, date: "2027-03-01", checkOut: "2027-03-02",
  status: "PENDING", unitPrice: 100, ...x,
});

describe("Booking form — so 2 bản", () => {
  it("chưa gửi lần nào: không nhãn", () => {
    const d = diffForm(undefined, [snap("a")]);
    expect(d.rows.map((r) => r.kind)).toEqual(["SAME"]);
    expect(d.counts).toEqual({ added: 0, changed: 0, removed: 0 });
  });

  it("thêm / đổi / bỏ", () => {
    const prev = [snap("a"), snap("b"), snap("c", { date: "2027-03-03" })];
    const next = [snap("a", { quantity: 3 }), snap("b"), snap("d", { date: "2027-03-02" })];
    const d = diffForm(prev, next);
    expect(d.counts).toEqual({ added: 1, changed: 1, removed: 1 });
    expect(d.rows.find((r) => r.item.id === "a")).toMatchObject({ kind: "CHANGED", fields: ["quantity"] });
    expect(d.rows.find((r) => r.item.id === "c")?.kind).toBe("REMOVED");
    // dòng bỏ nằm đúng chỗ theo ngày
    expect(d.rows.map((r) => r.item.id)).toEqual(["a", "b", "d", "c"]);
    expect(diffSummary(d.counts)).toBe("1 đổi · 1 mới · 1 bỏ");
  });

  it("trống = không có (ghi chú rỗng, khoảng trắng)", () => {
    const d = diffForm([snap("a", { note: undefined })], [snap("a", { note: "  " })]);
    expect(d.dirty).toBe(false);
  });

  it("nháp bỏ dòng → không vào bản chụp", () => {
    expect(snapshotOf([item("a"), item("b", { removed: true })]).map((x) => x.id)).toEqual(["a"]);
  });
});

describe("Booking form — áp lên Phiếu điều tour", () => {
  it("dòng chưa đặt: tự cập nhật đúng trường đổi, dòng mới thêm, dòng bỏ xoá", () => {
    const prev = [snap("a"), snap("b")];
    const next = [snap("a", { quantity: 4 }), snap("c")];
    const p = planOpsSync(next, prev, [svc("s1", "a", { detail: "điều hành ghi" }), svc("s2", "b")], 2);
    expect(p.update).toEqual([{ id: "s1", patch: { quantity: 4 } }]);
    expect(p.insert.map((x) => x.id)).toEqual(["c"]);
    expect(p.remove).toEqual(["s2"]);
    expect(p.change).toEqual([]);
    expect(p.cancel).toEqual([]);
  });

  it("dòng đã đặt / đã trả tiền: Cần đổi / Cần huỷ", () => {
    const prev = [snap("a"), snap("b")];
    const next = [snap("a", { checkOut: "2027-03-03" })];
    const p = planOpsSync(next, prev, [svc("s1", "a", { status: "BOOKED" }), svc("s2", "b")], 3, new Set(["s2"]));
    expect(p.change).toEqual([{ id: "s1", detail: { checkOut: "2027-03-03", version: 3 } }]);
    expect(p.cancel).toEqual(["s2"]);
    expect(p.update).toEqual([]);
    expect(p.remove).toEqual([]);
  });

  it("gửi lần đầu: so với dòng phiếu sinh lúc chốt", () => {
    const p = planOpsSync([snap("a", { note: "view biển" })], undefined, [svc("s1", "a", { note: "view biển" })], 1);
    expect(p.update).toEqual([]);
    const p2 = planOpsSync([snap("a", { quantity: 6 })], undefined, [svc("s1", "a")], 1);
    expect(p2.update).toEqual([{ id: "s1", patch: { quantity: 6 } }]);
  });

  it("dòng phí huỷ / đã huỷ / không nối Booking form không bị đụng", () => {
    const p = planOpsSync([], [snap("a")], [svc("s1", "a", { status: "CANCELLED" }), svc("s2", "x", { category: "CANCELLATION" }), { ...svc("s3", "z"), formItemId: undefined }], 2);
    expect(p).toEqual({ update: [], insert: [], remove: [], change: [], settled: [], cancel: [] });
  });
});

describe("Booking form — đổi revision chính", () => {
  it("ghép theo loại + tên + ngày, giữ dòng sales tự thêm", () => {
    const cur = [
      item("a", { quoteLineId: "l1" }),
      item("b", { quoteLineId: "l2", category: "TRANSPORT", description: "Xe 16 chỗ" }),
      item("m", { description: "Quà tặng", category: "OTHER" }),
    ];
    const incoming = [
      { ...formItemFromService({ ...svc("x", "a"), quantity: 4, quoteLineId: "n1" }, 0) },
      { ...formItemFromService({ ...svc("y", "-"), category: "TRANSPORT", description: "Xe 29 chỗ", quoteLineId: "n2" }, 0) },
    ].map(({ sort: _s, ...x }) => x);
    const p = planFormFromQuote(cur, incoming);
    expect(p.update).toEqual([{ id: "a", patch: { quantity: 4, quoteLineId: "n1" } }]);
    expect(p.add.map((x) => x.description)).toEqual(["Xe 29 chỗ"]);
    expect(p.remove).toEqual(["b"]);
  });

  it("thêm 1 ngày giữa tour: các dòng phía sau đổi ngày, không bỏ hết rồi thêm lại", () => {
    const row = (d: string, name = "KS A") => ({ category: "HOTEL" as const, description: name, quantity: 1, date: d, checkOut: undefined });
    const cur = [item("a", { ...row("2027-03-01"), quoteLineId: "q1" }), item("b", { ...row("2027-03-03", "KS B"), quoteLineId: "q2" }), item("c", { ...row("2027-03-05"), quoteLineId: "q3" })];
    const p = planFormFromQuote(cur, [row("2027-03-01"), row("2027-03-02", "KS mới"), row("2027-03-04", "KS B"), row("2027-03-06")].map((x, i) => ({ ...x, quoteLineId: `n${i}` })));
    expect(p.update).toEqual([
      { id: "a", patch: { quoteLineId: "n0" } }, { id: "b", patch: { date: "2027-03-04", quoteLineId: "n2" } }, { id: "c", patch: { date: "2027-03-06", quoteLineId: "n3" } },
    ]);
    expect(p.add.map((x) => x.description)).toEqual(["KS mới"]);
    expect(p.remove).toEqual([]);
  });

  it("giờ sales ghi thêm không bị báo giá xoá, cũng không tính là khác bản đã gửi", () => {
    const { sort: _s, ...row } = formItemFromService({ ...svc("s", "a"), quoteLineId: "n1" }, 0);
    expect(planFormFromQuote([item("a", { quoteLineId: "l1", startTime: "08:30" })], [row]).update).toEqual([{ id: "a", patch: { quoteLineId: "n1" } }]);
    expect(diffQuoteVsSent([snap("a", { startTime: "08:30" })], [row])!.kinds).toEqual(["SAME"]);
  });
  it("đổi hẳn dịch vụ khác: khác loại / tên; sửa hoa thường, dấu, khoảng trắng thì không", () => {
    const old = { category: "HOTEL" as const, description: "Khách sạn  Hoa Sen" };
    expect(otherService(old, { description: "khach san hoa sen" })).toBe(false);
    expect(otherService(old, { date: "2027-03-02", quantity: 3 })).toBe(false);
    expect(otherService(old, { description: "Khách sạn Hoa Sen 2" })).toBe(true);
    expect(otherService(old, { category: "TRANSPORT" })).toBe(true);
  });
});

import { canCompleteOps } from "@/lib/domain/finance";
describe("Hoàn tất tour khi còn Cần đổi / Cần huỷ", () => {
  it("chặn", () => {
    const r = canCompleteOps([svc("s1", "a", { status: "BOOKED", pendingAction: "CHANGE" })]);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Cần đổi/);
    expect(canCompleteOps([svc("s1", "a", { status: "BOOKED" })]).ok).toBe(true);
  });
});
