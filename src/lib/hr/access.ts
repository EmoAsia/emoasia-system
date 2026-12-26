import { isManagerRole } from "../rbac";
import type { User } from "../domain/types";
import type { Employee } from "./domain";

/**
 * Quyền HR (tách khỏi bảng phân quyền chung để module độc lập):
 * - Quản trị / Quản lý: hồ sơ nhân viên, lập / sửa / chốt bảng lương, mọi đơn nghỉ.
 * - Kế toán: xem bảng lương và phiếu lương từng người, đánh dấu đã trả, xuất file chuyển khoản; không lập, không sửa.
 * - Sales Manager / Ops Manager: duyệt đơn nghỉ của phòng Sales / Điều hành.
 * - Mọi người: xin nghỉ, xem số dư phép và phiếu lương của chính mình.
 */
export const canManageHR = (u: User) => u.active && (u.role === "ADMIN" || isManagerRole(u.role));

/** Xem bảng lương, xuất file, đánh dấu đã trả */
export const canPayPayroll = (u: User) => canManageHR(u) || (u.active && u.role === "ACCOUNTANT");

export const canApproveLeave = (u: User, e: Pick<Employee, "department" | "userId">) =>
  u.active && e.userId !== u.id && (canManageHR(u) || (u.role === "SALES_MANAGER" && e.department === "SALES") || (u.role === "OPS_MANAGER" && e.department === "OPERATIONS"));

export const isLeaveApprover = (u: User) => canManageHR(u) || (u.active && (u.role === "SALES_MANAGER" || u.role === "OPS_MANAGER"));

/** Phòng của người duyệt (Sales Manager / Ops Manager); null = mọi phòng (Quản trị, Quản lý) */
export const leaveScope = (u: User): Employee["department"] | null => (canManageHR(u) ? null : u.role === "OPS_MANAGER" ? "OPERATIONS" : "SALES");

/** Lương, thưởng, phép của chính mình thì không tự sửa — trừ Quản trị */
export const canEditPay = (u: User, e: Pick<Employee, "userId"> | undefined) => canManageHR(u) && (u.role === "ADMIN" || e?.userId !== u.id);
