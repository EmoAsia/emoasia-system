"use server";

import { revalidatePath } from "next/cache";
import { closeHold, holdRequest, moveHoldDue } from "@/lib/data/booking-hold";
import { PayError, txOrError } from "@/lib/data/pay-guard";
import { audit, getBooking } from "@/lib/data/repo";
import { sql } from "@/lib/data/sql";
import { notifyOps } from "@/lib/data/trip-notify";
import { holdError, isHolding } from "@/lib/domain/booking-state";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import type { ISODate } from "@/lib/domain/types";
import { canEditBookingSales, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import type { FormState } from "./bookings";

const GONE = "Booking không còn giữ chỗ — tải lại trang";

/** Sales phụ trách và quản lý, như Huỷ booking */
async function load(id: string) {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b) || !canEditBookingSales(user, b)) return { user, error: "Bạn không có quyền" };
  return isHolding(b) ? { user, b } : { user, error: GONE };
}

/** Chốt booking đang giữ chỗ dù khách chưa cọc: ngày chốt = hôm nay */
export async function confirmHold(id: string): Promise<FormState> {
  const { user, b, error } = await load(id);
  if (!b) return { error };
  const done = await (await sql()).tx((t) => closeHold(t, b.id, { userId: user.id, date: todayISO() }));
  if (!done) return { error: GONE };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Gia hạn (hoặc rút ngắn) hạn giữ chỗ */
export async function extendHold(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b, error } = await load(id);
  if (!b) return { error };
  const until = String(form.get("holdUntil") ?? "");
  const bad = /^\d{4}-\d{2}-\d{2}$/.test(until) ? holdError(until, todayISO(), b.startDate) : "Chọn ngày";
  if (bad) return { fieldErrors: { holdUntil: bad } };
  const res = await txOrError(await sql(), async (t) => {
    const [now] = await t<{ hold_until: ISODate }>("SELECT hold_until FROM app.booking WHERE id = $1 AND status <> 'CANCELLED' AND hold_until IS NOT NULL FOR UPDATE", [b.id]);
    if (!now) throw new PayError(GONE);
    if (now.hold_until === until) return undefined;
    await t("UPDATE app.booking SET hold_until = $2 WHERE id = $1", [b.id, until]);
    if (b.requestId) await holdRequest(t, b.requestId, until, user.id, now.hold_until);
    await moveHoldDue(t, b.id, now.hold_until, until);
    await notifyOps(t, b, user, `${user.name} ${until > now.hold_until ? "gia hạn" : "rút ngắn"} giữ chỗ tới ${fmtDate(until)}`);
    return now.hold_until;
  });
  if ("error" in res) return { error: res.error };
  if (res.value) await audit(user.id, "booking", b.id, "hold_extend", { from: res.value, to: until });
  revalidatePath("/", "layout");
  return { ok: true };
}
