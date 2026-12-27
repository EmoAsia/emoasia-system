import "server-only";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { apiCaller } from "./auth/api-caller";
import { db } from "./data/repo";
import { sql, type Query } from "./data/sql";
import { TaskError } from "./data/work-tasks";
import { tasksEnabled } from "./features";
import type { TaskApiCtx } from "./mcp/task-tools";
import type { Tx } from "./mcp/write-tools";

/** Khung chung của REST /api/v1/tasks (docs/TASKS.md): xác thực như MCP, lỗi trả `{ error: { code, message } }` */
const CODE: Record<number, string> = { 400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 500: "server_error" };
const fail = (status: number, message: string, details?: unknown) =>
  Response.json({ error: { code: CODE[status], message, ...(details ? { details } : {}) } }, { status, headers: { "Cache-Control": "no-store", ...(status === 401 ? { "WWW-Authenticate": 'Bearer realm="emoasia"' } : {}) } });

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Thân yêu cầu JSON; sai cú pháp → 400 */
export async function body(req: Request): Promise<unknown> {
  try { return await req.json(); } catch { throw new TaskError(400, "Nội dung gửi lên không phải JSON hợp lệ"); }
}

export async function taskRoute(req: Request, write: boolean, fn: (c: TaskApiCtx, q: Query, tx: Tx) => Promise<Response>): Promise<Response> {
  try {
    const s = await sql();
    const caller = await apiCaller(s.query, req);
    if (!caller.ok) return fail(caller.status, caller.message);
    if (!tasksEnabled(caller.settings)) return fail(403, "Module Công việc đang tắt (Quản trị › Tính năng)");
    if (write && !caller.access.write) return fail(403, "Vai trò của bạn chỉ được Đọc qua API (Quản trị › Tính năng)");
    const d = await db();
    const user = d.users.find((u) => u.id === caller.auth.userId);
    if (!user?.active) return fail(403, "Tài khoản đã ngưng hoạt động");
    const res = await fn({ user, d, baseUrl: new URL(req.url).origin }, s.query, (f) => s.tx(f));
    if (write) revalidatePath("/", "layout");
    return res;
  } catch (e) {
    if (e instanceof TaskError) return fail(e.status, e.message, e.details);
    if (e instanceof ZodError) return fail(400, e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    console.error("[api/v1/tasks]", e);
    return fail(500, "Lỗi hệ thống, thử lại sau");
  }
}
