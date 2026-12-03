import { describe, expect, it } from "vitest";
import { customerKind, customerKindOf } from "@/lib/domain/customer";

describe("Lead hay Khách hàng", () => {
  it("có booking không huỷ → khách hàng; chỉ request / booking huỷ → lead", () => {
    expect(customerKind([])).toBe("LEAD");
    expect(customerKind([{ status: "CANCELLED" }])).toBe("LEAD");
    expect(customerKind([{ status: "CANCELLED" }, { status: "PENDING" }])).toBe("CUSTOMER");
  });
  it("tính theo các request của khách", () => {
    const bk = new Map([["b1", { status: "DONE" }], ["b2", { status: "CANCELLED" }]]);
    const reqs = [
      { customerId: "c1", bookingId: "b1" },
      { customerId: "c2", bookingId: "b2" },
      { customerId: "c2" },
      { customerId: "c3" },
    ];
    expect(customerKindOf("c1", reqs, bk)).toBe("CUSTOMER");
    expect(customerKindOf("c2", reqs, bk)).toBe("LEAD");
    expect(customerKindOf("c3", reqs, bk)).toBe("LEAD");
    expect(customerKindOf(undefined, reqs, bk)).toBe("LEAD");
  });
});
