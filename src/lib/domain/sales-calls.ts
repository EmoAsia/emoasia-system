import { diffDays } from "./dates";
import type { Task, TaskKind } from "../today";
import type { ISODate } from "./types";

/** Việc phải liên hệ khách của sales (khối "Khách cần liên hệ" ở Dashboard), theo thứ tự ưu tiên */
const ORDER: TaskKind[] = ["confirmed", "new_lead", "hold", "payment", "follow_up"];
export const isCallTask = (t: Pick<Task, "kind">) => ORDER.includes(t.kind);

/**
 * Khách đã xác nhận → request mới → giữ chỗ hết hạn → thu tiền → follow-up. Trong từng loại, việc gần hôm nay nhất lên trước:
 * follow-up hẹn hôm nay trước, khách trễ vài ngày trước khách đã trễ vài tháng (tồn cũ không che việc của hôm nay).
 */
export function salesCalls(tasks: Task[], today: ISODate): Task[] {
  // Việc chưa tới hạn (đợt thu còn vài ngày) đứng sau việc đã đến hạn
  const far = (t: Task) => { const n = t.due ? diffDays(today, t.due) : 0; return n > 0 ? 100_000 + n : -n; };
  return tasks.filter(isCallTask).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || far(a) - far(b) || a.title.localeCompare(b.title, "vi"));
}
