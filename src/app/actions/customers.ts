"use server";

import { readNumber } from "@/lib/num-text";
import { fold } from "@/lib/search-text";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-dialog";
import { canSeeCustomer, tripsOfPartner } from "@/lib/data/customers";
import { audit, db } from "@/lib/data/repo";
import { fromRow, insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { MERGE_FIELDS, mergeCustomer, phoneKey, withoutContactConflicts } from "@/lib/domain/customer";
import type { Customer } from "@/lib/domain/types";
import { nationalityField } from "@/lib/nationality-field";
import { canEditCustomer, canMergeCustomers } from "@/lib/rbac";
import { keepNewer, pickOf } from "@/lib/form-merge";
import { requireUser } from "@/lib/session";

const opt = z.string().trim().optional().transform((v) => v || undefined);
const CustomerSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên khách"),
  phone: opt,
  email: opt.refine((v) => !v || /.+@.+\..+/.test(v), "Email không hợp lệ"),
  nationality: nationalityField,
  note: opt.refine((v) => !v || v.length <= 2000, "Ghi chú tối đa 2000 ký tự"),
  /** Không gửi ô này = giữ */
  agency: z.enum(["0", "1"]).optional().transform((v) => (v ? v === "1" : undefined)),
  /** % công ty của đại lý ăn chia; không gửi = giữ */
  sharePct: z.string().optional().transform((v, ctx) => {
    if (v === undefined) return undefined;
    const n = v.trim() ? readNumber(v) : null;
    if (n !== null && !(typeof n === "number" && n > 0 && n <= 100)) { ctx.addIssue({ code: "custom", message: "Từ 1 đến 100" }); return undefined; }
    return n;
  }),
});

const touch = () => revalidatePath("/", "layout");
/** Nội dung hồ sơ để ghi nhật ký (đủ để dựng lại khi cần hoàn tác) */
const keep = (c: Customer) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, nationality: c.nationality, note: c.note, agency: !!c.agency, sharePct: c.sharePct });

/**
 * Sửa hồ sơ khách. SĐT / email đã thuộc khách khác thì không lưu (gộp 2 hồ sơ). Request / booking của khách đang ghi đúng SĐT / email cũ
 * thì đổi theo — sửa số sai ở hồ sơ mà chuyến vẫn giữ số sai thì người liên hệ khách gọi nhầm.
 */
export async function updateCustomer(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  const d = await db();
  const c = d.customers.find((x) => x.id === id);
  if (!c || !canSeeCustomer(user, id, d) || !canEditCustomer(user)) return { error: "Bạn không có quyền sửa hồ sơ khách này" };
  const parsed = CustomerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = parsed.data;
  v.agency ??= !!c.agency;
  const clash = keepNewer(form, CustomerSchema, v, { ...pickOf(c, ["name", "phone", "email", "nationality", "note"]), agency: !!c.agency });
  if (clash) return clash;
  const { conflicts } = withoutContactConflicts({ phone: v.phone, email: v.email }, id, d.customers);
  if (conflicts.length) return { fieldErrors: Object.fromEntries(conflicts.map((x) => [x.field, `Đã thuộc khách ${x.owner}${canMergeCustomers(user) ? " — cùng một người thì gộp hồ sơ" : " — cùng một người thì nhờ Sales Manager gộp hồ sơ"}`])) };
  const sent = c.agency && !v.agency ? tripsOfPartner(d, id).length : 0;
  if (sent) return { fieldErrors: { agency: `Còn ${sent} chuyến ghi đối tác này` } };
  await (await sql()).tx(async (q) => {
    await updateRow(q, "customer", id, { agency: v.agency, sharePct: v.agency ? v.sharePct : null, name: v.name, phone: v.phone ?? null, phoneKey: phoneKey(v.phone) ?? null, email: v.email ?? null, nationality: v.nationality ?? null, note: v.note ?? null });
    for (const f of ["phone", "email"] as const) {
      if (!c[f] || !v[f] || c[f] === v[f]) continue;
      await q(`UPDATE app.booking b SET ${f} = $2 FROM app.request r WHERE r.customer_id = $1::uuid AND b.id = r.booking_id AND b.${f} = $3`, [id, v[f], c[f]]);
      await q(`UPDATE app.request SET ${f} = $2 WHERE customer_id = $1::uuid AND ${f} = $3`, [id, v[f], c[f]]);
    }
  });
  await audit(user.id, "customer", id, "update", { before: keep(c) });
  touch();
  return { ok: true };
}

