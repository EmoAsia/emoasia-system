"use server";

import { revalidatePath } from "next/cache";
import { getRequest, impersonatorTag } from "@/lib/data/repo";
import { lockRequest, newBatch, saveState, suggestedNext, undoBatch, writeFollowUp, type StateLog } from "@/lib/data/request-state";
import { updateRow } from "@/lib/data/rows";
import { sql, type Query } from "@/lib/data/sql";
import { todayISO } from "@/lib/domain/dates";
import { LOST_CODES, lostError, type LostCode } from "@/lib/domain/lost";
import { stateAfter } from "@/lib/domain/request-list";
import { FOLLOW_UP_CHANNELS, type FollowUpChannel, type Lead, type User } from "@/lib/domain/types";
import { canEditRequest, canSeeRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

/**
 * Thao tác nhanh trên một hoặc nhiều request (dòng, thanh "Đã chọn", thẻ Board): kiểm quyền từng dòng, cả lô một transaction,
 * trả `batch` để Hoàn tác. Dòng vừa bị đóng / không sửa được thì bỏ qua và báo số.
 */
export interface WorkResult {
  error?: string;
  ok?: boolean;
  batch?: string;
  /** Số request đã làm / bị bỏ qua */
  n?: number;
  skipped?: number;
  /** Ngày hẹn vừa đặt (khi làm 1 request) */
  next?: string;
}

const MAX = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function work(user: User, ids: string[], run: (q: Query, r: Lead, log: StateLog & { userId: string; batch: string }) => Promise<string | boolean>): Promise<WorkResult> {
  const uniq = [...new Set(Array.isArray(ids) ? ids.map(String) : [])];
  if (!uniq.length) return { error: "Chưa chọn request" };
  if (uniq.length > MAX) return { error: `Mỗi lần tối đa ${MAX} request` };
  // Thứ tự khoá cố định: hai người cùng làm hai lô chồng nhau không khoá chéo
  const mine: Lead[] = [];
  for (const id of uniq.sort()) {
    const r = await getRequest(id);
    if (r && canSeeRequest(user, r) && canEditRequest(user, r)) mine.push(r);
  }
  if (!mine.length) return { error: "Bạn không có quyền" };
  const log = { userId: user.id, batch: newBatch(), detail: await impersonatorTag() };
  const done = await (await sql()).tx(async (q) => {
    const out: (string | true)[] = [];
    for (const r of mine) { const x = await run(q, r, log); if (x) out.push(x); }
    return out;
  });
  if (!done.length) return { error: "Request đã đóng" };
  revalidatePath("/", "layout");
  return { ok: true, batch: log.batch, n: done.length, skipped: uniq.length - done.length, next: done.length === 1 && typeof done[0] === "string" ? done[0] : undefined };
}

/** Đã follow-up (chỉ ghi ngày, khách chưa phản hồi). `next` trống = hẹn theo ngày đến của từng khách */
export async function markFollowedUp(ids: string[], v: { next?: string; channel?: FollowUpChannel } = {}): Promise<WorkResult> {
  const user = await requireUser();
  const today = todayISO();
  if (v.next && (!DATE.test(v.next) || v.next < today)) return { error: "Ngày hẹn phải từ hôm nay" };
  const channel = v.channel && FOLLOW_UP_CHANNELS.includes(v.channel) ? v.channel : undefined;
  return work(user, ids, async (q, r, log) => {
    const fu = await writeFollowUp(q, { id: log.userId }, r.id, { date: today, nextFollowUpAt: v.next || undefined, channel }, today, log);
    return fu ? fu.nextFollowUpAt : false;
  });
}

/** Dời hẹn, không ghi thành một lần follow-up. `date` trống = theo ngày đến của từng khách */
export async function rescheduleFollowUp(ids: string[], date?: string): Promise<WorkResult> {
  const user = await requireUser();
  const today = todayISO();
  if (date && (!DATE.test(date) || date < today)) return { error: "Ngày hẹn phải từ hôm nay" };
  return work(user, ids, async (q, r, log) => {
    const cur = await lockRequest(q, r.id);
    if (!cur || cur.state.status === "WON" || cur.state.status === "LOST") return false;
    const next = date || (await suggestedNext(q, r.id, cur, today));
    await saveState(q, r.id, cur.state, { ...cur.state, nextFollowUpAt: next }, "reschedule", log);
    return next;
  });
}

/** Không chốt, cùng một lý do */
export async function closeRequests(ids: string[], v: { lostCode: LostCode; lostReason?: string }): Promise<WorkResult> {
  const user = await requireUser();
  const code = LOST_CODES.includes(v?.lostCode) ? v.lostCode : undefined;
  const note = String(v?.lostReason ?? "").trim().slice(0, 500) || undefined;
  const bad = lostError(code, note);
  if (bad) return { error: Object.values(bad)[0] };
  return work(user, ids, async (q, r, log) => {
    const cur = await lockRequest(q, r.id);
    if (!cur || (cur.booking && cur.booking !== "CANCELLED") || cur.state.status === "WON" || cur.state.status === "LOST") return false;
    await saveState(q, r.id, cur.state, stateAfter(cur.state, "LOST", { lostCode: code, lostReason: note }, todayISO()), "status", log);
    return true;
  });
}

/** Hoàn tác lần bấm vừa rồi của chính mình (đổi trạng thái, follow-up, dời hẹn, đóng — cả lô) */
export async function undoRequestWork(batch: string): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(String(batch))) return { error: "Không hoàn tác được" };
  const r = await (await sql()).tx((q) => undoBatch(q, user, batch));
  revalidatePath("/", "layout");
  if (!r.n) return { error: "Không hoàn tác được: request vừa có thay đổi khác" };
  if (r.n < r.of) return { error: `Hoàn tác được ${r.n} / ${r.of} request, số còn lại vừa có thay đổi khác` };
  return { ok: true };
}

/** Sao ưu tiên */
export async function setRequestPriority(id: string, on: boolean): Promise<{ error?: string; ok?: boolean }> {
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canSeeRequest(user, r) || !canEditRequest(user, r)) return { error: "Bạn không có quyền" };
  await updateRow((await sql()).query, "request", id, { priority: on === true });
  revalidatePath("/", "layout");
  return { ok: true };
}
