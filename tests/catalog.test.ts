import { describe, expect, it } from "vitest";
import { isWeekend, overlappingPrices, priceFor, uncoveredRanges, type ProductPrice } from "@/lib/domain/catalog";
import { addDays } from "@/lib/domain/dates";

const pp = (p: Partial<ProductPrice>): ProductPrice => ({ id: "x", productId: "p", season: "NORMAL", validFrom: "2027-01-01", validTo: "2027-12-31", dayType: "ALL", cost: 100, ...p });

describe("giá theo thời kỳ", () => {
  const prices = [
    pp({ id: "normal", cost: 100 }),
    pp({ id: "weekend", dayType: "WEEKEND", cost: 120 }),
    pp({ id: "peak", season: "PEAK", validFrom: "2027-07-01", validTo: "2027-08-31", cost: 150 }),
    pp({ id: "tet", season: "TET", validFrom: "2027-02-04", validTo: "2027-02-12", cost: 200 }),
    pp({ id: "small", minPax: 1, maxPax: 2, cost: 130 }),
  ];
  it("cuối tuần: phòng/đêm tính đêm T6–T7, đơn vị khác T7–CN", () => {
    expect(isWeekend("2027-03-05", "ROOM_NIGHT")).toBe(true); // thứ Sáu
    expect(isWeekend("2027-03-07", "ROOM_NIGHT")).toBe(false); // Chủ nhật
    expect(isWeekend("2027-03-07", "PAX")).toBe(true);
  });
  it("chọn dòng cụ thể nhất", () => {
    expect(priceFor(prices, "ROOM_NIGHT", "2027-03-03", 4)?.id).toBe("normal"); // thứ Tư
    expect(priceFor(prices, "ROOM_NIGHT", "2027-03-05", 4)?.id).toBe("weekend");
    expect(priceFor(prices, "ROOM_NIGHT", "2027-03-03", 2)?.id).toBe("small");
    expect(priceFor(prices, "ROOM_NIGHT", "2027-07-10", 4)?.id).toBe("peak"); // mùa thắng loại ngày
    expect(priceFor(prices, "ROOM_NIGHT", "2027-02-06", 2)?.id).toBe("tet");
    expect(priceFor(prices, "ROOM_NIGHT", "2028-01-01", 2)).toBeUndefined();
  });
  it("cảnh báo dòng chồng nhau và ngày chưa có giá", () => {
    const dup = [pp({ id: "a", validTo: "2027-06-30" }), pp({ id: "b", validFrom: "2027-06-01" }), pp({ id: "c", season: "PEAK" })];
    expect(overlappingPrices(dup).map(([a, b]) => `${a.id}-${b.id}`)).toEqual(["a-b"]);
    expect(uncoveredRanges([pp({ validFrom: "2027-01-05", validTo: "2027-01-20" })], "2027-01-01", "2027-01-31", addDays)).toEqual([
      ["2027-01-01", "2027-01-04"],
      ["2027-01-21", "2027-01-31"],
    ]);
  });
});

import { can, canEditSuppliers, canManageCatalog, canManageContentBlocks, canViewCatalog, isManagerRole, isOpsTeam } from "@/lib/rbac";
import type { Role, User } from "@/lib/domain/types";
describe("quyền danh mục", () => {
  const u = (role: Role) => ({ id: "u", email: "u@x", name: "U", role, active: true, loginMethods: [] }) as unknown as User;
  it("Quản lý và Admin sửa giá / NCC; Sales Manager chỉ xem (giữ thư viện nội dung); Marketing không xem", () => {
    expect(canManageCatalog(u("SALES_MANAGER"))).toBe(false);
    expect(canManageCatalog(u("ADMIN"))).toBe(true);
    expect(canManageCatalog(u("MANAGER"))).toBe(true);
    expect(canViewCatalog(u("MANAGER"))).toBe(true);
    expect(canManageCatalog(u("SALES"))).toBe(false);
    expect(canViewCatalog(u("MARKETING"))).toBe(false);
    expect(canEditSuppliers(u("OPERATOR"))).toBe(true);
    expect(canEditSuppliers(u("MANAGER"))).toBe(true);
    expect(canEditSuppliers(u("SALES_MANAGER"))).toBe(false);
    expect(canManageContentBlocks(u("SALES_MANAGER"))).toBe(true);
    expect(canManageContentBlocks(u("MANAGER"))).toBe(true);
    expect(canManageContentBlocks(u("SALES"))).toBe(false);
    expect(canEditSuppliers(u("ADMIN"))).toBe(true);
  });
});

describe("vai trò Ops Manager", () => {
  const u = (role: Role) => ({ id: "u", email: "u@x", name: "U", role, active: true, loginMethods: [] }) as unknown as User;
  it("ngang cấp Sales Manager, nhánh điều hành", () => {
    for (const p of ["request.view_all", "booking.view_all", "finance.view_all", "ops.view", "ops.edit"] as const) expect(can(u("OPS_MANAGER"), p)).toBe(true);
    for (const p of ["request.create", "request.assign", "booking.edit_any", "finance.manage", "settings.manage", "catalog.manage", "commission.view_all", "dashboard.company"] as const)
      expect(can(u("OPS_MANAGER"), p)).toBe(false);
    expect(isManagerRole("OPS_MANAGER")).toBe(false);
    expect(canEditSuppliers(u("OPS_MANAGER"))).toBe(true);
  });
});

