"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requestOrigin } from "@/lib/auth/origin";
import { emailMentions } from "@/lib/data/mention-email";
import { db } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { tripTarget } from "@/lib/data/trip-target";
import { writeInternalNote } from "@/lib/data/trip-writes";
import { emailConfig } from "@/lib/email/config";
import { deliverEmail } from "@/lib/email/send";
import { emailSendEnabled } from "@/lib/features";
import { impersonation, requireUser } from "@/lib/session";

export type NoteState = { error?: string; ok?: boolean; at?: number; mentioned?: number };

/**
 * Gửi internal note. Chỉ thêm mới — không có hàm sửa/xoá (DB cũng chặn).
 * "@Tên" người xem được chuyến đi → tạo thông báo cho người đó + email từ địa chỉ chung (không gửi khi đăng nhập thay).
 */
export async function addInternalNote(target: { requestId?: string; bookingId?: string }, _: NoteState, form: FormData): Promise<NoteState> {
  const user = await requireUser();
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Nhập nội dung" };
  if (body.length > 5000) return { error: "Tối đa 5000 ký tự" };

  const t = await tripTarget(target);
  if ("error" in t) return t;
  const { r, b } = t;
  if (!t.canOpen(user)) return { error: "Bạn không có quyền" };

  const d = await db();
  const audience = d.users.filter(t.canOpen);
  const s = await sql();
  const { noteId, mentioned } = await s.tx((q) => writeInternalNote(q, user, { r, b }, body, audience));
  if (mentioned.length && emailSendEnabled(d.settings) && !(await impersonation())) {
    const baseUrl = await requestOrigin();
    const to = audience.filter((u) => mentioned.includes(u.id));
    // Gửi sau khi trả kết quả — người viết không phải chờ Gmail
    after(() => emailMentions((fn) => s.tx(fn), { config: () => emailConfig(), deliver: deliverEmail }, { actor: user, to, noteId, body, r, b, settings: d.settings, baseUrl }));
  }
  revalidatePath("/", "layout");
  return { ok: true, at: Date.now(), mentioned: mentioned.length };
}