/** Thêm đại lý (đối tác B2B): khách thường tự có hồ sơ khi tạo request, đại lý thì không */
export async function createAgency(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canEditCustomer(user)) return { error: "Bạn không có quyền thêm đại lý" };
  const parsed = CustomerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const { agency: _a, ...v } = parsed.data;
  const d = await db();
  if (d.customers.some((c) => c.agency && fold(c.name) === fold(v.name))) return { fieldErrors: { name: "Đã có đại lý tên này" } };
  const { conflicts } = withoutContactConflicts({ phone: v.phone, email: v.email }, "", d.customers);
  if (conflicts.length) return { fieldErrors: Object.fromEntries(conflicts.map((x) => [x.field, `Đã thuộc hồ sơ ${x.owner} — mở hồ sơ đó, đổi Loại hồ sơ thành Đại lý`])) };
  const id = await insertRow((await sql()).query, "customer", { ...v, phoneKey: phoneKey(v.phone), agency: true });
  await audit(user.id, "customer", id, "create", { agency: true, name: v.name });
  touch();
  return { ok: true };
}

/**
 * Gộp hồ sơ `dropId` vào `keepId`: mọi chuyến chuyển sang hồ sơ giữ lại, ô nào hai bên khác nhau thì theo lựa chọn ở form (`pick.<ô>` = "drop"),
 * SĐT / email không dùng ghi vào ghi chú. Nhật ký giữ đủ nội dung + danh sách chuyến đã chuyển để hoàn tác được.
 */
export async function mergeCustomers(keepId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!canMergeCustomers(user)) return { error: "Bạn không có quyền gộp hồ sơ khách" };
  const dropId = String(form.get("customerId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(dropId) || dropId === keepId) return { fieldErrors: { customerId: "Chọn hồ sơ trùng" } };
  const useDrop = MERGE_FIELDS.filter((f) => form.get(`pick.${f}`) === "drop");
  const done = await (await sql()).tx(async (q) => {
    const rows = (await q("SELECT id, name, phone, email, nationality, note, agency, share_pct FROM app.customer WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [[keepId, dropId]])).map((r) => fromRow<Customer>(r));
    const a = rows.find((x) => x.id === keepId), b = rows.find((x) => x.id === dropId);
    if (!a || !b) return null;
    const merged = mergeCustomer(a, b, useDrop);
    const moved = await q<{ id: string }>("UPDATE app.request SET customer_id = $1::uuid WHERE customer_id = $2::uuid RETURNING id", [a.id, b.id]);
    // Gộp với hồ sơ Đại lý thì hồ sơ giữ lại là Đại lý, chuyến họ gửi theo sang
    const partner = { requests: (await q<{ id: string }>("UPDATE app.request SET partner_id = $1::uuid WHERE partner_id = $2::uuid RETURNING id", [a.id, b.id])).map((r) => r.id), bookings: (await q<{ id: string }>("UPDATE app.booking SET partner_id = $1::uuid WHERE partner_id = $2::uuid RETURNING id", [a.id, b.id])).map((r) => r.id) };
    await q("DELETE FROM app.customer WHERE id = $1::uuid", [b.id]);
    await updateRow(q, "customer", a.id, { agency: !!a.agency || !!b.agency, sharePct: a.sharePct ?? b.sharePct ?? null, name: merged.name, phone: merged.phone ?? null, phoneKey: phoneKey(merged.phone) ?? null, email: merged.email ?? null, nationality: merged.nationality ?? null, note: merged.note ?? null });
    return { a, b, moved: moved.map((r) => r.id), partner };
  });
  if (!done) return { error: "Hồ sơ vừa bị xoá hoặc gộp — tải lại trang" };
  await audit(user.id, "customer", keepId, "merge", { before: keep(done.a), merged: keep(done.b), requests: done.moved, partner: done.partner });
  touch();
  return { ok: true };
}

/** Xoá hồ sơ khách không còn chuyến nào (tạo nhầm, đã đổi chuyến sang hồ sơ khác) */
export async function deleteCustomer(id: string): Promise<{ ok?: boolean; error?: string }> {
  const user = await requireUser();
  if (!canMergeCustomers(user) || !/^[0-9a-f-]{36}$/i.test(id)) return { error: "Bạn không có quyền xoá hồ sơ khách" };
  const [gone] = await (await sql()).query(
    "DELETE FROM app.customer c WHERE c.id = $1::uuid AND NOT EXISTS (SELECT 1 FROM app.request r WHERE r.customer_id = c.id OR r.partner_id = c.id) AND NOT EXISTS (SELECT 1 FROM app.booking b WHERE b.partner_id = c.id) RETURNING id, name, phone, email, nationality, note, agency",
    [id],
  );
  if (!gone) return { error: "Khách còn chuyến — gộp hồ sơ thay vì xoá" };
  await audit(user.id, "customer", id, "delete", { deleted: keep(fromRow<Customer>(gone)) });
  touch();
  return { ok: true };
}
