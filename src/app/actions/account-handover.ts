"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit, db } from "@/lib/data/repo";
import { insertRow, updateRow } from "@/lib/data/rows";
import { sql } from "@/lib/data/sql";
import { isRetiredEmail, retiredEmail, seatWork } from "@/lib/domain/account-handover";
import { periodsToRates, ratePeriods } from "@/lib/domain/commission";
import { todayISO } from "@/lib/domain/dates";
import { isAdmin, isSalesTeam } from "@/lib/rbac";
import { forbidWhileImpersonating, requireUser } from "@/lib/session";
import type { ActionState as FormState } from "@/components/action-dialog";

const opt = z.string().trim().optional().transform((v) => v || undefined);
const Schema = z.object({
  /** Email lúc mở form — chặn làm hai lần từ form cũ */
  email: z.string().trim().toLowerCase(),
  oldCode: opt,
  newName: z.string().trim().min(2, "Nhập tên người mới"),
  nickname: opt,
  whatsapp: opt,
  /** "" = để lại, "new" = người mới, còn lại = id người nhận */
  requestsTo: opt,
  moveStaff: z.string().optional(),
});

/**
 * Email công ty (sales4@…) chuyển cho người khác: tài khoản cũ nhường email + mã, bị khoá, giữ nguyên lịch sử và hoa hồng;
 * tạo tài khoản MỚI giữ email + mã đó. Không bao giờ sửa tên tài khoản cũ thành người mới.
 */
export async function handOverEmail(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser();
  if (!isAdmin(me)) return { error: "Chỉ Quản trị được đổi người giữ email" };
  const blocked = await forbidWhileImpersonating();
  if (blocked) return { error: blocked };
  const parsed = Schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = parsed.data;
  const d = await db();
  const old = d.users.find((u) => u.id === userId);
  if (!old) return { error: "Không tìm thấy người dùng" };
  if (old.id === me.id) return { error: "Không thể tự nhường email của mình" };
  if (old.role === "ADMIN") return { error: "Tài khoản Quản trị — đổi vai trò trước rồi mới đổi người giữ email" };
  if (isRetiredEmail(old.email) || old.email.toLowerCase() !== v.email) return { error: "Email này vừa được chuyển cho người khác — tải lại trang" };
  if (old.salesCode) {
    const k = v.oldCode?.toLowerCase();
    if (!k) return { fieldErrors: { oldCode: "Nhập mã mới cho người cũ" } };
    if (d.users.some((u) => u.salesCode?.toLowerCase() === k || u.email.toLowerCase() === k)) return { fieldErrors: { oldCode: "Mã này đang có người dùng" } };
  }
  const to = v.requestsTo && v.requestsTo !== "new" ? d.users.find((u) => u.id === v.requestsTo) : undefined;
  if (v.requestsTo && v.requestsTo !== "new" && (!to || to.id === old.id || !isSalesTeam(to))) return { fieldErrors: { requestsTo: "Người này không thuộc team Sales" } };
  if (v.requestsTo === "new" && !isSalesTeam({ ...old, active: true })) return { fieldErrors: { requestsTo: "Tài khoản này không thuộc team Sales" } };

  const parked = retiredEmail(old.salesCode ? v.oldCode! : "", old.email, new Set(d.users.map((u) => u.email.toLowerCase())));
  // Mức gần nhất của người cũ, không kèm mốc ngày: người cũ đã đặt Đến ngày (nghỉ việc) thì người mới không bị 0%
  const last = ratePeriods(old).at(-1), rates = periodsToRates(last ? [{ ...last, from: undefined, to: undefined }] : []);
  const res = await (await sql()).tx(async (q) => {
    const [cur] = await q<{ email: string }>("SELECT lower(email) AS email FROM app.app_user WHERE id = $1 FOR UPDATE", [old.id]);
    if (cur?.email !== v.email) return null;
    await updateRow(q, "app_user", old.id, { email: parked, active: false, ...(old.salesCode ? { salesCode: v.oldCode } : {}) });
    await q("DELETE FROM app.session WHERE user_id = $1", [old.id]);
    await q("UPDATE app.api_token SET revoked_at = now(), revoked_by_id = $2, refresh_hash = NULL WHERE user_id = $1 AND revoked_at IS NULL", [old.id, me.id]);
    // Mật khẩu, WhatsApp, kết nối AI là của người cũ → không chép
    const newId = await insertRow(q, "app_user", {
      name: v.newName, nickname: v.nickname, email: old.email, role: old.role, teams: old.teams ?? [], salesCode: old.salesCode, codeTag: old.codeTag, whatsapp: v.whatsapp,
      ...rates, rateHistory: JSON.stringify(rates.rateHistory), kpiTarget: old.kpiTarget, loginMethods: old.loginMethods, active: true,
    });
    const staff = v.moveStaff ? await q<{ id: string }>("UPDATE app.pancake_staff SET user_id = $2, updated_at = now() WHERE user_id = $1 RETURNING id", [old.id, newId]) : [];
    const target = v.requestsTo === "new" ? newId : to?.id;
    const moved = target
      ? await q<{ id: string }>("UPDATE app.request SET sales_id = $2 WHERE sales_id = $1 AND booking_id IS NULL AND status NOT IN ('WON', 'LOST') RETURNING id", [old.id, target])
      : [];
    // Một tin cho cả loạt, không phải mỗi request một tin
    if (moved.length && to && to.id !== me.id)
      await insertRow(q, "notification", { userId: to.id, actorId: me.id, kind: "LEAD_ASSIGNED", requestId: moved[0].id, text: `${me.name} giao bạn ${moved.length} request đang mở của ${old.name}` });
    return { newId, target, requestIds: moved.map((r) => r.id), staffIds: staff.map((s) => s.id) };
  });
  if (!res) return { error: "Email này vừa được chuyển cho người khác — tải lại trang" };
  await audit(me.id, "app_user", old.id, "email_handover", {
    email: [old.email, parked], salesCode: [old.salesCode ?? null, v.oldCode ?? null], wasActive: old.active,
    newUserId: res.newId, requestsTo: res.target ?? null, requestIds: res.requestIds, staffIds: res.staffIds,
  });
  revalidatePath("/", "layout");

  const w = seatWork(old.id, d, todayISO());
  const left = [!res.target && w.requests && `${w.requests} request đang mở`, w.sales && `${w.sales} booking chưa kết thúc`, w.ops && `${w.ops} tour đang điều hành`].filter(Boolean).join(", ");
  const notice = [
    left && `${old.name} còn ${left} — cần người theo tiếp`,
    old.loginMethods.includes("password") && `Tạo mật khẩu tạm cho ${v.newName} nếu đăng nhập bằng mật khẩu`,
  ].filter(Boolean).join(". ");
  return { ok: true, notice: notice || undefined };
}