describe("team Ops", () => {
  const u = (role: Role, teams: string[] = []) => ({ id: "u", email: "u@x", name: "U", role, teams, active: true, loginMethods: [] }) as unknown as User;
  it("team không cấp quyền: quyền chỉ theo vai trò", () => {
    expect(can(u("SALES", ["SALES", "OPS"]), "ops.edit")).toBe(false);
    expect(can(u("MARKETING", ["OPS", "ACCOUNTING", "SALES"]), "ops.view")).toBe(false);
    expect(can(u("SALES", ["OPS"]), "finance.manage")).toBe(false);
    expect(can(u("OPERATOR"), "ops.edit")).toBe(true);
  });
  it("điều hành phụ trách: team Ops VÀ vai trò có quyền điều hành", () => {
    expect(isOpsTeam(u("OPERATOR", ["OPS"]))).toBe(true);
    expect(isOpsTeam(u("ADMIN", ["IT", "OPS"]))).toBe(true);
    expect(isOpsTeam(u("SALES", ["SALES", "OPS"]))).toBe(false);
    expect(isOpsTeam(u("OPERATOR"))).toBe(false);
    expect(isOpsTeam(u("MANAGER"))).toBe(false);
  });
});

describe("role User", () => {
  const u = (role: Role) => ({ id: "u", email: "u@x", name: "U", role, teams: ["OPS", "SALES"], active: true, loginMethods: [] }) as unknown as User;
  it("không có quyền nghiệp vụ nào, kể cả khi thuộc team", () => {
    const perms = ["request.view_all", "request.create", "booking.view", "booking.view_all", "ops.view", "ops.edit", "finance.view_all", "finance.manage", "catalog.manage", "settings.manage"] as const;
    for (const p of perms) expect(can(u("USER"), p)).toBe(false);
    expect(canViewCatalog(u("USER"))).toBe(false);
    expect(isOpsTeam(u("USER"))).toBe(false);
  });
});

describe("Ops Manager: xem request không sửa, điều hành mọi booking, duyệt nghỉ phòng Điều hành", async () => {
  const { canEditRequest, canSeeRequest, canOperateBooking, canEditBookingSales, canSeeProfit, managesSales } = await import("@/lib/rbac");
  const { canApproveLeave, canManageHR } = await import("@/lib/hr/access");
  const om = { id: "om", email: "o@x", name: "OM", role: "OPS_MANAGER", teams: ["OPS"], active: true, loginMethods: [] } as unknown as User;
  const r = { id: "r", salesId: "s1", status: "NEW" } as never;
  const b = { id: "b", salesId: "s1", opsOwnerId: "op1", opsStatus: "IN_PROGRESS" } as never;
  it("quyền", () => {
    expect(canSeeRequest(om, r)).toBe(true);
    expect(canEditRequest(om, r)).toBe(false);
    expect(managesSales(om)).toBe(false);
    expect(canOperateBooking(om, b)).toBe(true);
    expect(canEditBookingSales(om, b)).toBe(false);
    expect(canSeeProfit(om, b)).toBe(true);
    expect(isOpsTeam(om)).toBe(true);
    expect(canManageHR(om)).toBe(false);
    expect(canApproveLeave(om, { department: "OPERATIONS", userId: "x" })).toBe(true);
    expect(canApproveLeave(om, { department: "SALES", userId: "x" })).toBe(false);
  });
});

describe("team dùng để chọn người, role để phân quyền", async () => {
  const { isSalesTeam } = await import("@/lib/rbac");
  const u = (role: Role, teams: string[], active = true) => ({ id: "u", email: "u@x", name: "U", role, teams, active, loginMethods: [] }) as unknown as User;
  it("danh sách sales: team Sales VÀ vai trò làm được việc sales", () => {
    expect(isSalesTeam(u("SALES", ["SALES"]))).toBe(true);
    expect(isSalesTeam(u("SALES_MANAGER", ["SALES"]))).toBe(true);
    expect(isSalesTeam(u("ADMIN", ["IT", "SALES"]))).toBe(true);
    expect(isSalesTeam(u("SALES", []))).toBe(false); // vai trò Sales nhưng không thuộc team → không có trong danh sách
    expect(isSalesTeam(u("MARKETING", ["SALES"]))).toBe(false); // thuộc team nhưng vai trò không làm sales
    expect(isSalesTeam(u("SALES", ["SALES"], false))).toBe(false);
  });
});

describe("Quản lý chỉ sau Quản trị ở thiết lập người dùng", async () => {
  const { isAdmin, canAdministerSystem } = await import("@/lib/rbac");
  const u = (role: Role) => ({ id: "u", email: "u@x", name: "U", role, teams: [], active: true, loginMethods: [] }) as unknown as User;
  it("Người dùng & phân quyền: chỉ Admin; tính năng / tích hợp / import: Admin + Manager", () => {
    expect(isAdmin(u("MANAGER"))).toBe(false);
    expect(canAdministerSystem(u("MANAGER"))).toBe(true);
    expect(canAdministerSystem(u("ADMIN"))).toBe(true);
    for (const r of ["SALES_MANAGER", "OPS_MANAGER", "ACCOUNTANT", "USER"] as Role[]) expect(canAdministerSystem(u(r))).toBe(false);
  });
});
