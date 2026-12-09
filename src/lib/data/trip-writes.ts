import { addDays } from "../domain/dates";
import { mentionedIds } from "../domain/mention";
import type { Booking, ISODate, Lead, User } from "../domain/types";
import { insertRow, updateRow } from "./rows";
import type { Query } from "./sql";

/**
 * Ghi follow-up / ghi chú nội bộ — dùng chung cho giao diện (server action) và AI (MCP), chạy trong transaction `q`.
 * Kiểm quyền do nơi gọi làm (canEditRequest / canSeeTrip).
 */

export async function writeFollowUp(q: Query, user: Pick<User, "id">, r: Pick<Lead, "id" | "status">, v: { date: ISODate; feedback: string; nextFollowUpAt?: ISODate }) {
  await insertRow(q, "follow_up", { requestId: r.id, date: v.date, feedback: v.feedback, byId: user.id });
  await updateRow(q, "request", r.id, {
    status: ["NEW", "CONTACTED", "QUOTED"].includes(r.status) ? "FOLLOW_UP" : undefined,
    nextFollowUpAt: v.nextFollowUpAt ?? addDays(v.date, 3),
  });
}

/** Ghi chú nội bộ (chỉ thêm mới); "@Tên" người trong `audience` → thông báo. Trả về số người được nhắc */
export async function writeInternalNote(
  q: Query,
  user: Pick<User, "id">,
  target: { r?: Pick<Lead, "id">; b?: Pick<Booking, "id"> },
  body: string,
  audience: Pick<User, "id" | "name">[],
): Promise<number> {
  const { r, b } = target;
  const mentions = mentionedIds(body, audience, user.id);
  const noteId = await insertRow(q, "internal_note", b ? { bookingId: b.id, authorId: user.id, body } : { requestId: r!.id, authorId: user.id, body });
  for (const uid of mentions) {
    await insertRow(q, "notification", { userId: uid, actorId: user.id, kind: "MENTION", noteId, requestId: r?.id, bookingId: b?.id });
  }
  return mentions.length;
}
