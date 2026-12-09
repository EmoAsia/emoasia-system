import type { Role, Settings } from "../domain/types";

/**
 * AI (MCP) theo vai trò — Quản trị › Tính năng, 2 ô Đọc / Ghi cho mỗi vai trò (docs/MCP.md).
 * Đọc: AI xem được những gì người dùng xem được. Ghi: AI ghi được những gì người dùng ghi được (cần cả Đọc).
 * Chưa đặt: Đọc bật, Ghi tắt.
 */
export interface AiAccess {
  read: boolean;
  write: boolean;
}

export function aiAccessFor(s: Pick<Settings, "mcpAccess"> | undefined, role: Role): AiAccess {
  const a = s?.mcpAccess?.[role];
  const read = a?.read ?? true;
  return { read, write: read && (a?.write ?? false) };
}

export const aiAccessLabel = (a: AiAccess) => (a.write ? "Đọc + ghi" : a.read ? "Chỉ đọc" : "Tắt");
