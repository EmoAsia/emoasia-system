import { writeFollowUp, writeInternalNote } from "../data/trip-writes";
import type { Query } from "../data/sql";
import type { ISODate } from "../domain/types";
import { canEditRequest, canSeeRequest, canSeeTrip } from "../rbac";
import { bookingUrl, leadUrl } from "../trip-nav";
import { ToolError, need, type ToolCtx } from "./tools";

/**
 * Tool ghi của MCP (docs/MCP.md) — chỉ khi Quản trị cấp nhóm ghi cho vai trò. Dùng chung hàm ghi với giao diện (trip-writes.ts),
 * kiểm quyền từng request / booking như nút trên giao diện.
 */
export type Tx = <T>(fn: (q: Query) => Promise<T>) => Promise<T>;

const find = <T extends { id: string; code?: string }>(xs: T[], key: string) => {
  const k = key.trim().toLowerCase();
  return xs.find((x) => x.id === key.trim()) ?? xs.find((x) => x.code?.toLowerCase() === k);
};
const link = (c: ToolCtx, path: string) => c.baseUrl.replace(/\/$/, "") + path;

export interface AddFollowUpArgs {
  requestIdOrCode: string;
  feedback: string;
  /** Ngày follow-up (mặc định hôm nay) */
  date?: ISODate;
  /** Hẹn lần sau (mặc định date + 3 ngày) */
  nextFollowUpAt?: ISODate;
}

export async function addFollowUp(c: ToolCtx, tx: Tx, a: AddFollowUpArgs) {
  need(c, "followup_write");
  const r = find(c.d.requests, a.requestIdOrCode);
  if (!r || !canSeeRequest(c.user, r)) throw new ToolError(`Không tìm thấy request "${a.requestIdOrCode}" (hoặc bạn không có quyền xem)`);
  if (!canEditRequest(c.user, r)) throw new ToolError("Bạn không có quyền ghi follow-up cho request này");
  const feedback = a.feedback.trim();
  if (feedback.length < 2) throw new ToolError("Thiếu nội dung feedback của khách");
  const date = a.date ?? c.today;
  if (a.nextFollowUpAt && a.nextFollowUpAt < date) throw new ToolError("Ngày hẹn follow-up lần sau phải sau ngày follow-up");
  await tx((q) => writeFollowUp(q, c.user, r, { date, feedback, nextFollowUpAt: a.nextFollowUpAt }));
  return { ok: true, request: r.code ?? r.id, date, url: link(c, leadUrl(r, "follow-up")) };
}

export interface AddNoteArgs {
  requestIdOrCode?: string;
  bookingIdOrCode?: string;
  body: string;
}

export async function addInternalNote(c: ToolCtx, tx: Tx, a: AddNoteArgs) {
  need(c, "note_write");
  if (!!a.requestIdOrCode === !!a.bookingIdOrCode) throw new ToolError("Chọn đúng 1 trong 2: request hoặc booking");
  const b = a.bookingIdOrCode ? find(c.d.bookings, a.bookingIdOrCode) : undefined;
  const r = a.requestIdOrCode ? find(c.d.requests, a.requestIdOrCode) : b?.requestId ? c.d.requests.find((x) => x.id === b.requestId) : undefined;
  if ((a.bookingIdOrCode && !b) || (a.requestIdOrCode && !r) || !canSeeTrip(c.user, r, b)) {
    throw new ToolError(`Không tìm thấy "${a.bookingIdOrCode ?? a.requestIdOrCode}" (hoặc bạn không có quyền xem)`);
  }
  const body = a.body.trim();
  if (!body) throw new ToolError("Thiếu nội dung ghi chú");
  const audience = c.d.users.filter((u) => u.active && canSeeTrip(u, r, b));
  const mentioned = await tx((q) => writeInternalNote(q, c.user, { r, b }, body, audience));
  return { ok: true, mentioned, url: link(c, b ? bookingUrl(b) : leadUrl(r!)) };
}
