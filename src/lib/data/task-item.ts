import type { Booking, Lead, User } from "../domain/types";
import type { WorkTask } from "../domain/work-task";
import { canDeleteTask, canSeeBooking, canSeeRequest, canSeeTask } from "../rbac";
import { bookingUrl, leadUrl } from "../trip-nav";

/** Một dòng việc gửi xuống màn: kèm tên người, chuyến (chỉ khi người xem mở được) */
export interface TaskItem extends Pick<WorkTask, "id" | "team" | "title" | "detail" | "status" | "dueDate" | "dueTime" | "link" | "doneAt"> {
  assignees: { id: string; name: string }[];
  doneBy?: string;
  trip?: { id: string; kind: "booking" | "request"; name: string; ref: string; start?: string; href: string };
  /** false = việc của người khác trong booking mình cùng phụ trách: chỉ xem */
  canEdit: boolean;
  canDelete: boolean;
  /** Thứ tự server trả (hạn, giờ, lúc tạo) */
  n?: number;
}

export function taskItem(c: { user: User; d: { users: User[]; bookings: Booking[]; requests: Lead[] } }, t: WorkTask, withTrip = true): TaskItem {
  const name = (id?: string) => (id ? c.d.users.find((u) => u.id === id)?.name : undefined);
  const b = withTrip && t.bookingId ? c.d.bookings.find((x) => x.id === t.bookingId) : undefined;
  const r = withTrip && !b && t.requestId ? c.d.requests.find((x) => x.id === t.requestId) : undefined;
  return {
    id: t.id, team: t.team, title: t.title, detail: t.detail, status: t.status, dueDate: t.dueDate, dueTime: t.dueTime, link: t.link, doneAt: t.doneAt,
    assignees: t.assigneeIds.map((id) => ({ id, name: name(id) ?? "?" })).sort((a, b) => a.name.localeCompare(b.name, "vi")), doneBy: name(t.doneBy), canEdit: canSeeTask(c.user, t), canDelete: canDeleteTask(c.user, t),
    trip: b && canSeeBooking(c.user, b) ? { id: b.id, kind: "booking", name: b.customerName, ref: b.code || b.bookingNo, start: b.startDate, href: bookingUrl(b) }
      : r && canSeeRequest(c.user, r) ? { id: r.id, kind: "request", name: r.customerName, ref: r.code ?? "Request", start: r.travelStart, href: leadUrl(r) } : undefined,
  };
}
