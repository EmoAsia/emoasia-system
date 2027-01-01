import { z } from "zod";
import { addDays, diffDays, fmtDate } from "./dates";
import type { ISODate } from "./types";

/**
 * Công việc (docs/TASKS.md): việc giao tay hoặc ghi qua API / MCP, lưu ở app.work_task.
 * Không phải `OpsTask` (Việc cần làm ở Dashboard) hay `Task` (today.ts): hai loại đó app tự tính, không lưu.
 */
export const WORK_TEAMS = ["OPS", "SALES"] as const;
export type WorkTeam = (typeof WORK_TEAMS)[number];
export const WORK_TEAM_LABEL: Record<WorkTeam, string> = { OPS: "Điều hành", SALES: "Sales" };

export const WORK_STATUSES = ["TODO", "DOING", "DONE"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export const WORK_STATUS_LABEL: Record<WorkStatus, string> = { TODO: "Cần làm", DOING: "Đang làm", DONE: "Xong" };

export interface WorkTask {
  id: string;
  team: WorkTeam;
  title: string;
  detail?: string;
  status: WorkStatus;
  /** Người phụ trách (nhiều người, cả hai team); rỗng = việc chung của team. Một người tick xong là xong cho mọi người */
  assigneeIds: string[];
  dueDate?: ISODate;
  /** HH:MM giờ Việt Nam */
  dueTime?: string;
  bookingId?: string;
  requestId?: string;
  link?: string;
  externalRef?: string;
  createdBy?: string;
  doneBy?: string;
  doneAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Ngày có thật (2027-02-30 thì DB báo lỗi khó hiểu) */
const realDate = (s: string) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD").refine(realDate, "Ngày không có thật");
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM");
const TITLE = z.string().trim().min(1, "Thiếu tiêu đề").max(200);
const DETAIL = z.string().trim().max(2000);
/** Chỉ http(s): link hiện thành thẻ <a>, không nhận javascript: */
const LINK = z.string().trim().max(2000).regex(/^https?:\/\/\S+$/i, "Link phải bắt đầu bằng http:// hoặc https://");
/** Trùng id thì tính một lần */
const PEOPLE = z.array(z.string().min(1).max(100)).max(20);
const REF = z.string().trim().min(1).max(100);

/** Tham số dùng chung cho REST và MCP — tên, giới hạn chỉ viết ở đây */
export const TASK_CREATE = {
  team: z.enum(WORK_TEAMS).describe("OPS điều hành · SALES bán hàng"),
  title: TITLE,
  detail: DETAIL.optional(),
  status: z.enum(WORK_STATUSES).optional().describe("TODO cần làm (mặc định) · DOING đang làm · DONE xong"),
  assigneeIds: PEOPLE.optional().describe("id những người phụ trách, trộn được sales và điều hành; không gửi = sales chính / điều hành phụ trách của booking (Sales tự thêm việc sales thì là của mình), không có ai thì là việc chung của team; [] = chủ ý chưa giao"),
  both: z.boolean().optional().describe("true = việc cần cả hai bên: app giao cho sales chính VÀ điều hành phụ trách của booking. Cần có booking, không gửi cùng assigneeIds"),
  dueDate: DATE.optional().describe("Hạn phải xong (không phải ngày khách đến)"),
  dueTime: TIME.optional().describe("Giờ hạn HH:MM giờ Việt Nam, cần có dueDate"),
  booking: REF.optional().describe("id, số booking (EA26-0142) hoặc code tour"),
  request: REF.optional().describe("id hoặc mã request"),
  link: LINK.optional(),
  externalRef: z.string().trim().min(1).max(200).optional().describe("Mã riêng của bên gọi, không trùng: gửi lại cùng mã thì trả việc đã có, không tạo thêm và không sửa"),
};
/** Sửa: chỉ ô có gửi mới đổi, null = xoá ô */
export const TASK_PATCH = {
  team: TASK_CREATE.team.optional(),
  title: TITLE.optional(),
  detail: DETAIL.nullable().optional(),
  status: z.enum(WORK_STATUSES).optional(),
  assigneeIds: PEOPLE.optional().describe("Thay cả danh sách người phụ trách: gửi đủ người, [] = việc chung của team"),
  dueDate: DATE.nullable().optional(),
  dueTime: TIME.nullable().optional(),
  booking: REF.nullable().optional(),
  request: REF.nullable().optional(),
  link: LINK.nullable().optional(),
};
export const TASK_LIST_MAX = 200;
export const TASK_FILTER = {
  team: z.enum(WORK_TEAMS).optional(),
  status: z.array(z.enum(WORK_STATUSES)).optional().describe("Mặc định mọi trạng thái"),
  assignee: z.string().max(100).optional().describe("id người dùng, me = của mình, none = chưa có người phụ trách"),
  booking: REF.optional().describe("id, số booking hoặc code tour"),
  request: REF.optional().describe("id hoặc mã request"),
  externalRef: z.string().trim().min(1).max(200).optional(),
  dueFrom: DATE.optional(),
  dueTo: DATE.optional(),
  updatedSince: z.string().datetime({ offset: true, message: "Mốc giờ ISO 8601, vd. 2027-01-05T00:00:00Z" }).optional(),
  query: z.string().max(200).optional().describe("Chữ trong tiêu đề / chi tiết"),
  limit: z.number().int().min(1).max(TASK_LIST_MAX).optional().describe("Mặc định 50"),
  offset: z.number().int().min(0).max(100_000).optional().describe("Bỏ qua bao nhiêu dòng đầu (sang trang)"),
};
/** Số việc tạo tối đa mỗi lần gọi */
export const TASK_BATCH_MAX = 100;

const createSchema = z.object(TASK_CREATE).strict();
const patchSchema = z.object(TASK_PATCH).strict();
const filterSchema = z.object(TASK_FILTER).strict();
export type TaskCreate = z.infer<typeof createSchema>;
export type TaskPatch = z.infer<typeof patchSchema>;
export type TaskFilter = z.infer<typeof filterSchema>;
export const taskSchemas = { create: createSchema, patch: patchSchema, filter: filterSchema };

/** Nhóm theo hạn ở trang Công việc. Xếp theo hạn của việc, không theo ngày khách đến: đặt vé cho đoàn nửa năm nữa vẫn có thể là việc hôm nay */
export const TASK_GROUPS = [
  { id: "LATE", label: "Quá hạn" }, { id: "TODAY", label: "Hôm nay" }, { id: "TOMORROW", label: "Ngày mai" }, { id: "SOON", label: "2–3 ngày tới" }, { id: "LATER", label: "Sắp tới" }, { id: "NONE", label: "Không có hạn" },
] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number]["id"];
export const taskGroup = (due: ISODate | undefined, today: ISODate): TaskGroup =>
  !due ? "NONE" : due < today ? "LATE" : due === today ? "TODAY" : due === addDays(today, 1) ? "TOMORROW" : due <= addDays(today, 3) ? "SOON" : "LATER";

/** "05/01 09:30 · quá 2 ngày" */
export function dueText(t: Pick<WorkTask, "dueDate" | "dueTime">, today: ISODate): string {
  if (!t.dueDate) return "";
  const left = diffDays(today, t.dueDate);
  const far = t.dueDate.slice(0, 4) !== today.slice(0, 4);
  return [fmtDate(t.dueDate).slice(0, far ? 10 : 5), t.dueTime].filter(Boolean).join(" ") + (left < 0 ? ` · quá ${-left} ngày` : left > 1 ? ` · còn ${left} ngày` : "");
}

/** Khoá xếp theo hạn: ngày, giờ, rồi thứ tự gửi (`n`); không hạn xuống cuối */
export const taskOrder = (t: Pick<WorkTask, "dueDate" | "dueTime"> & { n?: number }): string => `${t.dueDate ?? "9999-12-31"} ${t.dueTime ?? "99:99"} ${String(t.n ?? 0).padStart(5, "0")}`;
