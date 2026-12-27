import type { Query } from "../data/sql";
import type { Role, Settings } from "../domain/types";
import { mcpEnabled } from "../features";
import { aiAccessFor, type AiAccess } from "../mcp/access";
import { bearerToken, verifyApiToken } from "./api-token";

/** Ai đang gọi /api/mcp hoặc /api/v1/*: cờ `mcp` → token (cá nhân hoặc OAuth) → vai trò được Đọc. Ghi thì nơi gọi kiểm thêm `access.write` */
export type ApiCaller =
  | { ok: true; auth: { tokenId: string; userId: string }; role: Role; access: AiAccess; settings: Settings | undefined }
  | { ok: false; status: 401 | 403; message: string };

export async function apiCaller(q: Query, req: Request): Promise<ApiCaller> {
  const [setting] = await q<{ value: Settings }>("SELECT value FROM app.setting WHERE id = 1");
  if (!mcpEnabled(setting?.value)) return { ok: false, status: 403, message: "Kết nối AI (MCP) đang tắt — Quản trị bật ở Quản trị › Tính năng" };
  const token = bearerToken(req.headers.get("authorization"));
  const auth = token ? await verifyApiToken(q, token) : null;
  if (!auth) return { ok: false, status: 401, message: "Chưa đăng nhập, hoặc token không hợp lệ / hết hạn / đã thu hồi — kết nối lại, hoặc nhờ Quản trị cấp token mới (Kết nối AI)" };
  const [owner] = await q<{ role: Role }>("SELECT role FROM app.app_user WHERE id = $1", [auth.userId]);
  const access = aiAccessFor(setting?.value, owner.role);
  if (!access.read) return { ok: false, status: 403, message: "Vai trò của bạn chưa được dùng AI — liên hệ Quản trị (Quản trị › Tính năng)" };
  return { ok: true, auth, role: owner.role, access, settings: setting?.value };
}
