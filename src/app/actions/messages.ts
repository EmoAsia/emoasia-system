"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { recordInvoicesInMessage } from "@/lib/data/invoice-doc";
import { recordMessage } from "@/lib/data/message-log";
import { tripTarget } from "@/lib/data/trip-target";
import type { DocMode } from "@/lib/domain/invoice";
import { canManageTemplates, canMessageCustomer } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { unknownVars } from "@/lib/domain/message";
import type { ActionState } from "@/components/action-dialog";

/**
 * Ghi lại tin đã gửi khách (khi người dùng bấm mở WhatsApp / email / sao chép).
 * Request đang "Mới" → tự chuyển "Đã liên hệ".
 */
export async function logMessage(input: { requestId?: string; bookingId?: string; templateId?: string; channel: "WHATSAPP" | "EMAIL" | "COPY"; body: string; docMode?: DocMode }) {
  const user = await requireUser();
  const body = input.body.trim().slice(0, 10_000);
  if (!body) return { error: "Tin trống" };
  if (!["WHATSAPP", "EMAIL", "COPY"].includes(input.channel)) return { error: "Kênh không hợp lệ" };
  const t = await tripTarget(input);
  if ("error" in t) return t;
  const { r, b } = t;
  if (!canMessageCustomer(user) || !t.canOpen(user)) return { error: "Bạn không có quyền" };
  const tpl = input.templateId ? (await db()).messageTemplates.find((t) => t.id === input.templateId) : undefined;

  const s = await sql();
  await s.tx((q) => recordMessage(q, user, r, b, { templateId: tpl?.id, channel: input.channel, body }));
  if (b) await recordInvoicesInMessage(user, b, body, input.docMode);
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
  const wrong = { subject: unknownVars(p.data.subject), body: unknownVars(p.data.body) };
  if (wrong.subject.length || wrong.body.length)
    return { fieldErrors: Object.fromEntries(Object.entries(wrong).filter(([, x]) => x.length).map(([k, x]) => [k, `Không có biến ${x.map((n) => `{{${n}}}`).join(", ")}`])) };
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
