import { randomUUID } from "node:crypto";
import { hasQuote, stateAfterFollowUp, type RequestState } from "../domain/request-list";
import type { FollowUpChannel, ID, ISODate, User } from "../domain/types";
import { todayISO } from "../domain/dates";
import { approxTravel, noReplyStreak, suggestNextDate } from "../domain/follow-up";
import { insertRow, updateRow } from "./rows";
import type { Query } from "./sql";

/**
 * Mọi thay đổi trạng thái / lịch hẹn của request đi qua đây: khoá dòng, ghi, lưu trọn bản trước + bản sau vào nhật ký
 * kèm mã lô (`batch`) — một lần bấm có thể gồm nhiều request, Hoàn tác trả lại đúng cả lô.
 */

/** Ai làm + mã lô; `detail` thêm vào nhật ký (đăng nhập thay…) */
export interface StateLog {
  /** Trống = khách tự bấm trên link công khai */
  userId?: ID;
  batch?: string;
  detail?: Record<string, unknown>;
}
export const newBatch = () => randomUUID();

const KEYS = ["status", "quoteSentAt", "nextFollowUpAt", "lostCode", "lostReason", "lostAt"] as const satisfies readonly (keyof RequestState)[];
const sameState = (a: RequestState, b: RequestState) => KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));

export interface LockedRequest {
  state: RequestState;
  bookingId: string | null;
  /** Booking của request: đang giữ chỗ · đã chốt · đã huỷ */
  booking: "HOLD" | "SALE" | "CANCELLED" | null;
  travelStart: ISODate | null;
  travelDateText: string | null;
}

