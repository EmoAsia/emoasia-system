"use server";

import { revalidatePath } from "next/cache";
import { db, getBooking, getRequest } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { mentionedIds } from "@/lib/domain/mention";
import { canSeeTrip } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type NoteState = { error?: string; ok?: boolean; at?: number; mentioned?: number };

/**
 * Gửi internal note. Chỉ thêm mới — không có hàm sửa/xoá (DB cũng chặn).
 * "@Tên" người xem được chuyến đi → tạo thông báo cho người đó.
 */
export async function addInternalNote(target: { requestId?: string; bookingId?: string }, _: NoteState, form: FormData): Promise<NoteState> {
  const user = await requireUser();
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Nhập nội dung" };
  if (body.length > 5000) return { error: "Tối đa 5000 ký tự" };

  const b = target.bookingId ? await getBooking(target.bookingId) : undefined;
  const r = target.requestId ? await getRequest(target.requestId) : b?.requestId ? await getRequest(b.requestId) : undefined;
  if (!b && !r) return { error: "Thiếu đối tượng" };
  if (!canSeeTrip(user, r, b)) return { error: "Bạn không có quyền" };

  const d = await db();
  const audience = d.users.filter((u) => canSeeTrip(u, r, b));
  const mentions = mentionedIds(body, audience, user.id);

  const s = await sql();
  await s.tx(async (q) => {
    const noteId = await insertRow(q, "internal_note", b ? { bookingId: b.id, authorId: user.id, body } : { requestId: r!.id, authorId: user.id, body });
    for (const uid of mentions) {
      await insertRow(q, "notification", { userId: uid, actorId: user.id, kind: "MENTION", noteId, requestId: r?.id, bookingId: b?.id });
    }
  });
  revalidatePath("/", "layout");
  return { ok: true, at: Date.now(), mentioned: mentions.length };
}
