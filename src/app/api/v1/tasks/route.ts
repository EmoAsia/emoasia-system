import { z } from "zod";
import { TASK_BATCH_MAX, taskSchemas } from "@/lib/domain/work-task";
import { addTasks, findTasks } from "@/lib/mcp/task-tools";
import { body, json, taskRoute } from "@/lib/task-rest";

/** REST Công việc — docs/TASKS.md. GET danh sách · POST tạo 1 việc, hoặc nhiều việc bằng { "tasks": [...] } */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) =>
  taskRoute(req, false, async (c, q) => {
    const raw: Record<string, unknown> = Object.fromEntries(new URL(req.url).searchParams);
    // ?status=TODO,DOING · số trên địa chỉ là chữ
    if (typeof raw.status === "string") raw.status = raw.status.split(",").filter(Boolean);
    for (const k of ["limit", "offset"]) if (typeof raw[k] === "string") raw[k] = /^\d+$/.test(raw[k]) ? Number(raw[k]) : raw[k];
    return json(await findTasks(q, c, taskSchemas.filter.parse(raw)));
  });

const many = z.object({ tasks: z.array(taskSchemas.create).min(1).max(TASK_BATCH_MAX) }).strict();

export const POST = (req: Request) =>
  taskRoute(req, true, async (c, _q, tx) => {
    const v = await body(req);
    if (v && typeof v === "object" && "tasks" in v) {
      const r = await addTasks(tx, c, many.parse(v).tasks);
      return json(r, r.created ? 201 : 200);
    }
    const r = await addTasks(tx, c, [taskSchemas.create.parse(v)]);
    return json(r.tasks[0], r.created ? 201 : 200);
  });
