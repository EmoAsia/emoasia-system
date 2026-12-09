import type { Role, Settings, User } from "../domain/types";
import { can, canViewRequests } from "../rbac";

/**
 * Quyền của AI (MCP) theo nhóm — Quản trị đặt cho từng vai trò ở Quản trị › Tính năng (docs/MCP.md).
 * AI đại diện người tạo token: quyền thực = nhóm Quản trị cho vai trò ∩ những gì vai trò đó làm được trong app.
 * Từng request / booking vẫn kiểm quyền như giao diện (rbac.ts).
 */
export const AI_SCOPES = ["today", "requests", "bookings", "ops", "finance", "followup_write", "note_write"] as const;
export type AiScope = (typeof AI_SCOPES)[number];

export const AI_SCOPE_LABEL: Record<AiScope, string> = {
  today: "Việc hôm nay",
  requests: "Request & follow-up",
  bookings: "Booking & đoàn sắp đi",
  ops: "Dịch vụ / NCC trong booking",
  finance: "Tài chính booking & công nợ",
  followup_write: "Ghi follow-up",
  note_write: "Ghi chú nội bộ",
};

export const AI_SCOPE_INFO: Record<AiScope, string> = {
  today: "Danh sách việc cần làm như trang Hôm nay.",
  requests: "Tìm / xem request (yêu cầu khách, follow-up, ghi chú, báo giá, tài liệu) và danh sách cần follow-up.",
  bookings: "Tìm / xem booking: ngày, số khách, người phụ trách, ghi chú điều hành, chuyến bay; đoàn sắp khởi hành.",
  ops: "Danh sách dịch vụ trong booking và trạng thái đặt với nhà cung cấp.",
  finance: "Giá bán, giá vốn, lãi, đã thu, còn phải thu, lịch thu của booking; công nợ phải thu.",
  followup_write: "AI ghi lần follow-up (feedback của khách + hẹn lần sau) vào request — như nút Ghi follow-up.",
  note_write: "AI gửi ghi chú nội bộ vào request / booking; @Tên sẽ báo cho người đó.",
};

export const AI_WRITE_SCOPES: readonly AiScope[] = ["followup_write", "note_write"];

/** Mặc định khi Quản trị chưa đặt: mọi nhóm đọc, không nhóm ghi */
export const DEFAULT_AI_SCOPES: readonly AiScope[] = AI_SCOPES.filter((s) => !AI_WRITE_SCOPES.includes(s));

/** Vai trò này trong app có làm được việc của nhóm không (không thì không cấp cho AI được) */
export function roleSupportsScope(role: Role, scope: AiScope): boolean {
  const u = { role, active: true } as User;
  switch (scope) {
    case "today":
      return true;
    case "requests":
      return canViewRequests(u);
    case "bookings":
      return can(u, "booking.view");
    case "ops":
      return can(u, "booking.view") && can(u, "ops.view");
    case "finance":
      return can(u, "finance.view_all") || role === "SALES";
    case "followup_write":
      // Người sửa được request (canEditRequest) — Marketing chỉ sửa request mới nên không cấp
      return role === "ADMIN" || role === "MANAGER" || role === "SALES_MANAGER" || role === "SALES";
    case "note_write":
      return canViewRequests(u) || can(u, "booking.view");
  }
}

/** Nhóm Quản trị đã đặt cho vai trò (chưa đặt → mặc định), lọc theo khả năng của vai trò */
export function aiScopesFor(s: Pick<Settings, "mcpScopes"> | undefined, role: Role): AiScope[] {
  const set = s?.mcpScopes?.[role];
  const picked = set ? set.filter((x): x is AiScope => (AI_SCOPES as readonly string[]).includes(x)) : DEFAULT_AI_SCOPES;
  return AI_SCOPES.filter((x) => picked.includes(x) && roleSupportsScope(role, x));
}

/** Tool → nhóm cần có (null = luôn có) */
export const TOOL_SCOPE: Record<string, AiScope | null> = {
  whoami: null,
  today_tasks: "today",
  search_requests: "requests",
  get_request: "requests",
  follow_ups_due: "requests",
  search_bookings: "bookings",
  get_booking: "bookings",
  upcoming_departures: "bookings",
  receivables: "finance",
  add_follow_up: "followup_write",
  add_internal_note: "note_write",
};
