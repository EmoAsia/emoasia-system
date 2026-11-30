"use server";

import { revalidatePath } from "next/cache";
import { getBooking, getRequest } from "@/lib/data/repo";
import { insertRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { canSeeBooking, canSeeRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export type NoteState = { error?: string; ok?: boolean; at?: number };

/** Gửi internal note. Chỉ thêm mới — không có hàm sửa/xoá (DB cũng chặn). */
export async function addInternalNote(target: { requestId?: string; bookingId?: string }, _: NoteState, form: FormData): Promise<NoteState> {
  const user = await requireUser();
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Nhập nội dung" };
  if (body.length > 5000) return { error: "Tối đa 5000 ký tự" };

  if (target.bookingId) {
    const b = await getBooking(target.bookingId);
    if (!b || !canSeeBooking(user, b)) return { error: "Bạn không có quyền" };
    await insertRow((await sql()).query, "internal_note", { bookingId: b.id, authorId: user.id, body });
    revalidatePath(`/bookings/${b.id}`);
    revalidatePath(`/bookings/${b.id}/ops`);
    if (b.requestId) revalidatePath(`/requests/${b.requestId}`);
  } else if (target.requestId) {
    const r = await getRequest(target.requestId);
    if (!r || !canSeeRequest(user, r)) return { error: "Bạn không có quyền" };
    await insertRow((await sql()).query, "internal_note", { requestId: r.id, authorId: user.id, body });
    revalidatePath(`/requests/${r.id}`);
    if (r.bookingId) revalidatePath(`/bookings/${r.bookingId}`);
  } else {
    return { error: "Thiếu đối tượng" };
  }
  return { ok: true, at: Date.now() };
}
