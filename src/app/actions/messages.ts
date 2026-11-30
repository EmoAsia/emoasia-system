"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db, getBooking, getRequest } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { canManageTemplates, canSeeTrip } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { ActionState } from "@/components/action-dialog";

/**
 * Ghi lại tin đã gửi khách (khi người dùng bấm mở WhatsApp / email / sao chép).
 * Request đang "Mới" → tự chuyển "Đã liên hệ".
 */
export async function logMessage(input: { requestId?: string; bookingId?: string; templateId?: string; channel: "WHATSAPP" | "EMAIL" | "COPY"; body: string }) {
  const user = await requireUser();
  const body = input.body.trim().slice(0, 10_000);
  if (!body) return { error: "Tin trống" };
  if (!["WHATSAPP", "EMAIL", "COPY"].includes(input.channel)) return { error: "Kênh không hợp lệ" };
  const b = input.bookingId ? await getBooking(input.bookingId) : undefined;
  const r = input.requestId ? await getRequest(input.requestId) : b?.requestId ? await getRequest(b.requestId) : undefined;
  if (!r && !b) return { error: "Thiếu đối tượng" };
  if (!canSeeTrip(user, r, b)) return { error: "Bạn không có quyền" };
  const tpl = input.templateId ? (await db()).messageTemplates.find((t) => t.id === input.templateId) : undefined;

  const s = await sql();
  await s.tx(async (q) => {
    await insertRow(q, "message_log", { requestId: r?.id, bookingId: b?.id, userId: user.id, templateId: tpl?.id, channel: input.channel, body });
    if (r && r.status === "NEW" && !b) {
      await updateRow(q, "request", r.id, { status: "CONTACTED" });
      await insertRow(q, "audit_log", { userId: user.id, entity: "request", entityId: r.id, action: "status", detail: { from: "NEW", to: "CONTACTED", auto: true } });
    }
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

const TemplateSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên mẫu").max(100),
  stage: z.enum(["", "LEAD", "QUOTE", "WON", "OPS", "TRAVELING", "DONE"]),
  subject: z.string().trim().max(200),
  body: z.string().trim().min(1, "Nhập nội dung").max(10_000),
  sort: z.coerce.number().int().min(0).max(9999),
  active: z.enum(["on"]).optional(),
});

export async function saveTemplate(id: string | undefined, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canManageTemplates(user)) return { error: "Bạn không có quyền" };
  const p = TemplateSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { fieldErrors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = { name: p.data.name, stage: p.data.stage || null, subject: p.data.subject || null, body: p.data.body, sort: p.data.sort, active: p.data.active === "on" };
  const q = (await sql()).query;
  if (id) {
    if (!(await db()).messageTemplates.some((t) => t.id === id)) return { error: "Không tìm thấy mẫu" };
    await updateRow(q, "message_template", id, v);
    await audit(user.id, "message_template", id, "update", { name: v.name });
  } else {
    const nid = await insertRow(q, "message_template", v);
    await audit(user.id, "message_template", nid, "create", { name: v.name });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
