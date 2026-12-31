import { newBatch, writeFollowUp } from "../data/request-state";
import { emailMentions, type Mailer } from "../data/mention-email";
import { writeInternalNote, writeNewRequest } from "../data/trip-writes";
import { notifyRequestAssigned, notifySharedCustomer } from "../data/trip-notify";
import { buildTourCode, codeTakenError, salesTag } from "../domain/code";
import { normalizeNationality } from "../domain/countries";
import { openTripSales, resolveCustomer } from "../data/customers";
import type { Query } from "../data/sql";
import type { ISODate, User } from "../domain/types";
import { can, canEditRequest, canOpenTrip, canSeeTrip, isSalesTeam } from "../rbac";
import { bookingUrl, leadUrl } from "../trip-nav";
import { ToolError, bookingByRef, requestByRef, type ToolCtx } from "./tools";

/**
 * Tool ghi của MCP (docs/MCP.md) — làm được đúng như người dùng trên giao diện. Dùng chung hàm ghi với giao diện (trip-writes.ts),
 * kiểm quyền từng request / booking như nút trên giao diện.
 */
export type Tx = <T>(fn: (q: Query) => Promise<T>) => Promise<T>;

const link = (c: ToolCtx, path: string) => c.baseUrl.replace(/\/$/, "") + path;

export interface AddFollowUpArgs {
  requestIdOrCode: string;
  feedback: string;
  /** Ngày follow-up (mặc định hôm nay) */
  date?: ISODate;
  /** Hẹn lần sau (mặc định theo ngày đến của khách — suggestNextDays) */
  nextFollowUpAt?: ISODate;
}

export async function addFollowUp(c: ToolCtx, tx: Tx, a: AddFollowUpArgs) {
  const r = requestByRef(c, a.requestIdOrCode);
  if (!r) throw new ToolError(`Không tìm thấy request "${a.requestIdOrCode}" (hoặc bạn không có quyền xem)`);
  if (!canEditRequest(c.user, r)) throw new ToolError("Bạn không có quyền ghi follow-up cho request này");
  if (r.status === "WON" || r.status === "LOST") throw new ToolError("Request đã đóng (đã chốt / không chốt) — không ghi follow-up được");
  const feedback = a.feedback.trim();
  if (feedback.length < 2) throw new ToolError("Thiếu nội dung feedback của khách");
  const date = a.date ?? c.today;
  if (a.nextFollowUpAt && a.nextFollowUpAt < date) throw new ToolError("Ngày hẹn follow-up lần sau phải sau ngày follow-up");
  const fu = await tx((q) => writeFollowUp(q, c.user, r.id, { date, feedback, nextFollowUpAt: a.nextFollowUpAt }, c.today, { batch: newBatch() }));
  if (!fu) throw new ToolError("Request vừa được đóng (đã chốt / không chốt) — không ghi follow-up được");
  return { ok: true, request: r.code ?? r.id, date, nextFollowUpAt: fu.nextFollowUpAt, url: link(c, leadUrl(r, "follow-up")) };
}

export interface AddNoteArgs {
  requestIdOrCode?: string;
  bookingIdOrCode?: string;
  body: string;
}

export async function addInternalNote(c: ToolCtx, tx: Tx, a: AddNoteArgs, mail?: Mailer) {
  if (!!a.requestIdOrCode === !!a.bookingIdOrCode) throw new ToolError("Chọn đúng 1 trong 2: request hoặc booking");
  const b = a.bookingIdOrCode ? bookingByRef(c, a.bookingIdOrCode) : undefined;
  const r = a.requestIdOrCode ? requestByRef(c, a.requestIdOrCode, (x) => canSeeTrip(c.user, x, c.d.bookings.find((y) => y.id === x.bookingId))) : b?.requestId ? c.d.requests.find((x) => x.id === b.requestId) : undefined;
  const won = !b && r?.bookingId ? c.d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if ((!b && !r) || !canOpenTrip(c.user, r, b, won)) {
    throw new ToolError(`Không tìm thấy "${a.bookingIdOrCode ?? a.requestIdOrCode}" (hoặc bạn không có quyền xem)`);
  }
  const body = a.body.trim();
  if (!body) throw new ToolError("Thiếu nội dung ghi chú");
  const audience = c.d.users.filter((u) => canOpenTrip(u, r, b, won));
  const { noteId, mentioned } = await tx((q) => writeInternalNote(q, c.user, { r, b }, body, audience));
  if (mail && mentioned.length) {
    await emailMentions(tx, mail, { actor: c.user, to: audience.filter((u) => mentioned.includes(u.id)), noteId, body, r, b, settings: c.d.settings, baseUrl: c.baseUrl });
  }
  return { ok: true, mentioned: mentioned.length, url: link(c, b ? bookingUrl(b) : leadUrl(r!)) };
}

