import { describe, expect, it } from "vitest";
import type { Booking, User } from "@/lib/domain/types";
import {
  canChangeCode, canEditBookingPrice, canEditBookingSales, canEditTravellers, canMarkFinalConfirmation, canOperateBooking, canPrepareSettlement, canSeeBooking, canWriteOpsLog,
} from "@/lib/rbac";

const user = (p: Partial<User>): User => ({ id: "u", email: "u@x", name: "U", role: "SALES", active: true, loginMethods: [], ...p }) as User;
const bk = (p: Partial<Booking>): Booking =>
  ({ id: "b", code: "X", salesId: "u", customerName: "A", adults: 2, children: 0, closedAt: "2026-11-01", startDate: "2026-12-20", endDate: "2026-12-25", status: "RECEIVED", landTourVN: 0, landTourIntl: 0, airfare: 0, opsStatus: "NOT_SENT", ...p }) as Booking;

describe("phối hợp sales ↔ điều hành (D20)", () => {
  const sales = user({});
  const other = user({ id: "o" });
  const op = user({ id: "op", role: "OPERATOR" });
  const mgr = user({ id: "m", role: "MANAGER" });
  const sm = user({ id: "sm", role: "SALES_MANAGER" });
  const sent = bk({ opsStatus: "IN_PROGRESS", opsOwnerId: "op" });

  it("sales sửa booking của mình kể cả sau khi gửi; giá + code khoá sau khi gửi", () => {
    expect(canEditBookingSales(sales, sent)).toBe(true);
    expect(canEditBookingSales(other, sent)).toBe(false);
    expect(canEditBookingPrice(sales, bk({}))).toBe(true);
    expect(canEditBookingPrice(sales, sent)).toBe(false);
    expect(canEditBookingPrice(mgr, sent)).toBe(true);
    expect(canChangeCode(sales, bk({}))).toBe(true);
    expect(canChangeCode(sales, sent)).toBe(false);
  });
  it("điều hành đổi được code sau khi gửi (trước đây bị chặn ở form sửa booking)", () => {
    expect(canChangeCode(op, sent)).toBe(true);
    expect(canChangeCode(user({ id: "t", role: "MARKETING", teams: ["OPS"] }), sent)).toBe(false); // team không cấp quyền
    expect(canEditBookingSales(op, sent)).toBe(false);
  });
  it("danh sách khách: sales chính / hỗ trợ, Sales Manager, quản lý, điều hành", () => {
    expect(canEditTravellers(sales, bk({}))).toBe(true);
    expect(canEditTravellers(other, bk({ supportSalesId: "o" }))).toBe(true);
    expect(canEditTravellers(other, bk({}))).toBe(false);
    expect(canEditTravellers(sm, bk({}))).toBe(true);
    expect(canEditTravellers(op, bk({ opsOwnerId: "op" }))).toBe(true);
    expect(canEditTravellers(op, bk({ opsOwnerId: "op2" }))).toBe(false);
  });
  it("xác nhận cuối là việc của sales (điều hành không liên hệ khách); Operation notes cả hai bên", () => {
    expect(canMarkFinalConfirmation(sales, sent)).toBe(true);
    expect(canMarkFinalConfirmation(op, sent)).toBe(false);
    expect(canMarkFinalConfirmation(mgr, sent)).toBe(true);
    expect(canWriteOpsLog(sales, sent)).toBe(true);
    expect(canWriteOpsLog(op, sent)).toBe(true);
    expect(canWriteOpsLog(other, sent)).toBe(false);
  });
  it("Ops xem mọi booking, chỉ điều hành booking mình phụ trách; Ops Manager điều hành mọi booking", () => {
    const other = bk({ opsStatus: "IN_PROGRESS", opsOwnerId: "op2" });
    expect(canSeeBooking(op, other)).toBe(true);
    expect(canOperateBooking(op, sent)).toBe(true);
    expect(canOperateBooking(op, other)).toBe(false);
    expect(canOperateBooking(op, bk({ opsStatus: "IN_PROGRESS" }))).toBe(false);
    expect(canPrepareSettlement(op, other)).toBe(false);
    expect(canOperateBooking(user({ id: "om", role: "OPS_MANAGER" }), other)).toBe(true);
    expect(canEditTravellers(op, other)).toBe(false);
    expect(canChangeCode(op, bk({ opsStatus: "IN_PROGRESS", opsOwnerId: "op2" }))).toBe(false);
    expect(canWriteOpsLog(op, bk({ opsStatus: "IN_PROGRESS", opsOwnerId: "op2", salesId: "s" }))).toBe(false);
  });
});