export async function lockRequest(q: Query, id: ID): Promise<LockedRequest | undefined> {
  const [r] = await q<Record<string, string | null>>(
    `SELECT status, quote_sent_at, next_follow_up_at, lost_code, lost_reason, lost_at, booking_id, travel_start, travel_date_text,
            (SELECT CASE WHEN b.status = 'CANCELLED' THEN 'CANCELLED' WHEN b.hold_until IS NOT NULL THEN 'HOLD' ELSE 'SALE' END FROM app.booking b WHERE b.id = r.booking_id) AS booking
       FROM app.request r WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (!r) return undefined;
  return {
    state: { status: r.status, quoteSentAt: r.quote_sent_at, nextFollowUpAt: r.next_follow_up_at, lostCode: r.lost_code, lostReason: r.lost_reason, lostAt: r.lost_at } as RequestState,
    bookingId: r.booking_id, booking: r.booking as LockedRequest["booking"], travelStart: r.travel_start, travelDateText: r.travel_date_text,
  };
}

/** `action`: status (đổi trạng thái) · follow_up (ghi follow-up) · reschedule (dời hẹn) */
export async function saveState(q: Query, id: ID, before: RequestState, after: RequestState, action: "status" | "follow_up" | "reschedule", log: StateLog, extra: Record<string, unknown> = {}) {
  await updateRow(q, "request", id, { ...after });
  await insertRow(q, "audit_log", {
    userId: log.userId, entity: "request", entityId: id, action,
    detail: { from: before.status, to: after.status, before, after, batch: log.batch, ...extra, ...log.detail },
  });
}

/** Ngày hẹn gợi ý theo ngày đến + số lần khách im lặng (`now` = lần đang ghi) */
export async function suggestedNext(q: Query, requestId: ID, r: LockedRequest, today: ISODate, now?: { feedback: string; noReply?: boolean }): Promise<ISODate> {
  const past = await q<{ feedback: string; no_reply: boolean }>("SELECT feedback, no_reply FROM app.follow_up WHERE request_id = $1 ORDER BY date, created_at", [requestId]);
  const streak = noReplyStreak([...past.map((f) => ({ feedback: f.feedback, noReply: f.no_reply })), ...(now ? [now] : [])]);
  return suggestNextDate({ quoted: hasQuote(r.state), streak, travel: approxTravel({ travelStart: r.travelStart ?? undefined, travelDateText: r.travelDateText ?? undefined }, today), today });
}

/** Ghi 1 lần follow-up + hẹn lần sau (không hẹn → gợi ý theo ngày đến). Trả null khi request đã đóng (người khác vừa đóng) */
export async function writeFollowUp(
  q: Query,
  user: Pick<User, "id">,
  requestId: ID,
  v: { date: ISODate; feedback?: string; nextFollowUpAt?: ISODate; channel?: FollowUpChannel; noReply?: boolean },
  today: ISODate = todayISO(),
  log: Omit<StateLog, "userId"> = {},
): Promise<{ id: ID; state: RequestState; nextFollowUpAt: ISODate } | null> {
  const r = await lockRequest(q, requestId);
  if (!r || r.state.status === "WON" || r.state.status === "LOST") return null;
  // Ghi bù cho ngày đã qua: hẹn lần sau vẫn tính từ hôm nay (không hẹn vào quá khứ)
  const next = v.nextFollowUpAt ?? (await suggestedNext(q, requestId, r, v.date > today ? v.date : today, { feedback: v.feedback ?? "", noReply: v.noReply }));
  const id = await insertRow(q, "follow_up", { requestId, date: v.date, feedback: v.feedback?.trim() ?? "", byId: user.id, channel: v.channel, noReply: v.noReply ?? false });
  const after = stateAfterFollowUp(r.state, next);
  await saveState(q, requestId, r.state, after, "follow_up", { ...log, userId: user.id }, { followUpId: id });
  return { id, state: after, nextFollowUpAt: next };
}

interface LoggedChange { id: ID; entity_id: ID; detail: { before?: RequestState; after?: RequestState; followUpId?: ID } }

/** Trả request về trước thao tác đã ghi — chỉ khi từ đó tới giờ chưa ai đổi gì thêm */
async function revert(q: Query, user: Pick<User, "id">, x: LoggedChange, dropFollowUp: boolean): Promise<boolean> {
  const { before, after, followUpId } = x.detail;
  const cur = await lockRequest(q, x.entity_id);
  if (!before || !after || !cur || !sameState(cur.state, after)) return false;
  if (followUpId && dropFollowUp) {
    const gone = await q("DELETE FROM app.follow_up WHERE id = $1 RETURNING id", [followUpId]);
    if (!gone.length) return false;
  }
  await updateRow(q, "request", x.entity_id, { ...before });
  await insertRow(q, "audit_log", { userId: user.id, entity: "request", entityId: x.entity_id, action: "undo", detail: { from: after.status, to: before.status, of: x.id } });
  return true;
}

/** Hoàn tác 1 lần bấm của chính mình (cả lô). Trả số request trả lại được / tổng số trong lô */
export async function undoBatch(q: Query, user: Pick<User, "id">, batch: string): Promise<{ n: number; of: number }> {
  const rows = await q<LoggedChange>(
    `SELECT id, entity_id, detail FROM app.audit_log
      WHERE entity = 'request' AND detail->>'batch' = $1 AND user_id = $2 AND created_at > now() - interval '1 day'
        AND NOT EXISTS (SELECT 1 FROM app.audit_log u WHERE u.entity = 'request' AND u.entity_id = audit_log.entity_id AND u.action = 'undo' AND u.detail->>'of' = audit_log.id::text)
      ORDER BY entity_id`,
    [batch, user.id],
  );
  let n = 0;
  for (const x of rows) if (await revert(q, user, x, true)) n++;
  return { n, of: rows.length };
}

/** Xoá 1 lần follow-up ghi nhầm: trạng thái + lịch hẹn về như trước lần đó (nếu sau đó chưa đổi gì) */
export async function deleteFollowUpEntry(q: Query, user: Pick<User, "id">, f: { id: ID; requestId: ID }) {
  const [x] = await q<LoggedChange>(
    "SELECT id, entity_id, detail FROM app.audit_log WHERE entity = 'request' AND entity_id = $1 AND action = 'follow_up' AND detail->>'followUpId' = $2 LIMIT 1",
    [f.requestId, f.id],
  );
  const restored = x ? await revert(q, user, x, false) : false;
  await q("DELETE FROM app.follow_up WHERE id = $1", [f.id]);
  return restored;
}
