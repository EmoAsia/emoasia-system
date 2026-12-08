import { isManagerRole } from "../rbac";
import type { User } from "../domain/types";
import type { Employee } from "./domain";

/**
 * Quyền HR (tách khỏi bảng phân quyền chung để module độc lập):
 * - Quản trị / Quản lý: hồ sơ nhân viên, bảng lương, mọi đơn nghỉ.
 * - Sales Manager / Ops Manager: duyệt đơn nghỉ của phòng Sales / Điều hành.
 * - Mọi người: xin nghỉ, xem số dư phép và phiếu lương của chính mình.
 */
export const canManageHR = (u: User) => u.active && (u.role === "ADMIN" || isManagerRole(u.role));

export const canApproveLeave = (u: User, e: Pick<Employee, "department" | "userId">) =>
  u.active && e.userId !== u.id && (canManageHR(u) || (u.role === "SALES_MANAGER" && e.department === "SALES") || (u.role === "OPS_MANAGER" && e.department === "OPERATIONS"));

export const isLeaveApprover = (u: User) => canManageHR(u) || (u.active && (u.role === "SALES_MANAGER" || u.role === "OPS_MANAGER"));
