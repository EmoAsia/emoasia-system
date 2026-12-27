import { taskSchemas } from "@/lib/domain/work-task";
import { oneTask, patchTask, removeTask } from "@/lib/mcp/task-tools";
import { body, json, taskRoute } from "@/lib/task-rest";

/** REST Công việc — docs/TASKS.md. GET · PATCH (chỉ ô có gửi mới đổi, null = xoá ô) · DELETE */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type P = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: P) => taskRoute(req, false, async (c, q) => json(await oneTask(q, c, (await params).id)));
export const PATCH = (req: Request, { params }: P) =>
  taskRoute(req, true, async (c, _q, tx) => json(await patchTask(tx, c, (await params).id, taskSchemas.patch.parse(await body(req)))));
export const DELETE = (req: Request, { params }: P) => taskRoute(req, true, async (c, _q, tx) => json(await removeTask(tx, c, (await params).id)));
