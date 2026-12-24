import { addDays, todayISO } from "../domain/dates";
import { phoneKey } from "../domain/customer";
import { mentionedIds } from "../domain/mention";
import type { Booking, FollowUpChannel, ISODate, Lead, User } from "../domain/types";
import { insertRow, updateRow } from "./rows";
import type { Query } from "./sql";

/**
 * Tạo request / ghi follow-up / ghi chú nội bộ — dùng chung cho giao diện (server action) và AI (MCP), chạy trong transaction `q`.
 * Kiểm quyền do nơi gọi làm (canEditRequest / canSeeTrip).
 */

export async function writeFollowUp(
  q: Query,
  user: Pick<User, "id">,
  r: Pick<Lead, "id" | "status">,
  v: { date: ISODate; feedback: string; nextFollowUpAt?: ISODate; channel?: FollowUpChannel; noReply?: boolean },
  today: ISODate = todayISO(),
) {
  await insertRow(q, "follow_up", { requestId: r.id, date: v.date, feedback: v.feedback, byId: user.id, channel: v.channel, noReply: v.noReply ?? false });
  await updateRow(q, "request", r.id, {
    status: ["NEW", "CONTACTED", "QUOTED"].includes(r.status) ? "FOLLOW_UP" : undefined,
    // Ghi bù cho ngày đã qua: hẹn lần sau vẫn tính từ hôm nay (không hẹn vào quá khứ)
    nextFollowUpAt: v.nextFollowUpAt ?? addDays(v.date > today ? v.date : today, 3),
  });
}

/** Ghi chú nội bộ (chỉ thêm mới); "@Tên" người trong `audience` → thông báo. Trả về số người được nhắc */
export async function writeInternalNote(
  q: Query,
  user: Pick<User, "id">,
  target: { r?: Pick<Lead, "id">; b?: Pick<Booking, "id"> },
  body: string,
  audience: Pick<User, "id" | "name">[],
): Promise<number> {
  const { r, b } = target;
  const mentions = mentionedIds(body, audience, user.id);
  const noteId = await insertRow(q, "internal_note", b ? { bookingId: b.id, authorId: user.id, body } : { requestId: r!.id, authorId: user.id, body });
  for (const uid of mentions) {
    await insertRow(q, "notification", { userId: uid, actorId: user.id, kind: "MENTION", noteId, requestId: r?.id, bookingId: b?.id });
  }
  return mentions.length;
}

export interface NewRequestInput {
  customerName: string;
  email?: string;
  phone?: string;
  nationality?: string;
  refPackage?: string;
  tourProductId?: string;
  travelDateText?: string;
  travelStart?: ISODate;
  pax?: number;
  days?: number;
  source?: string;
  customerNotes?: string;
  receivedAt?: ISODate;
  /** Ads ID quảng cáo Facebook khách bấm để nhắn */
  adId?: string;
}

/**
 * Tạo request mới (trạng thái Mới) — dùng chung cho form Tạo request và AI (MCP). Gắn khách cũ nếu `customerId`
 * (trùng SĐT / email — `findCustomer`), không thì tạo khách mới. Kiểm quyền / chọn sales / mã do nơi gọi làm.
 */
export async function writeNewRequest(
  q: Query,
  v: NewRequestInput,
  o: { customerId?: string; salesId?: string; code?: string; today: ISODate; legacySource?: string },
): Promise<string> {
  const customerId =
    o.customerId ?? (await insertRow(q, "customer", { name: v.customerName, email: v.email, phone: v.phone, phoneKey: phoneKey(v.phone), nationality: v.nationality }));
  // Quốc tịch lưu ở hồ sơ khách (không ghi vào request)
  const { nationality: _n, ...fields } = v;
  return insertRow(q, "request", {
    ...fields,
    customerId,
    salesId: o.salesId,
    code: o.code,
    receivedAt: v.receivedAt ?? o.today,
    status: "NEW",
    legacySource: o.legacySource ?? "2026",
  });
}
