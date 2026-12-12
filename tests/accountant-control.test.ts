import { describe, expect, it } from "vitest";
import type { Booking, User } from "@/lib/domain/types";
import type { FinTxn } from "@/lib/domain/finance/types";
import { closeCheck } from "@/lib/domain/finance/reports";
import { canCloseTour, canConfirmTxn, canMarkOpsDone, canVoidTxn, txnNeedsConfirm } from "@/lib/rbac";

const user = (p: Partial<User>): User => ({ id: "u", email: "u@x", name: "U", role: "SALES", active: true, loginMethods: [], ...p }) as User;
const bk = (p: Partial<Booking>): Booking =>
  ({ id: "b", code: "X", salesId: "s", customerName: "A", adults: 2, children: 0, closedAt: "2026-11-01", startDate: "2026-12-01", endDate: "2026-12-05", status: "RECEIVED", landTourVN: 0, landTourIntl: 0, airfare: 0, opsStatus: "IN_PROGRESS", opsOwnerId: "op", ...p }) as Booking;
const tx = (p: Partial<FinTxn>): FinTxn => ({ id: "t", kind: "SUPPLIER_PAY", date: "2026-12-01", amount: 100, currency: "VND", bookingId: "b", createdById: "op", ...p }) as FinTxn;

describe("Kế toán kiểm soát điều hành", () => {
  const op = user({ id: "op", role: "OPERATOR" });
  const sales = user({ id: "s", role: "SALES" });
  const kt = user({ id: "kt", role: "ACCOUNTANT" });
  const opsMgr = user({ id: "om", role: "OPS_MANAGER" });

  it("khoản do người ngoài Kế toán ghi phải chờ xác nhận", () => {
    expect(txnNeedsConfirm(op)).toBe(true);
    expect(txnNeedsConfirm(sales)).toBe(true);
    expect(txnNeedsConfirm(opsMgr)).toBe(true);
    expect(txnNeedsConfirm(kt)).toBe(false);
    expect(canConfirmTxn(kt)).toBe(true);
    expect(canConfirmTxn(opsMgr)).toBe(false);
  });

  it("người ghi tự huỷ được khi còn chờ xác nhận, sau khi KT xác nhận thì không", () => {
    expect(canVoidTxn(op, tx({ needsConfirm: true }))).toBe(true);
    expect(canVoidTxn(op, tx({ needsConfirm: false }))).toBe(false);
    expect(canVoidTxn(sales, tx({ needsConfirm: true }))).toBe(false);
  });

  it("chỉ Kế toán / Quản lý chốt tour; điều hành báo Điều xong", () => {
    expect(canCloseTour(kt)).toBe(true);
    expect(canCloseTour(opsMgr)).toBe(false);
    expect(canCloseTour(op)).toBe(false);
    const b = bk({});
    expect(canMarkOpsDone(op, b)).toBe(true);
    expect(canMarkOpsDone(kt, b)).toBe(true);
    expect(canMarkOpsDone(sales, b)).toBe(false);
  });

  it("closeCheck báo khoản chờ xác nhận và chưa Điều xong", () => {
    const fin = { receivable: 0, supplierDue: 0, pendingServices: 0 };
    const txns = [tx({ needsConfirm: true }), tx({ id: "t2", needsConfirm: true, voidedAt: "2026-12-02" }), tx({ id: "t3" })];
    const c = closeCheck(fin, [], txns, "b", bk({}));
    expect(c.unconfirmed).toBe(1);
    expect(c.flags).toEqual(["UNCONFIRMED_TXN", "OPS_NOT_DONE"]);
    expect(closeCheck(fin, [], [], "b", bk({ opsDoneAt: "2026-12-06" })).flags).toEqual([]);
    expect(closeCheck(fin, [], [], "b").flags).toEqual([]);
  });
});
