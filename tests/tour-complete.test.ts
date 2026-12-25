import { describe, expect, it } from "vitest";
import type { Booking, User } from "@/lib/domain/types";
import { canOperateBooking, canVoidTxn } from "@/lib/rbac";

const user = (p: Partial<User>): User => ({ id: "u", email: "u@x", name: "U", role: "SALES", active: true, loginMethods: [], ...p }) as User;
const bk = (p: Partial<Booking>): Booking =>
  ({ id: "b", code: "X", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2026-11-01", startDate: "2026-12-01", endDate: "2026-12-05", status: "RECEIVED", landTourVN: 0, landTourIntl: 0, airfare: 0, opsStatus: "IN_PROGRESS", opsOwnerId: "op", ...p }) as Booking;

describe("Hoàn tất tour + huỷ khoản tiền (không còn bước Kế toán)", () => {
  const op = user({ id: "op", role: "OPERATOR" });
  const op2 = user({ id: "op2", role: "OPERATOR" });
  const kt = user({ id: "kt", role: "ACCOUNTANT" });
  const opsMgr = user({ id: "om", role: "OPS_MANAGER" });

  it("điều hành phụ trách / Ops Manager hoàn tất được, Kế toán không", () => {
    const b = bk({});
    expect(canOperateBooking(op, b)).toBe(true);
    expect(canOperateBooking(opsMgr, b)).toBe(true);
    expect(canOperateBooking(op2, b)).toBe(false);
    expect(canOperateBooking(kt, b)).toBe(false);
  });

  it("người ghi tự huỷ khoản của mình; người khác không", () => {
    expect(canVoidTxn(op, { kind: "SUPPLIER_PAY", createdById: "op" })).toBe(true);
    expect(canVoidTxn(op2, { kind: "SUPPLIER_PAY", createdById: "op" })).toBe(false);
    expect(canVoidTxn(kt, { kind: "SUPPLIER_PAY", createdById: "op" })).toBe(false);
    expect(canVoidTxn(kt, { kind: "SUPPLIER_PAY", createdById: "kt" })).toBe(true);
  });
});