export interface CreateRequestArgs {
  customerName: string;
  email?: string;
  phone?: string;
  nationality?: string;
  travelStart?: ISODate;
  travelDateText?: string;
  pax?: number;
  /** Khách nói một khoảng ("4–6 người"): số nhiều nhất */
  paxMax?: number;
  days?: number;
  source?: string;
  refPackage?: string;
  customerNotes?: string;
  /** Sales phụ trách (tên) — chỉ người được giao request; mặc định chính mình */
  salesName?: string;
  /** Code tour tự đặt, khi code app sinh bị trùng */
  code?: string;
}

/** Tạo request mới như form Tạo request (trạng thái Mới; trùng SĐT / email → gắn khách cũ) */
export async function createRequest(c: ToolCtx, tx: Tx, a: CreateRequestArgs) {
  const u = c.user;
  if (!can(u, "request.create")) throw new ToolError("Bạn không có quyền tạo request");
  const customerName = a.customerName.trim();
  if (customerName.length < 2) throw new ToolError("Thiếu tên khách");
  const email = a.email?.trim() || undefined;
  if (email && !/.+@.+\..+/.test(email)) throw new ToolError("Email không hợp lệ");
  const nationality = a.nationality?.trim() ? normalizeNationality(a.nationality) : undefined;
  if (a.nationality?.trim() && !nationality) throw new ToolError(`Không nhận ra quốc tịch "${a.nationality}"`);
  let source: string | undefined;
  if (a.source?.trim()) {
    const list = c.d.settings.requestSources ?? [];
    source = list.find((x) => x.toLowerCase() === a.source!.trim().toLowerCase());
    if (!source) throw new ToolError(`Nguồn "${a.source}" không có trong danh sách: ${list.join(", ")}`);
  }

  let sales: User | undefined;
  if (a.salesName?.trim()) {
    const k = a.salesName.trim().toLowerCase();
    const team = c.d.users.filter((x) => x.active && (x.id === u.id || isSalesTeam(x)));
    const hits = team.filter((x) => x.name.toLowerCase() === k);
    const picked = hits.length ? hits : team.filter((x) => x.name.toLowerCase().includes(k));
    if (picked.length !== 1) throw new ToolError(picked.length ? `Có nhiều người tên "${a.salesName}": ${picked.map((x) => x.name).join(", ")}` : `Không tìm thấy sales "${a.salesName}"`);
    sales = picked[0];
    if (sales.id !== u.id && !can(u, "request.assign")) throw new ToolError("Bạn chỉ tạo được request cho chính mình");
  } else {
    sales = can(u, "request.assign") ? (isSalesTeam(u) ? u : undefined) : u;
  }

  const v = {
    customerName, email, phone: a.phone?.trim() || undefined, nationality, source,
    travelStart: a.travelStart, travelDateText: a.travelDateText?.trim() || undefined, pax: a.pax, paxMax: a.pax && a.paxMax && a.paxMax > a.pax ? a.paxMax : undefined, days: a.days,
    refPackage: a.refPackage?.trim() || undefined, customerNotes: a.customerNotes?.trim() || undefined,
  };
  const code = a.code?.trim() || (sales ? buildTourCode({ start: v.travelStart, tag: salesTag(sales), name: customerName }) : undefined);
  const taken = codeTakenError(c.d, code);
  if (taken) throw new ToolError(`${taken} — gửi lại kèm code khác, vd. thêm họ của khách`);
  let customer: string | undefined;
  const id = await tx(async (q) => {
    // Trùng SĐT / email: gắn khách cũ, trả tên khách đó để AI báo lại người dùng
    const cus = await resolveCustomer(q, c.d.customers, { name: customerName, phone: v.phone, email: v.email, nationality }, { confirmed: true });
    if (cus.matched) customer = cus.name;
    const rid = await writeNewRequest(q, v, { customerId: cus.id, salesId: sales?.id, code, today: c.today });
    await notifyRequestAssigned(q, u, sales?.id, { id: rid, customerName, code }, " mới");
    await notifySharedCustomer(q, u, sales?.id, { id: rid, customerName }, openTripSales(c.d, cus.id, c.today));
    return rid;
  });
  return { ok: true, requestId: id, code: code ?? null, sales: sales?.name ?? null, returningCustomer: !!customer, customer, url: link(c, leadUrl({ id })) };
}
