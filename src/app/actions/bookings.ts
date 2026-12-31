"use server";

import { channelFields, partnerSellField, readChannel } from "@/lib/channel-field";
import { SALE_FIELDS, closedAtError, fxDriftText, isHolding, saleLock } from "@/lib/domain/booking-state";
import { bookingCodeError, codeEq } from "@/lib/domain/code";
import { stripThousands } from "@/lib/domain/money-text";
import { notifyUnverifiedPay, unverifiedBankSuppliers } from "@/lib/data/supplier-pay-guard";
import { nationalityField } from "@/lib/nationality-field";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sendFormVersion } from "@/lib/data/booking-form";
import { mainQuoteServices } from "@/lib/data/quote-copy";
import { assignGuideOf, moveGuideAssignment, type GuideRow } from "@/lib/data/guide-assign";
import { applyTripChange, previewTripChange } from "@/lib/data/trip-change";
import { impactText, tripDatesError, untold, type ImpactLine, type TripImpact } from "@/lib/domain/trip-change";
import { resolvePayee, samePayee, stillOperating } from "@/lib/data/ops-sheet";
import { IMPORT_COST_DESCRIPTION, guideIdOf, isImportCostLine, missingPayee, needsSupplier } from "@/lib/domain/suppliers";
import { describeBookingChanges } from "@/lib/domain/resources";
import { saleChange } from "@/lib/booking-money";
import { dropFromRequests, payRequestsData } from "@/lib/data/payment-requests";
import { requestedByService } from "@/lib/domain/payment-request";
import { audit, computeView, db, dbWithCatalog, getBooking, withQuotes } from "@/lib/data/repo";
import { fromRow, insertRow, nullify, updateRow } from "@/lib/data/rows";
import { recordTxn, sentBefore } from "@/lib/data/fin-txn";
import { claimForOnlyInvoice } from "@/lib/data/customer-pay";
import { fundError } from "@/lib/data/funds";
import { confirmed, customerPayWarning, txnMoney } from "@/lib/domain/pay-check";
import { rowsOf } from "@/lib/data/core-cache";
import { cancelServiceTx } from "@/lib/data/ops-cancel";
import { assertPayable, guardedServiceUpdate, lockServices, PayError, servicePaid, servicesWithMoney, txOrError } from "@/lib/data/pay-guard";
import { sql } from "@/lib/data/sql";
import { conflictNotice } from "@/lib/data/customers";
import { tripProfilePatch } from "@/lib/domain/customer";
import { addDays, diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { BOOKING_CURRENCIES } from "@/lib/domain/types";
import { canCompleteOps } from "@/lib/domain/finance";
import { closeSnapshotOf, commissionSnapshotOf, isSettled } from "@/lib/domain/finance/settle";
import { assertTourMoney } from "@/lib/data/tour-settle";
import {
  PAYMENT_KINDS, SERVICE_CATEGORIES, SERVICE_STATUSES, type Booking, type OpsService, type Traveller, type User, VAT_OPTIONS, VISA_STATUSES,
} from "@/lib/domain/types";
import {
  can, canChangeCode, canEditBookingSales, canEditClosedAt, canEditOps, canEditTravellers, canManageFinance, canRecordPayment, canSeeBooking,
  canOperateBooking, canWriteOpsLog, isOpsTeam, isSalesTeam,
  canReassignBookingSales,
} from "@/lib/rbac";
import { notifyAllBooked, notifyFinance, notifyManagers, notifyOps, notifySales, sendNotice } from "@/lib/data/trip-notify";
import { allServicesBooked, describeGuestInfoChanges, hotelNights, hotelRooms, reconfirmReset, timeText } from "@/lib/domain/ops";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { samePerson } from "@/lib/domain/traveller-paste";
import { birthdayNotice, tripBirthdays } from "@/lib/domain/birthday";
import { citiesData } from "@/lib/data/cities";
import { keepNewer, pickOf } from "@/lib/form-merge";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; notice?: string; noticeHref?: string };

const opt = z.string().trim().optional().transform((v) => (v ? v : undefined));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày");
const optDate = z.string().trim().optional().transform((v) => (v ? v : undefined)).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Ngày không hợp lệ");
/** Giờ gõ tự do ("8h30", "830", "14:00") → "HH:MM" */
const optTime = z.string().trim().optional().transform((v, ctx) => {
  const t = timeText(v);
  if (t === null) ctx.addIssue({ code: "custom", message: "Giờ dạng 08:30" });
  return t ?? undefined;
});
const money = z.preprocess(stripThousands, z.coerce.number({ invalid_type_error: "Nhập số" }).min(0, "Không âm"));

function fe(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

function touch(_id: string) {
  revalidatePath("/", "layout");
}

async function load(id: string): Promise<{ user: User; b?: Booking }> {
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) return { user };
  return { user, b };
}

async function q() {
  return (await sql()).query;
}

// ---------------- Booking (phần bán) ----------------

const BookingSchema = z
  .object({
    code: z.string().trim().min(5, "Nhập code"),
    customerName: z.string().trim().min(2, "Nhập tên khách"),
    phone: opt,
    email: opt,
    nationality: nationalityField,
    startDate: date,
    endDate: date,
    closedAt: date,
    adults: z.coerce.number().int().min(1),
    children: z.coerce.number().int().min(0),
    /** Không gửi (kết nối AI) = giữ */
    infants: z.preprocess((x) => (x === "" || x == null ? undefined : x), z.coerce.number().int().min(0).optional()),
    landTourVN: money,
    landTourIntl: money,
    airfare: money,
    currency: z.enum(BOOKING_CURRENCIES).optional(),
    fxRate: z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập tỷ giá" }).positive("Tỷ giá phải lớn hơn 0").optional()),
    /** Chuyển sales chính — chỉ người chia sales; không gửi lên = giữ */
    salesId: opt,
    supportSalesId: opt,
    ...channelFields,
    partnerSell: partnerSellField,
    note: opt,
    /** Hộp thoại hỏi khi đổi ngày đến: 1 = dời dịch vụ, chương trình theo; 0 = giữ ngày. Không gửi = tự suy (shiftDelta) */
    shift: z.enum(["1", "0"]).optional().transform((v) => (v ? v === "1" : undefined)),
  });

/** Phần giá của form (ô trống / sai để nguyên giá cũ — chỉ dùng cho xem trước) */
const PreviewSchema = BookingSchema.pick({ startDate: true, endDate: true, adults: true, children: true, landTourVN: true, landTourIntl: true, airfare: true, currency: true, fxRate: true, shift: true });

export interface ChangePreview {
  lines: ImpactLine[];
  /** Đổi ngày đến: hỏi dời dịch vụ + chương trình (`shift`) hay giữ ngày */
  shift?: boolean;
}
const previewOf = (i: TripImpact): ChangePreview => ({ lines: impactText(i), shift: i.askShift ? i.delta !== 0 : undefined });

/** Hậu quả của những gì đang nhập ở form Sửa booking (chưa lưu) */
export async function previewBookingChange(id: string, form: FormData): Promise<ChangePreview | null> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return null;
  const p = PreviewSchema.safeParse(Object.fromEntries(form));
  if (!p.success || tripDatesError(p.data, todayISO(), b)) return null;
  const { shift, currency = b.currency ?? "VND", fxRate, ...v } = p.data;
  return previewOf(await previewTripChange(await q(), b, { ...v, currency, fxRate: currency === "USD" ? fxRate ?? b.fxRate : 1 }, { shift, cat: await dbWithCatalog() }));
}

type Edit = Omit<z.infer<typeof BookingSchema>, "email" | "phone" | "shift"> & { email?: string; phone?: string };
const EDIT_KEYS = Object.keys(BookingSchema.omit({ shift: true }).shape) as (keyof Edit)[];
const EDIT_LABEL: Partial<Record<keyof Edit, string>> = { landTourVN: "Land tour VN", landTourIntl: "Land tour nước ngoài", airfare: "Vé máy bay", currency: "Tiền tệ", fxRate: "Tỷ giá", startDate: "Ngày đến", endDate: "Ngày về", salesId: "Sales chính", channel: "Kênh bán", partnerId: "Đối tác", partnerSell: "Giá bán cho khách" };
/** Các ô phải đi cùng nhau: người khác đổi một ô trong nhóm thì ô mình đang sửa cũng không còn đúng nghĩa (vd. đổi VND → USD) */
const EDIT_GROUPS: (keyof Edit)[][] = [["currency", "fxRate", "landTourVN", "landTourIntl", "airfare"], ["startDate", "endDate"], ["channel", "partnerId"]];
const sameVal = (x: unknown, y: unknown) => String(x ?? "") === String(y ?? "");
const editOf = (b: Booking): Edit => ({ ...Object.fromEntries(EDIT_KEYS.map((k) => [k, b[k as keyof Booking]])), infants: b.infants ?? 0, currency: b.currency ?? "VND", fxRate: b.currency === "USD" ? b.fxRate : 1 }) as Edit;

/**
 * Form mở từ trước rồi mới lưu (`was` = giá trị lúc mở): ô người dùng không đổi lấy theo bản mới nhất, ô mình đổi mà người khác
 * cũng vừa đổi → báo lỗi ở ô đó, không đè. Sửa `v` tại chỗ.
 */
function mergeEdit(v: Edit, was: Partial<Edit>, cur: Edit): Record<string, string> {
  const errors: Record<string, string> = {};
  const seen = (k: keyof Edit) => k in was;
  const theirs = (k: keyof Edit) => seen(k) && !sameVal(cur[k], was[k]);
  const mine = EDIT_KEYS.filter((k) => !seen(k) || !sameVal(v[k], was[k]));
  for (const k of mine) {
    const hit = [k, ...(EDIT_GROUPS.find((g) => g.includes(k)) ?? [])].find((x) => theirs(x) && !(x === k && sameVal(cur[k], v[k])));
    if (hit) errors[k] = `${EDIT_LABEL[hit] ?? "Ô này"} vừa được người khác đổi${hit === "salesId" ? "" : ` thành ${cur[hit] ?? "trống"}`} — đóng và mở lại form`;
  }
  Object.assign(v, Object.fromEntries(EDIT_KEYS.filter((k) => !mine.includes(k)).map((k) => [k, cur[k]])));
  return errors;
}

export async function updateBooking(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền sửa booking này" };
  const parsed = BookingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const { shift, ...v }: Edit & { shift?: boolean } = parsed.data;
  // Tiền tệ giá bán: không gửi lên → giữ như cũ; VND → tỷ giá 1
  v.currency = v.currency ?? b.currency ?? "VND";
  v.fxRate = v.currency === "USD" ? v.fxRate ?? (b.currency === "USD" ? b.fxRate : undefined) : 1;
  if (v.currency === "USD" && !v.fxRate) return { fieldErrors: { fxRate: "Nhập tỷ giá" } };
  const cur = editOf(b);
  v.salesId ??= b.salesId;
  v.infants ??= b.infants ?? 0;
  if (form.has("channel")) {
    const ch = readChannel(v, (await db()).customers);
    if ("error" in ch) return { fieldErrors: { partnerId: ch.error } };
    Object.assign(v, { partnerId: undefined, ...ch });
  } else Object.assign(v, { channel: b.channel ?? "B2C", partnerId: b.partnerId });
  // Giá bán cho khách của đại lý ăn chia: DB tính lại giá booking; form không có ô này thì giữ
  if (!form.has("partnerSell")) v.partnerSell = b.partnerSell;
  if (form.has("was")) {
    const clash = mergeEdit(v, JSON.parse(String(form.get("was"))) as Partial<Edit>, cur);
    if (Object.keys(clash).length) return { fieldErrors: clash };
  }
  const changedKeys = EDIT_KEYS.filter((k) => !sameVal(v[k], cur[k]));
  const badDates = tripDatesError(v, todayISO(), b);
  if (badDates) return { fieldErrors: badDates };
  // Tour đã hoàn tất (lợi nhuận, hoa hồng đã chốt) / booking đã huỷ: ngày, số khách, giá khoá với mọi vai trò
  const lock = saleLock(b);
  const frozen = lock ? SALE_FIELDS.filter((k) => changedKeys.includes(k)) : [];
  if (frozen.length) return { fieldErrors: Object.fromEntries(frozen.map((k) => [k, lock!])) };
  const badDate = changedKeys.includes("closedAt") ? closedAtError(v.closedAt, todayISO(), can(user, "booking.edit_any")) : undefined;
  // Đã gửi điều hành: sales vẫn sửa được khách, ngày, số khách, giá bán (điều hành được báo); ngày chốt quyết định tháng KPI nên khoá
  if (changedKeys.includes("closedAt") && !canEditClosedAt(user, b)) return { fieldErrors: { closedAt: "Đã khoá sau khi gửi điều hành — nhờ Quản lý sửa" } };
  if (badDate) return { fieldErrors: { closedAt: badDate } };
  // Đổi tiền tệ mà con số giữ nguyên (1.000 USD thành 1.000 đồng): form tự quy đổi, tới đây là nhập sai
  const PRICES = ["landTourVN", "landTourIntl", "airfare"] as const;
  const kept = PRICES.find((k) => b[k] > 0);
  if (kept && v.currency !== cur.currency && PRICES.every((k) => sameVal(v[k], cur[k]))) return { fieldErrors: { [kept]: `Đổi sang ${v.currency} nhưng giá vẫn là số cũ — nhập lại giá` } };
  if (v.code !== b.code) {
    if (!canChangeCode(user, b)) return { fieldErrors: { code: "Code đã khoá sau khi gửi điều hành" } };
    // Sau khi gửi điều hành chỉ đổi qua "Đổi code" ở Phiếu điều tour (có báo sales / nhắc NCC)
    if (b.opsStatus !== "NOT_SENT") return { fieldErrors: { code: "Đã gửi điều hành — đổi code ở Phiếu điều tour" } };
    const taken = codeEq(v.code, b.code) ? undefined : bookingCodeError(await db(), v.code, { bookingId: b.id, requestId: b.requestId });
    if (taken) return { fieldErrors: { code: taken } };
  }
  // Hoa hồng đã chốt lúc hoàn tất tour: đổi sales hỗ trợ sẽ chuyển / xoá phần đã chốt của người cũ
  const mainId = v.salesId ?? b.salesId;
  if (mainId !== b.salesId) {
    if (!canReassignBookingSales(user)) return { fieldErrors: { salesId: "Chỉ người chia sales được chuyển sales chính" } };
    if (b.opsStatus === "COMPLETED" || b.commissionSnapshot) return { fieldErrors: { salesId: "Hoa hồng đã chốt — mở lại tour trước khi chuyển sales" } };
    const to = (await db()).users.find((u) => u.id === mainId);
    if (!to || !isSalesTeam(to)) return { fieldErrors: { salesId: "Người này không thuộc team Sales" } };
  }
  if (b.opsStatus === "COMPLETED" && (v.supportSalesId && v.supportSalesId !== b.salesId ? v.supportSalesId : undefined) !== (b.supportSalesId || undefined))
    return { fieldErrors: { supportSalesId: "Tour đã hoàn tất, hoa hồng đã chốt — mở lại tour trước khi đổi sales hỗ trợ" } };
  if (v.supportSalesId && v.supportSalesId !== b.salesId && v.supportSalesId !== b.supportSalesId) {
    const sp = (await db()).users.find((u) => u.id === v.supportSalesId);
    if (!sp || !isSalesTeam(sp)) return { fieldErrors: { supportSalesId: "Người này không thuộc team Sales" } };
  }
  const patch = nullify({ ...v, supportSalesId: v.supportSalesId && v.supportSalesId !== mainId ? v.supportSalesId : undefined }, ["phone", "email", "nationality", "supportSalesId", "partnerId", "partnerSell", "note"]);
  // Hồ sơ khách (qua request của booking): SĐT / email / quốc tịch như sửa request; tên chỉ điền khi hồ sơ trống
  const d = await dbWithCatalog();
  const customerId = b.requestId ? d.requests.find((x) => x.id === b.requestId)?.customerId : undefined;
  const cus = customerId ? d.customers.find((c) => c.id === customerId) : undefined;
  const { patch: cusPatch, conflicts } = cus
    ? tripProfilePatch(cus, { name: v.customerName, phone: v.phone, email: v.email, nationality: v.nationality }, d.customers)
    : { patch: {}, conflicts: [] };
  // Request gốc hiện cùng SĐT / email với booking (ô xoá trắng thì không xoá ở request)
  const contact = Object.fromEntries((["phone", "email"] as const).filter((k) => v[k] && v[k] !== b[k]).map((k) => [k, v[k]]));
  let impact!: TripImpact;
  const res = await txOrError(await sql(), async (tq) => {
    // Hai người bấm Lưu cùng lúc: các kiểm tra ở trên dựa trên bản đã đọc, bản đó vừa đổi thì không ghi (số ngày dời cũng tính từ bản đó)
    const [row] = await tq("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
    const now = row && fromRow<Booking>(row);
    if (!now || now.status !== b.status || now.opsStatus !== b.opsStatus || EDIT_KEYS.some((k) => !sameVal(editOf(now)[k], cur[k]))) throw new PayError("Booking vừa được người khác sửa — đóng và mở lại form");
    impact = await applyTripChange(tq, b, v, { shift, cat: d });
    await updateRow(tq, "booking", b.id, patch);
    // Giữ chỗ: request còn đang theo nên chuyển sales thì request đi cùng
    const req = { ...contact, ...(isHolding(now) && mainId !== b.salesId ? { salesId: mainId } : {}), ...(changedKeys.some((k) => k === "channel" || k === "partnerId") ? { channel: v.channel, partnerId: v.partnerId ?? null } : {}) };
    if (b.requestId && Object.keys(req).length) await updateRow(tq, "request", b.requestId, req);
    if (cus && Object.keys(cusPatch).length) await updateRow(tq, "customer", cus.id, cusPatch);
    if (mainId !== b.salesId) {
      await sendNotice(tq, b, user.id, [mainId], `${user.name} chuyển booking ${v.code} (${v.customerName}) cho bạn phụ trách`, "BOOKING_CHANGED");
      // Người cũ không còn mở được booking → link về request
      await sendNotice(tq, b.requestId ? { ...b, id: null as unknown as string } : b, user.id, [b.salesId], `${user.name} chuyển booking ${v.code} (${v.customerName}) sang sales khác`, "BOOKING_CHANGED");
    }
    // Thêm / đổi sales hỗ trợ → báo người mới
    const sup = patch.supportSalesId as string | null | undefined;
    if (sup && sup !== b.supportSalesId) await sendNotice(tq, b, user.id, [sup], `${user.name} thêm bạn làm sales hỗ trợ booking ${v.code}`, "BOOKING_CHANGED");
  });
  if ("error" in res) return { error: res.error };
  const lines = impactText(impact);
  const changed = Object.fromEntries(
    Object.entries(v).filter(([k, val]) => (b as unknown as Record<string, unknown>)[k] !== val).map(([k, val]) => [k, [(b as unknown as Record<string, unknown>)[k] ?? null, val ?? null]]),
  );
  await audit(user.id, "booking", b.id, "update", changed);
  // Đã gửi điều hành: báo người phụ trách (hoặc mọi điều hành nếu chưa phân công) phần thay đổi ảnh hưởng điều tour
  const diff = describeBookingChanges(b as unknown as Record<string, unknown>, v as unknown as Record<string, unknown>);
  const sale = saleChange(b, { ...b, ...v });
  if (sale) diff.unshift(sale);
  if (v.code !== b.code) diff.unshift(`Code ${b.code} → ${v.code}`);
  const say = (xs: ImpactLine[]) => [`${user.name} sửa booking: ${diff.join(" · ")}`, ...xs.map((x) => x.text)].join(". ");
  if (diff.length) await notifyOps(await q(), b, user, say(lines.filter((x) => !x.sales)));
  // Người khác (quản lý) đổi ngày / số khách: sales phụ trách phải biết để báo khách
  if (impact.datesChanged || impact.paxTo !== undefined) await notifySales(await q(), { ...b, salesId: mainId }, user, say(lines));
  touch(b.id);
  const drift = changedKeys.includes("fxRate") && v.currency === "USD" ? fxDriftText(v.fxRate, d.settings.usdRate) : undefined;
  const clash = conflictNotice(user, d, conflicts);
  return { ok: true, notice: [clash.notice, ...untold(lines, form.get("told")), drift].filter(Boolean).join(". ") || undefined, noticeHref: clash.noticeHref };
}

/** Sales gửi điều hành → khoá code (D11, mục 5.1); bắt buộc chọn 1 người team Ops phụ trách và báo cho người đó */
export async function sendToOps(id: string, ownerId: string): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canEditBookingSales(user, b)) return { error: "Bạn không có quyền" };
  if (b.status === "CANCELLED") return { error: "Booking đã huỷ" };
  if (b.opsStatus !== "NOT_SENT") return { error: "Booking đã gửi điều hành" };
  const d = await dbWithCatalog();
  const owner = d.users.find((u) => u.id === ownerId);
  if (!owner || !isOpsTeam(owner)) return { error: "Chọn 1 người trong team Ops" };
  const fill = mainQuoteServices(await withQuotes(d, [b.acceptedQuoteId]), b, await citiesData());
  const sent = await txOrError(await sql(), async (t) => {
    const [x] = await t<{ ops_status: string; status: string }>("SELECT ops_status, status FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
    if (x?.ops_status !== "NOT_SENT" || x.status === "CANCELLED") throw new PayError("Booking vừa được người khác gửi hoặc huỷ, tải lại trang");
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", sentToOpsAt: todayISO(), opsOwnerId: owner.id });
    // D24: Booking form v1 — điều hành làm theo bản đã gửi
    await sendFormVersion(t, b.id, user.id, fill);
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Sales gửi điều hành (${user.name}) · phụ trách: ${owner.name}${isHolding(b) ? ` · giữ chỗ tới ${fmtDate(b.holdUntil)}` : ""}`, byId: user.id });
    if (owner.id !== user.id) {
      await insertRow(t, "notification", {
        userId: owner.id, actorId: user.id, kind: "OPS_ASSIGNED", bookingId: b.id, requestId: b.requestId,
        text: `Booking mới gửi điều hành: ${b.code} — ${b.customerName}, đến ${b.startDate.split("-").reverse().join("/")}${isHolding(b) ? `, giữ chỗ tới ${fmtDate(b.holdUntil)}` : ""} (từ ${user.name})${birthdayNotice(d.travellers.filter((x) => x.bookingId === b.id), b)}`,
      });
    }
  });
  if ("error" in sent) return { error: sent.error };
  await audit(user.id, "booking", b.id, "send_to_ops", { owner: owner.name });
  touch(b.id);
  return { ok: true };
}

const PaymentSchema = z.object({
  date,
  currency: z.enum(["VND", "USD"]),
  originalAmount: z.preprocess(stripThousands, z.coerce.number().positive("Nhập số tiền")),
  fxRate: z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập tỷ giá" }).positive("Tỷ giá phải lớn hơn 0").optional()),
  method: opt,
  // Hoàn tiền là tiền ra, đi đường riêng: refundCustomer (actions/refunds.ts)
  kind: z.enum(["DEPOSIT", "BALANCE"]),
  note: opt,
  invoiceId: z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined),
  /** Quỹ nhận tiền, hoặc `guide:<id>` = guide thu hộ (tiền ở guide tới khi quyết toán) */
  accountId: z.string().trim().optional().transform((v) => v || undefined),
  /** Đã xem cảnh báo trùng / số lạ, vẫn ghi */
  confirm: z.string().optional(),
  /** Mã của lần mở form (sentBefore): bấm Lưu lại sau khi mất mạng không ghi hai lần */
  opId: z.string().uuid().optional().catch(undefined),
});

const fundId = z.string().uuid().optional().or(z.literal("")).transform((v) => v || undefined);

/** D10: nhập số tiền khách thực trả */
export async function addPayment(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(id);
  if (!b || !canRecordPayment(user, b)) return { error: "Bạn không có quyền ghi thanh toán" };
  const parsed = PaymentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const v = parsed.data;
  const d = await db();
  const fx = v.currency === "USD" ? v.fxRate || (b.currency === "USD" ? b.fxRate : undefined) || d.settings.usdRate : 1;
  const confirmNeeded = !canManageFinance(user);
  if (v.date > todayISO()) return { fieldErrors: { date: "Ngày trả không sau hôm nay" } };
  if (v.invoiceId && !d.customerInvoices.some((x) => x.id === v.invoiceId && x.bookingId === b.id && x.status !== "VOID")) return { error: "Invoice không còn hiệu lực — tải lại trang" };
  const guideId = guideIdOf(v.accountId);
  const guide = guideId ? d.resources.find((x) => x.id === guideId && x.kind === "GUIDE") : undefined;
  if (guideId && !guide) return { fieldErrors: { accountId: "Chọn lại guide thu hộ" } };
  // Sales biết phương thức, không biết tiền vào quỹ nào: Kế toán chọn quỹ lúc xác nhận
  const accountId = confirmNeeded || guide ? undefined : v.accountId;
  const noFund = confirmNeeded || guide ? undefined : fundError(d, accountId);
  if (noFund) return { fieldErrors: { accountId: noFund } };
  const txn = {
    kind: "CUSTOMER_IN" as const,
    date: v.date,
    amount: Math.round(v.originalAmount * fx),
    currency: v.currency,
    originalAmount: v.currency === "USD" ? v.originalAmount : undefined,
    fxRate: v.currency === "USD" ? fx : undefined,
  };
  const sent = sentBefore(d.finTxns, v.opId, { ...txn, bookingId: b.id });
  if (sent) return sent;
  const odd = customerPayWarning(txn, rowsOf(d.finTxns, "bookingId", b.id).filter((x) => !x.voidedAt), computeView(d, b).finance);
  if (odd && !confirmed(v.confirm, odd)) return { fieldErrors: { confirm: odd } };
  const res = await txOrError(await sql(), async (t) => {
    await recordTxn(t, {
      ...txn,
      id: v.opId,
      bookingId: b.id,
      method: v.method,
      payKind: v.kind,
      note: v.note,
      invoiceId: v.invoiceId,
      accountId,
      resourceId: guide?.id,
      createdById: user.id,
      // D26: sales ghi tiền khách → chờ Kế toán xác nhận tiền về; Kế toán / Quản lý ghi → tính ngay
      ...(confirmNeeded ? { needsConfirm: true } : { confirmedAt: new Date().toISOString(), confirmedById: user.id }),
    });
    await claimForOnlyInvoice(t, b.id);
    if (confirmNeeded) await notifyFinance(t, b, user, `${user.name} báo khách trả ${txnMoney(txn)}${guide ? `, guide ${guide.name} thu hộ` : ""} (${b.bookingNo}) — chờ xác nhận tiền về`);
  });
  if ("error" in res) return { error: res.error };
  await audit(user.id, "payment", b.id, "create", { amount: v.originalAmount, currency: v.currency, kind: v.kind });
  touch(b.id);
  return { ok: true };
}

// ---------------- Phiếu điều tour ----------------

const ServiceSchema = z.object({
  category: z.enum(SERVICE_CATEGORIES),
  description: z.string().trim().min(1, "Nhập nội dung"),
  supplierName: opt,
  region: opt,
  date: optDate,
  checkOut: optDate,
  startTime: optTime,
  detail: opt,
  status: z.enum(SERVICE_STATUSES),
  bookingRef: opt,
  contactInfo: opt,
  driverInfo: opt,
  unitPrice: money,
  quantity: z.coerce.number().min(0).max(100_000).default(1),
  /** Khách sạn trên form: số phòng — app nhân số đêm (check-in → check-out); có `units` thì bỏ qua `quantity` */
  units: z.preprocess((v) => (v === "" || v === undefined ? undefined : String(v).replace(",", ".")), z.coerce.number({ message: "Nhập số phòng" }).positive("Nhập số phòng").max(1000).optional()),
  selfBooked: z.literal("on").optional().transform((v) => v === "on"),
  vat: z.union([z.literal(""), z.enum(VAT_OPTIONS)]).optional().transform((v) => (v ? v : undefined)),
  note: opt,
  productId: z.string().trim().optional().transform((v) => v || null),
  supplierId: z.string().trim().optional().transform((v) => v || null),
  holdUntil: optDate,
  depositDue: optDate,
}).superRefine((v, ctx) => {
  if (v.date && v.checkOut && v.checkOut <= v.date) ctx.addIssue({ code: "custom", path: ["checkOut"], message: "Check-out phải sau check-in" });
  if (v.category !== "HOTEL" || v.units === undefined) return;
  if (v.date && !v.checkOut) ctx.addIssue({ code: "custom", path: ["checkOut"], message: "Nhập check-out để tính số đêm" });
  if (!v.date && v.checkOut) ctx.addIssue({ code: "custom", path: ["date"], message: "Nhập check-in để tính số đêm" });
});

type OpsCat = Awaited<ReturnType<typeof dbWithCatalog>>;
/** Vùng (thành phố) tự suy: thành phố của dịch vụ danh mục, không có thì của NCC khách sạn */
async function regionFor(cat: OpsCat, v: { productId?: string | null; supplierId?: string | null; category: string }): Promise<string | undefined> {
  const ids = cat.products.find((x) => x.id === v.productId)?.cityIds;
  const cityId = ids?.length === 1 ? ids[0] : v.category === "HOTEL" ? cat.suppliers.find((x) => x.id === v.supplierId)?.cityId : undefined;
  return cityId ? (await citiesData()).find((c) => c.id === cityId)?.nameVi : undefined;
}

function opsGuard(user: User, b?: Booking): string | null {
  if (!b) return "Không tìm thấy booking";
  if (!canOperateBooking(user, b)) return "Chỉ điều hành phụ trách được sửa phiếu điều tour";
  if (b.opsStatus === "NOT_SENT") return "Sales chưa gửi booking cho điều hành";
  if (b.opsStatus === "COMPLETED") return "Tour đã hoàn tất — điều hành phụ trách / Quản lý mở lại nếu cần sửa";
  return null;
}

/** Dòng đã trả / đang đề nghị trả tiền thì không chuyển sang khách tự đặt (đại lý trả) được */
async function selfBookedBlock(serviceId: string, to = "khách tự đặt"): Promise<string | null> {
  const paid = (await db()).supplierPayments.filter((p) => p.opsServiceId === serviceId).reduce((t, p) => t + p.amount, 0);
  if (paid > 0.5) return `Đã trả tiền NCC cho dịch vụ này — không chuyển sang ${to} được`;
  const pr = await payRequestsData();
  return (requestedByService(pr.requests, pr.lines).get(serviceId) ?? 0) > 0 ? "Đang đề nghị thanh toán dịch vụ này — rút đề nghị trước" : null;
}

export async function saveService(bookingId: string, serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const parsed = ServiceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const cat = await dbWithCatalog();
  if (parsed.data.productId && !cat.products.some((x) => x.id === parsed.data.productId)) parsed.data.productId = null;
  // NCC (D22): chọn từ danh sách → tên lưu theo hồ sơ; cần NCC khi gửi yêu cầu / giữ chỗ / xác nhận
  const oldSv = serviceId ? cat.services.find((x) => x.id === serviceId) : undefined;
  const clash = oldSv && keepNewer(form, ServiceSchema, parsed.data, {
    ...pickOf(oldSv, ["description", "date", "checkOut", "startTime", "detail", "contactInfo", "driverInfo", "vat", "note", "depositDue"]),
    unitPrice: Math.round(oldSv.unitPrice), ...(form.has("units") ? { units: hotelRooms(oldSv)?.rooms } : { quantity: oldSv.quantity }),
  });
  if (clash) return clash;
  const { units, ...rest } = parsed.data;
  // Trang mở từ sáng, NCC xác nhận sau đó: ô người dùng không sửa thì giữ giá trị mới trong DB, không ghi đè bằng bản cũ
  if (oldSv) {
    const was = (k: string) => (form.has(`${k}Was`) ? String(form.get(`${k}Was`) ?? "") : undefined);
    if (was("status") !== undefined && was("status") !== oldSv.status) {
      if (rest.status !== was("status")) return { error: `NCC vừa trả lời (${SERVICE_STATUS_LABEL[oldSv.status]}), tải lại trang rồi sửa` };
      rest.status = oldSv.status;
    }
    if (was("bookingRef") !== undefined && was("bookingRef") === (rest.bookingRef ?? "")) rest.bookingRef = oldSv.bookingRef;
    if (was("holdUntil") !== undefined && was("holdUntil") === (rest.holdUntil ?? "")) rest.holdUntil = oldSv.holdUntil;
  }
  // Form không gửi cờ khách tự đặt (AI, bản cũ) → giữ như đang có
  if (!form.has("selfBookedField") && !form.has("selfBooked") && oldSv?.selfBooked) rest.selfBooked = true;
  if (rest.selfBooked) {
    const err2 = oldSv && !oldSv.selfBooked ? await selfBookedBlock(oldSv.id) : null;
    if (err2) return { fieldErrors: { selfBooked: err2 } };
    // Khách tự đặt: không NCC, không tiền, không phải chờ xác nhận
    Object.assign(rest, { supplierId: null, supplierName: undefined, contactInfo: undefined, unitPrice: 0, holdUntil: undefined, depositDue: undefined, vat: undefined, status: rest.status === "CANCELLED" ? "CANCELLED" : "BOOKED" });
  }
  if (units !== undefined) rest.quantity = rest.category === "HOTEL" ? units * hotelNights(rest.date, rest.checkOut) : units;
  const payee = rest.supplierId ? resolvePayee(cat, rest.supplierId, rest.category, oldSv) : undefined;
  if (payee && "error" in payee) return { fieldErrors: { supplierName: payee.error } };
  rest.supplierId = payee?.supplierId ?? null;
  if (payee) rest.supplierName = payee.supplierName;
  const resourceId = payee?.resourceId ?? null;
  // Form không còn ô Vùng: tự suy khi đổi dịch vụ / NCC hoặc đang trống, còn lại giữ vùng cũ
  if (!form.has("region")) {
    const same = oldSv && (oldSv.productId ?? null) === rest.productId && (oldSv.supplierId ?? null) === rest.supplierId;
    rest.region = same && oldSv.region ? oldSv.region : (await regionFor(cat, rest)) ?? oldSv?.region;
  }
  parsed.data = rest as typeof parsed.data;
  if (!parsed.data.supplierId && needsSupplier({ ...parsed.data, resourceId })) {
    return { fieldErrors: { supplierName: "Chọn NCC trong danh sách (hoặc Tạo NCC nhanh) trước khi chuyển sang tình trạng này" } };
  }
  const s = await sql();
  if (serviceId) {
    if (!oldSv || oldSv.bookingId !== bookingId) return { error: "Không tìm thấy dịch vụ" };
    const old = oldSv;
    const v = parsed.data;
    const payeeNow = { supplierId: v.supplierId, resourceId };
    const res = await txOrError(s, async (t) => {
      await stillOperating(t, bookingId);
      const [now] = await t<{ status: string; ref: string | null }>("SELECT status, booking_ref AS ref FROM app.ops_service WHERE id = $1 AND booking_id = $2 FOR UPDATE", [serviceId, bookingId]);
      if (!now) throw new PayError("Dịch vụ vừa bị xoá, tải lại trang");
      if (now.status !== old.status || (now.ref ?? "") !== (old.bookingRef ?? "")) throw new PayError("Dòng này vừa được cập nhật, tải lại trang rồi sửa");
      const changed = !samePayee(old, payeeNow);
      await guardedServiceUpdate(t, serviceId, {
        ...nullify(v, ["supplierName", "region", "date", "checkOut", "startTime", "detail", "bookingRef", "contactInfo", "driverInfo", "vat", "note", "holdUntil", "depositDue"]),
        resourceId,
        // Đổi NCC: link xác nhận đã gửi NCC cũ không còn trả lời được cho dòng này; mã đặt chỗ của NCC cũ không phải của NCC mới
        ...(changed ? { supplierRequestId: null, supplierNote: null, ...(old.bookingRef && v.bookingRef === old.bookingRef ? { bookingRef: null } : {}) } : {}),
        ...reconfirmReset(old, { ...v, ...payeeNow }),
        ...(v.status === "BOOKED" && old.status !== "BOOKED" ? { confirmedAt: new Date() } : {}),
        ...(v.status === "REQUESTED" && (!old.requestedAt || changed) ? { requestedAt: new Date() } : {}),
        ...(v.status === "CANCELLED" ? { pendingAction: null, pendingDetail: null } : {}),
      });
      if (v.status === "CANCELLED" && old.status !== "CANCELLED") await dropFromRequests(t, b!, user, [serviceId], `Đã huỷ “${old.description}”`);
    });
    if ("error" in res) return { error: res.error };
  } else {
    const res = await txOrError(s, async (t) => {
      await stillOperating(t, bookingId);
      let removed: { id: string }[] = [];
      // Dịch vụ chi tiết đầu tiên thay cho dòng tổng chi phí import (tránh tính chi phí 2 lần)
      if (form.get("replaceImportCost") === "on") {
        const lump = (await t<{ id: string }>("SELECT id FROM app.ops_service WHERE booking_id = $1 AND description = $2", [bookingId, IMPORT_COST_DESCRIPTION])).map((x) => x.id);
        if ((await servicesWithMoney(t, lump)).size) throw new PayError("Dòng tổng chi phí import đã có tiền chi — bỏ tick “thay dòng tổng chi phí”, hoặc huỷ khoản chi đó trước");
        removed = await t<{ id: string }>("DELETE FROM app.ops_service WHERE id = ANY($1::uuid[]) RETURNING id", [lump]);
      }
      await insertRow(t, "ops_service", { bookingId, ...parsed.data, resourceId, confirmedAt: parsed.data.status === "BOOKED" ? new Date() : undefined });
      return removed;
    });
    if ("error" in res) return { error: res.error };
    if (res.value.length) await audit(user.id, "ops_service", bookingId, "replace_import_cost", { removed: res.value.length });
  }
  await audit(user.id, "ops_service", bookingId, serviceId ? "update" : "create", { description: parsed.data.description, amount: parsed.data.unitPrice * parsed.data.quantity });
  const after = [...cat.services.filter((x) => x.bookingId === bookingId).map((x) => (x.id === serviceId ? { status: parsed.data.status } : x)), ...(serviceId ? [] : [{ status: parsed.data.status }])];
  await serviceStatusNotice(b!, user, [{ before: oldSv?.status, description: oldSv?.description ?? parsed.data.description, formItemId: oldSv?.formItemId }], parsed.data.status, after);
  const v = parsed.data;
  const assign = form.get("assignGuide") === "on" && !!resourceId;
  const guide = { bookingId, userId: user.id };
  const notice = oldSv ? await moveGuideAssignment(s.query, guide, oldSv.id, oldSv, { ...v, resourceId }, assign) : assign ? await assignGuideOf(s.query, guide, { ...v, resourceId }) : undefined;
  touch(bookingId);
  return { ok: true, notice };
}

const isoOrNull = z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const PatchSchema = z.object({
  status: z.enum(SERVICE_STATUSES),
  /** Tình trạng đang hiện lúc bấm — NCC vừa trả lời qua link thì không ghi đè */
  statusWas: z.enum(SERVICE_STATUSES),
  /** Đã gọi lại NCC chốt lịch trước ngày đi */
  reconfirmed: z.boolean(),
  startTime: optTime.transform((v) => v ?? null),
  driverInfo: z.string().trim().max(200).transform((v) => v || null),
  quantity: z.number().min(0, "Số lượng không hợp lệ").max(100_000),
  /** Khách sạn: số phòng (app nhân số đêm) */
  rooms: z.number().positive("Số phòng không hợp lệ").max(1000),
  date: isoOrNull,
  checkOut: isoOrNull,
  bookingRef: z.string().trim().max(200).transform((v) => v || null),
  /** id hồ sơ NCC hoặc guide:<id danh bạ> */
  payee: z.string().min(1).max(100),
  unitPrice: z.number().min(0, "Đơn giá không hợp lệ").max(1e12),
  note: z.string().trim().max(2000).transform((v) => v || null),
  holdUntil: z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  depositDue: z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  /** Kèm tình trạng Huỷ của 1 dòng: phí NCC giữ lại (0 = không mất phí) */
  cancelFee: z.number().min(0, "Phí huỷ không hợp lệ").max(1e12),
  /** Đại lý trả thẳng NCC (chỉ booking B2B có đại lý), đổi được nhiều dòng một lúc */
  partnerPaid: z.boolean(),
}).partial().strict();

/** Lý do không đổi tình trạng được khi đổi nhiều dòng một lúc (dòng đã huỷ / NCC từ chối không tự sống lại theo cả bảng) */
function bulkSkip(x: OpsService, status: OpsService["status"]): string | undefined {
  if (status === "CANCELLED" || x.status === status) return undefined;
  if (x.category === "CANCELLATION") return "phí huỷ";
  if (x.status === "CANCELLED") return "đã huỷ";
  if (x.pendingAction === "CANCEL") return "đang cần huỷ";
  if (x.status === "DECLINED" && status === "BOOKED") return "NCC đã từ chối, đổi riêng dòng này";
  return undefined;
}

/**
 * Sửa ngay trên bảng phiếu điều tour (1 dòng: SL, đơn giá, giờ, ghi chú, hạn, tình trạng) hoặc đổi tình trạng / chốt lại nhiều dòng.
 * Dòng không đổi được (chưa gắn NCC / guide, đã huỷ…) thì bỏ qua, trả về tên kèm lý do.
 * Huỷ dòng đã trả tiền phải kèm phí huỷ (`cancelFee`, 1 dòng); tick nhiều dòng thì bỏ qua các dòng đó.
 */
export async function patchServices(bookingId: string, ids: string[], input: z.input<typeof PatchSchema>): Promise<{ error?: string; count?: number; skipped?: string[]; notice?: string; refund?: number }> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const p = PatchSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  const { rooms, payee, statusWas, reconfirmed, cancelFee, ...patch } = p.data;
  if (rooms === undefined && !payee && reconfirmed === undefined && Object.keys(patch).length === 0) return { count: 0 };
  // Nhiều dòng một lúc chỉ đổi tình trạng / chốt lại — số tiền, ghi chú là của từng dòng
  if (ids.length > 1 && (rooms !== undefined || payee || Object.keys(patch).some((k) => k !== "status" && k !== "partnerPaid"))) return { error: "Chỉ đổi tình trạng được cho nhiều dòng" };
  const all = (await db()).services.filter((x) => x.bookingId === bookingId);
  const rows = all.filter((x) => ids.includes(x.id));
  if (!rows.length) return { error: "Không tìm thấy dịch vụ" };
  const one = rows[0];
  if (statusWas && one.status !== statusWas) return { error: `NCC vừa trả lời (${SERVICE_STATUS_LABEL[one.status]}), tải lại trang` };
  if (one.selfBooked && (payee || (patch.unitPrice ?? 0) > 0)) return { error: "Dịch vụ khách tự đặt — bỏ tick “Khách tự đặt” ở nút Sửa trước" };
  let newPayee: { supplierId: string | null; resourceId: string | null } | undefined;
  if (payee) {
    const r = resolvePayee(await db(), payee, one.category, one);
    if (!r) return { error: "Không tìm thấy nhà cung cấp" };
    if ("error" in r) return r;
    newPayee = { supplierId: r.supplierId, resourceId: r.resourceId };
    // Liên hệ, mã đặt chỗ của NCC cũ không còn đúng → thay bằng liên hệ NCC mới
    const changed = !samePayee(one, r);
    Object.assign(patch, { ...newPayee, supplierName: r.supplierName, ...(changed || !one.contactInfo ? { contactInfo: r.contact ?? null } : {}), ...(changed ? { supplierRequestId: null, supplierNote: null, ...(one.supplierId || one.resourceId ? { bookingRef: null } : {}) } : {}) });
  }
  // Đổi ngày khách sạn → giữ số phòng, tính lại số đêm; đổi số phòng → nhân số đêm hiện có
  const next = { date: patch.date === undefined ? one.date : patch.date, checkOut: patch.checkOut === undefined ? one.checkOut : patch.checkOut };
  if (next.date && next.checkOut && next.checkOut <= next.date) return { error: "Check-out phải sau check-in" };
  if (one.category === "HOTEL" && (rooms !== undefined || patch.date !== undefined || patch.checkOut !== undefined)) {
    // Dòng chưa đủ ngày: số lượng đang là số phòng (1 đêm) — điền ngày thì nhân số đêm, không hiểu thành số đêm
    const n = rooms ?? hotelRooms(one)?.rooms ?? (one.date && one.checkOut ? undefined : one.quantity);
    if (n && next.date && next.checkOut) patch.quantity = n * hotelNights(next.date, next.checkOut);
  }
  if (patch.partnerPaid && !b!.partnerId) return { error: "Booking không có đại lý" };
  const why = new Map<string, string>();
  if (patch.partnerPaid) for (const x of rows) {
    const block = x.selfBooked ? "khách tự đặt" : x.status === "CANCELLED" ? "đã huỷ" : await selfBookedBlock(x.id, "đại lý trả");
    if (block) why.set(x.id, block);
  }
  for (const x of rows) {
    const st = patch.status;
    const skip = reconfirmed
      ? x.status !== "BOOKED" || x.pendingAction || x.category === "CANCELLATION" ? "chưa xác nhận" : undefined
      : !st || st === x.status ? undefined
      : rows.length > 1 && bulkSkip(x, st) ? bulkSkip(x, st)
      : !x.supplierId && needsSupplier({ ...x, status: st }) ? "chưa chọn NCC / guide"
      // Dòng khách tự đặt chỉ có Đã xác nhận / Huỷ
      : x.selfBooked && st !== "BOOKED" && st !== "CANCELLED" ? "khách tự đặt" : undefined;
    if (skip) why.set(x.id, skip);
  }
  let ok = rows.filter((x) => !why.has(x.id));
  const s = await sql();
  let refund: number | undefined;
  const res = await txOrError(s, async (t) => {
    await stillOperating(t, bookingId);
    const now = new Map((await lockServices(t, ok.map((x) => x.id))).map((x) => [x.id, x.status]));
    // NCC trả lời đúng lúc đang bấm: không ghi đè tình trạng mới (sửa giá, ghi chú… thì không vướng)
    if (patch.status || reconfirmed) for (const x of ok) if (now.get(x.id) !== x.status) why.set(x.id, "vừa được cập nhật");
    ok = ok.filter((x) => !why.has(x.id));
    if (!ok.length && rows.length === 1 && why.get(one.id) === "vừa được cập nhật") throw new PayError("Dòng này vừa được cập nhật, tải lại trang");
    if (patch.status === "CANCELLED" && cancelFee !== undefined && ok.length === 1 && one.status !== "CANCELLED") {
      refund = await cancelServiceTx(t, b!, user, one, cancelFee);
      return;
    }
    if (patch.status === "CANCELLED" && ok.length > 1) {
      const paid = await servicePaid(t, ok.map((x) => x.id));
      for (const x of ok) if (x.status !== "CANCELLED" && (paid.get(x.id) ?? 0) > 0.5) why.set(x.id, "đã trả tiền, huỷ riêng dòng này để ghi phí huỷ");
      ok = ok.filter((x) => !why.has(x.id));
    }
    for (const x of ok) {
      await guardedServiceUpdate(t, x.id, {
        ...patch,
        ...(reconfirmed === undefined ? reconfirmReset(x, patch) : { reconfirmedAt: reconfirmed ? new Date() : null }),
        ...(patch.status === "BOOKED" && x.status !== "BOOKED" ? { confirmedAt: new Date() } : {}),
        ...(patch.status === "REQUESTED" && !x.requestedAt ? { requestedAt: new Date() } : {}),
        ...(patch.status === "CANCELLED" ? { pendingAction: null, pendingDetail: null } : {}),
      });
    }
    const off = patch.status === "CANCELLED" ? ok.filter((x) => x.status !== "CANCELLED") : [];
    if (off.length) await dropFromRequests(t, b!, user, off.map((x) => x.id), `Đã huỷ ${off.map((x) => `“${x.description}”`).join(", ")}`);
  });
  if ("error" in res) return { error: res.error };
  for (const x of ok) await audit(user.id, "ops_service", bookingId, "update", { serviceId: x.id, description: x.description, amount: (patch.unitPrice ?? x.unitPrice) * (patch.quantity ?? x.quantity), ...patch, ...(reconfirmed === undefined ? {} : { reconfirmed }), ...(refund !== undefined ? { cancelFee, refund } : {}) });
  // Huỷ kèm phí: cancelServiceTx đã báo sales
  if (patch.status && refund === undefined) {
    const status = patch.status;
    await serviceStatusNotice(b!, user, ok.map((x) => ({ before: x.status, description: x.description, formItemId: x.formItemId })), status, all.map((x) => (ok.includes(x) ? { status } : x)));
  }
  const guideId = payee ? guideIdOf(payee) : undefined;
  let notice: string | undefined;
  if (refund === undefined) for (const x of ok) notice = (await moveGuideAssignment(s.query, { bookingId, userId: user.id }, x.id, x, { ...x, ...(patch as Partial<GuideRow>) }, !!guideId)) ?? notice;
  touch(bookingId);
  return { count: ok.length, skipped: rows.filter((x) => why.has(x.id)).map((x) => `${x.description} (${why.get(x.id)})`), notice, refund };
}

/** Nhân 1 dòng dịch vụ: giữ NCC, giá, SL, ghi chú; tình trạng về Chưa đặt. `next` = sang ngày kế tiếp (khách sạn: từ ngày trả phòng, cùng số đêm) */
export async function duplicateService(bookingId: string, serviceId: string, next: boolean): Promise<{ error?: string }> {
  const { user, b } = await load(bookingId);
  const err = opsGuard(user, b);
  if (err) return { error: err };
  const s = (await db()).services.find((x) => x.id === serviceId && x.bookingId === bookingId);
  if (!s || isImportCostLine(s)) return { error: "Không nhân được dòng này" };
  const nights = s.date && s.checkOut ? Math.max(1, diffDays(s.date, s.checkOut)) : 0;
  const move = (d?: string) => (d && next ? addDays(d, nights || 1) : d);
  await insertRow(await q(), "ops_service", {
    bookingId, category: s.category, supplierId: s.supplierId, resourceId: s.resourceId, supplierName: s.supplierName, region: s.region, description: s.description, selfBooked: s.selfBooked,
    detail: s.detail, contactInfo: s.contactInfo, startTime: s.startTime, driverInfo: s.driverInfo, unitPrice: s.unitPrice, quantity: s.quantity, vat: s.vat, note: s.note, productId: s.productId,
    date: move(s.date), checkOut: move(s.checkOut), status: s.selfBooked ? "BOOKED" : "PENDING",
  });
  await audit(user.id, "ops_service", bookingId, "create", { description: s.description, amount: s.unitPrice * s.quantity, copiedFrom: s.id });
  touch(bookingId);
  return {};
}

/**
 * Báo sales khi điều hành đổi tình trạng dịch vụ (một lần bấm = một tin mỗi loại):
 * NCC hết chỗ / chờ chỗ (sales cần báo khách phương án thay thế), điều hành huỷ dòng sales đã yêu cầu,
 * và khi đã đặt xong toàn bộ (sales gửi xác nhận cuối).
 */
async function serviceStatusNotice(b: Booking, user: User, rows: { before?: string; description: string; formItemId?: string }[], after: OpsService["status"], services: { status: OpsService["status"] }[]) {
  const changed = rows.filter((x) => x.before !== after);
  if (!changed.length) return;
  const query = await q();
  const names = (xs: { description: string }[]) => xs.map((x) => x.description).join(", ");
  if (after === "DECLINED" || after === "WAITLIST") {
    await notifySales(query, b, user, `${names(changed)}: ${after === "DECLINED" ? "NCC hết chỗ / từ chối" : "NCC báo chờ chỗ"} — điều hành đang tìm phương án thay thế, sales báo khách nếu cần`, { kind: "SUPPLIER_REPLY" });
  }
  const asked = changed.filter((x) => x.before !== undefined && x.formItemId);
  if (after === "CANCELLED" && asked.length && b.status !== "CANCELLED") await notifySales(query, b, user, `${user.name} huỷ dịch vụ sales yêu cầu: ${names(asked)}`);
  // Chỉ khi dịch vụ có sẵn chuyển sang Đã đặt — tạo mới ở trạng thái Đã đặt thường là đang nhập dần (Hoàn tất tour vẫn báo sales)
  if (after === "BOOKED" && changed.some((x) => x.before !== undefined) && allServicesBooked(services)) await notifyAllBooked(query, b, user);
}

/** Đổi code sau khi gửi điều hành: Quản lý / điều hành (sales không đổi được) — điều hành không mở được form sửa booking */
export async function changeBookingCode(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canChangeCode(user, b)) return { error: "Bạn không có quyền đổi code" };
  const code = String(form.get("code") ?? "").trim();
  if (code.length < 5) return { fieldErrors: { code: "Nhập code" } };
  if (code === b.code) return { ok: true };
  const taken = codeEq(code, b.code) ? undefined : bookingCodeError(await db(), code, { bookingId: b.id, requestId: b.requestId });
  if (taken) return { fieldErrors: { code: taken } };
  const query = await q();
  await updateRow(query, "booking", b.id, { code });
  await audit(user.id, "booking", b.id, "update", { code: [b.code, code] });
  const text = `${user.name} đổi code ${b.code} → ${code}`;
  await notifyOps(query, b, user, text);
  await notifySales(query, b, user, text);
  touch(b.id);
  return { ok: true };
}

export async function deleteService(bookingId: string, serviceId: string): Promise<{ error?: string }> {
  const { user, b } = await load(bookingId);
  const denied = opsGuard(user, b);
  if (denied) return { error: denied };
  const res = await txOrError(await sql(), async (t) => {
    await stillOperating(t, bookingId);
    if ((await servicesWithMoney(t, [serviceId])).size) throw new PayError("Dịch vụ đã có tiền chi hoặc đang trong đề nghị thanh toán — chuyển tình trạng sang Huỷ thay vì xoá");
    const [row] = await t("DELETE FROM app.ops_service WHERE id = $1 AND booking_id = $2 RETURNING *", [serviceId, bookingId]);
    if (!row) return undefined;
    const old = fromRow<OpsService>(row);
    // Dòng Guide bị xoá → guide rảnh lại những ngày đó
    await moveGuideAssignment(t, { bookingId, userId: user.id }, serviceId, old, { ...old, status: "CANCELLED" });
    if (old.formItemId && old.status !== "CANCELLED") {
      const text = `${user.name} bỏ dịch vụ sales yêu cầu: ${old.description}`;
      await insertRow(t, "ops_log", { bookingId, date: todayISO(), content: text, byId: user.id });
      await notifySales(t, b!, user, text);
    }
    return old;
  });
  if ("error" in res) return { error: res.error };
  if (!res.value) return {};
  await audit(user.id, "ops_service", bookingId, "delete", { serviceId, description: res.value.description, amount: Number(res.value.unitPrice) * Number(res.value.quantity) });
  touch(bookingId);
  return {};
}

export async function paySupplier(bookingId: string, serviceId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  // D26: người không có quyền tài chính gửi Đề nghị thanh toán, không ghi trả NCC trực tiếp
  if (!b || !canManageFinance(user)) return { error: "Chỉ Kế toán / Quản lý ghi trả NCC — gửi Đề nghị thanh toán" };
  const sv = (await db()).services.find((s) => s.id === serviceId && s.bookingId === bookingId);
  if (!sv) return { error: "Không tìm thấy dịch vụ" };
  if (missingPayee(sv)) return { error: "Gắn dịch vụ vào NCC / guide trong danh sách trước khi trả (sửa dịch vụ → chọn NCC)" };
  const parsed = z
    .object({ date: date.refine((v) => v <= todayISO(), "Ngày trả không sau hôm nay"), amount: z.preprocess(stripThousands, z.coerce.number().positive("Nhập số tiền")), note: opt, method: opt, accountId: fundId })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const d = await db();
  // Trả bằng tiền trả trước ở NCC thì không chuyển khoản, khỏi hỏi TK
  const unverified = d.finAccounts.find((x) => x.id === parsed.data.accountId)?.supplierId ? [] : await unverifiedBankSuppliers([sv.supplierId]);
  if (unverified.length && form.get("confirmUnverified") !== "on") return { error: "Tài khoản ngân hàng của NCC chưa được xác minh — tick xác nhận để vẫn ghi" };
  const noFund = fundError(d, parsed.data.accountId, sv.supplierId);
  if (noFund) return { fieldErrors: { accountId: noFund } };
  const res = await txOrError(await sql(), async (t) => {
    // Không ghi quá phần còn phải trả
    await assertPayable(t, [{ serviceId, amount: parsed.data.amount }], { withRequested: true });
    await recordTxn(t, { kind: "SUPPLIER_PAY", opsServiceId: serviceId, bookingId, ...parsed.data, createdById: user.id });
  });
  if ("error" in res) return { fieldErrors: { amount: res.error } };
  await audit(user.id, "supplier_payment", bookingId, "create", { ...parsed.data, ...(unverified.length ? { unverifiedBank: unverified } : {}) });
  if (unverified.length) await notifyUnverifiedPay(await q(), b, user.id, [d.suppliers.find((x) => x.id === sv.supplierId)?.name ?? ""], parsed.data.amount);
  touch(bookingId);
  return { ok: true };
}

const TravellerSchema = z.object({
  name: z.string().trim().min(2, "Nhập tên"),
  sex: opt,
  dob: optDate,
  passportNo: opt,
  nationality: nationalityField,
  passportIssued: optDate,
  passportExpiry: optDate,
  note: opt,
  room: opt,
  visaStatus: z.union([z.literal(""), z.enum(VISA_STATUSES)]).optional().transform((v) => (v ? v : undefined)),
});

const TRAVELLER_GROUP = "Danh sách khách";

export async function addTraveller(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const name = parsed.data.name.toUpperCase();
  const query = await q();
  await insertRow(query, "traveller", { bookingId, ...parsed.data, name });
  await audit(user.id, "traveller", b.id, "create", { name });
  await notifyOps(query, b, user, `${user.name} thêm ${name}${birthdayNotice([{ id: "", name, dob: parsed.data.dob }], b)}`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
  return { ok: true };
}

/** Dán danh sách từ sheet: thêm nhiều khách một lần; bỏ qua người đã có trong đoàn */
export async function addTravellers(bookingId: string, input: unknown): Promise<{ error?: string; added?: number; skipped?: string[] }> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const p = z.array(TravellerSchema).min(1, "Chưa có khách nào").max(200, "Tối đa 200 khách một lần").safeParse(input);
  if (!p.success) {
    const i = p.error.issues[0];
    return { error: typeof i?.path[0] === "number" ? `Dòng ${i.path[0] + 1}: ${i.message}` : i?.message ?? "Dữ liệu không hợp lệ" };
  }
  const seen: { name: string; passportNo?: string }[] = (await db()).travellers.filter((t) => t.bookingId === bookingId);
  const add: typeof p.data = [];
  const skipped: string[] = [];
  for (const t of p.data) {
    const v = { ...t, name: t.name.toUpperCase() };
    if (seen.some((x) => samePerson(v, x))) { skipped.push(v.name); continue; }
    seen.push(v);
    add.push(v);
  }
  if (add.length) {
    const s = await sql();
    // Chèn lần lượt trong 1 transaction để giữ đúng thứ tự trên sheet
    await s.tx(async (t) => {
      for (const v of add) await insertRow(t, "traveller", { bookingId, ...v });
    });
    const query = await q();
    await audit(user.id, "traveller", b.id, "create", { count: add.length, pasted: true });
    await notifyOps(query, b, user, `${user.name} thêm ${add.length} khách${birthdayNotice(add.map((v) => ({ id: "", name: v.name, dob: v.dob })), b)}`, { group: TRAVELLER_GROUP, log: false });
    touch(b.id);
  }
  return { added: add.length, skipped };
}

/** Việc còn lại của tour — ghi ở đầu phiếu điều tour, hiện ở Việc cần làm trên Dashboard */
export async function saveOpsTodo(bookingId: string, text: string): Promise<{ error?: string }> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  const v = String(text ?? "").trim().slice(0, 2000);
  if ((b.opsTodo ?? "") === v) return {};
  await updateRow(await q(), "booking", b.id, { opsTodo: v || null });
  await audit(user.id, "booking", b.id, "ops_todo", { text: v });
  touch(b.id);
  return {};
}

/** Sửa 1 khách (giữ nguyên phòng nếu form không gửi ô phòng) */
const PassportRows = z.array(TravellerSchema.pick({ name: true, sex: true, dob: true, passportNo: true, nationality: true, passportIssued: true, passportExpiry: true }).extend({ travellerId: z.string().uuid().optional(), file: z.string().max(200).optional() })).min(1, "Chưa chọn khách nào").max(200, "Tối đa 200 khách một lần");

/** Lưu các hộ chiếu đã xem lại: `travellerId` = điền vào khách có sẵn (ô trống không xoá số cũ), không có = thêm khách; trùng số hộ chiếu với khách khác thì bỏ qua.
 * `doneFiles` = khoá các file Drive đã lưu hết hộ chiếu trong đó: chỉ nhớ khoá file (audit `passport_saved`) để lần sau không chọn sẵn, không nhớ dữ liệu hộ chiếu. */
export async function savePassports(bookingId: string, input: unknown, doneFiles: unknown = []): Promise<{ error?: string; added?: number; updated?: number; skipped?: string[] }> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const p = PassportRows.safeParse(input);
  if (!p.success) {
    const i = p.error.issues[0];
    return { error: typeof i?.path[0] === "number" ? `Khách ${i.path[0] + 1}: ${i.message}` : i?.message ?? "Dữ liệu không hợp lệ" };
  }
  const files = z.array(z.string().max(200)).max(200).safeParse(doneFiles);
  if (!files.success) return { error: "Dữ liệu không hợp lệ" };
  const ids = p.data.flatMap((r) => r.travellerId ?? []);
  if (new Set(ids).size !== ids.length) return { error: "Hai hộ chiếu đang ghép vào cùng một khách" };
  const no = (s?: string | null) => s?.replace(/\s/g, "").toUpperCase() || undefined;
  const s = await sql();
  /** File có hộ chiếu chưa lưu được vì khách vừa bị xoá */
  const lost = new Set<string>();
  const r = await s.tx(async (t) => {
    // Khoá booking: bấm Lưu hai lần thì lần sau thấy khách vừa thêm
    await t("SELECT id FROM app.booking WHERE id = $1 FOR UPDATE", [bookingId]);
    const have = (await t<Record<string, unknown>>("SELECT id, name, sex, dob, passport_no, nationality, passport_issued, passport_expiry FROM app.traveller WHERE booking_id = $1", [bookingId])).map((x) => fromRow<Traveller>(x));
    let added = 0, updated = 0;
    const skipped: string[] = [];
    /** Khách vừa có ngày sinh: báo điều hành nếu sinh nhật rơi vào tour */
    const born: { id: string; name: string; dob?: string }[] = [];
    for (const { travellerId, file, ...row } of p.data) {
      const v = { ...row, name: row.name.toUpperCase(), passportNo: no(row.passportNo) };
      const cur = travellerId ? have.find((x) => x.id === travellerId) : undefined;
      if (travellerId && !cur) { skipped.push(v.name); if (file) lost.add(file); continue; }
      if (v.passportNo && have.some((x) => x !== cur && no(x.passportNo) === v.passportNo)) { skipped.push(v.name); continue; }
      if (cur) {
        const patch = Object.fromEntries(Object.entries(v).filter(([k, x]) => x && x !== cur[k as keyof Traveller]));
        if (!Object.keys(patch).length) continue;
        await updateRow(t, "traveller", cur.id, patch);
        Object.assign(cur, patch);
        if (patch.dob) born.push(cur);
        updated++;
      } else {
        const id = await insertRow(t, "traveller", { bookingId, ...v });
        have.push({ id, bookingId, ...v } as Traveller);
        born.push({ id, name: v.name, dob: v.dob });
        added++;
      }
    }
    return { added, updated, skipped, born };
  });
  const saved = [...new Set(files.data)].filter((f) => !lost.has(f));
  if (saved.length) await audit(user.id, "traveller", b.id, "passport_saved", { files: saved });
  if (r.added || r.updated) {
    await audit(user.id, "traveller", b.id, r.added ? "create" : "update", { count: r.added + r.updated, added: r.added, updated: r.updated, passport: true });
    const text = [r.added && `thêm ${r.added} khách`, r.updated && `điền hộ chiếu ${r.updated} khách`].filter(Boolean).join(", ");
    await notifyOps(await q(), b, user, `${user.name} ${text}${birthdayNotice(r.born, b)}`, { group: TRAVELLER_GROUP, log: false });
    touch(b.id);
  }
  return { added: r.added, updated: r.updated, skipped: r.skipped };
}

export async function updateTraveller(bookingId: string, travellerId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const old = (await db()).travellers.find((t) => t.id === travellerId && t.bookingId === bookingId);
  if (!old) return { error: "Không tìm thấy khách" };
  const parsed = TravellerSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const clash = keepNewer(form, TravellerSchema, parsed.data, pickOf(old, ["name", "sex", "dob", "passportNo", "nationality", "passportIssued", "passportExpiry", "note", "visaStatus", ...(form.has("room") ? ["room" as const] : [])]));
  if (clash) return clash;
  const v = { ...parsed.data, name: parsed.data.name.toUpperCase() };
  const keys = ["name", "sex", "dob", "passportNo", "nationality", "passportIssued", "passportExpiry", "note", "visaStatus", ...(form.has("room") ? ["room"] : [])] as const;
  const patch = nullify(Object.fromEntries(keys.map((k) => [k, v[k as keyof typeof v]])), keys.filter((k) => k !== "name") as never);
  const changed = keys.filter((k) => (old[k as keyof typeof old] ?? "") !== (v[k as keyof typeof v] ?? ""));
  if (changed.length === 0) return { ok: true };
  const query = await q();
  await updateRow(query, "traveller", travellerId, patch);
  await audit(user.id, "traveller", b.id, "update", { name: v.name, fields: changed });
  const LABEL: Record<string, string> = { name: "họ tên", sex: "giới tính", dob: "ngày sinh", passportNo: "hộ chiếu", nationality: "quốc tịch", passportIssued: "ngày cấp hộ chiếu", passportExpiry: "hạn hộ chiếu", note: "ghi chú", room: "phòng", visaStatus: "visa" };
  await notifyOps(query, b, user, `${user.name} sửa ${v.name} (${changed.map((k) => LABEL[k]).join(", ")})${changed.includes("dob") ? birthdayNotice([{ id: "", name: v.name, dob: v.dob }], b) : ""}`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
  return { ok: true };
}

/** Điều hành đánh dấu đã chuẩn bị sinh nhật khách (`date` = ngày sinh nhật trong tour), null = bỏ đánh dấu */
export async function setBirthdayDone(bookingId: string, travellerId: string, date: string | null): Promise<{ error?: string; ok?: boolean }> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  const t = (await db()).travellers.find((x) => x.id === travellerId && x.bookingId === bookingId);
  if (!t) return { error: "Không tìm thấy khách" };
  if (date !== null && !tripBirthdays([t], b).some((x) => x.date === date)) return { error: "Sinh nhật không còn rơi vào ngày tour, tải lại trang" };
  await updateRow(await q(), "traveller", travellerId, { birthdayDone: date });
  await audit(user.id, "traveller", b.id, "birthday_done", { name: t.name, date });
  touch(b.id);
  return { ok: true };
}

export async function deleteTraveller(bookingId: string, travellerId: string) {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return;
  const query = await q();
  const gone = await query<{ name: string }>("DELETE FROM app.traveller WHERE id = $1 AND booking_id = $2 RETURNING name", [travellerId, bookingId]);
  if (!gone.length) return;
  await audit(user.id, "traveller", b.id, "delete", { name: gone[0].name });
  await notifyOps(query, b, user, `${user.name} xoá ${gone[0].name}`, { group: TRAVELLER_GROUP, log: false });
  touch(b.id);
}

const GuestInfoSchema = z.object({ flightsInfo: opt, visaInfo: opt, dietary: opt, otherNotes: opt });

/** Chuyến bay / visa / ăn uống: sales (người lấy thông tin từ khách) và điều hành cùng sửa; báo bên còn lại */
export async function updateGuestInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canEditTravellers(user, b)) return { error: "Bạn không có quyền" };
  const parsed = GuestInfoSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const clash = keepNewer(form, GuestInfoSchema, parsed.data, pickOf(b, ["flightsInfo", "visaInfo", "dietary", "otherNotes"]));
  if (clash) return clash;
  const diff = describeGuestInfoChanges(b, parsed.data);
  if (diff.length === 0) return { ok: true };
  const query = await q();
  await updateRow(query, "booking", b.id, nullify(parsed.data, ["flightsInfo", "visaInfo", "dietary", "otherNotes"]));
  await audit(user.id, "booking", b.id, "guest_info", parsed.data);
  const text = `${user.name} cập nhật ${diff.join(" · ")}`;
  await notifyOps(query, b, user, text);
  if (canEditOps(user)) await notifySales(query, b, user, text);
  touch(b.id);
  return { ok: true };
}

const OpsInfoSchema = z.object({
  bkkStatus: opt,
  cutOffDate: optDate,
  vatNote: opt,
});

export async function updateOpsInfo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Bạn không có quyền" };
  const parsed = OpsInfoSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: fe(parsed.error) };
  const clash = keepNewer(form, OpsInfoSchema, parsed.data, pickOf(b, ["bkkStatus", "cutOffDate", "vatNote"]));
  if (clash) return clash;
  await updateRow(await q(), "booking", b.id, nullify(parsed.data, ["bkkStatus", "cutOffDate", "vatNote"]));
  await audit(user.id, "booking", b.id, "ops_info", parsed.data);
  touch(b.id);
  return { ok: true };
}

export async function addOpsLog(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canWriteOpsLog(user, b)) return { error: "Bạn không có quyền" };
  const content = String(form.get("content") ?? "").trim();
  if (!content) return { fieldErrors: { content: "Nhập nội dung" } };
  const query = await q();
  await insertRow(query, "ops_log", { bookingId, date: todayISO(), content, byId: user.id, manual: true });
  // Sales ghi (chuyển yêu cầu của khách) → báo điều hành; điều hành ghi thì không báo (dùng @tên ở Hoạt động nếu cần)
  if (!canEditOps(user)) await notifyOps(query, b, user, `${user.name} ghi nhật ký điều hành: ${content.slice(0, 200)}`, { log: false });
  touch(b.id);
  return { ok: true };
}

/** Hoàn tất tour: chụp số liệu, chốt hoa hồng, khoá giá / chi phí — điều hành phụ trách, Ops Manager, Quản lý */
export async function completeOps(bookingId: string, opts: { /** Đã xem các dòng 0đ và xác nhận miễn phí / đã gồm */ zeroOk?: boolean } = {}): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách / Ops Manager / Quản lý được hoàn tất tour" };
  if (b.opsStatus !== "IN_PROGRESS") return { error: b.opsStatus === "COMPLETED" ? "Tour đã hoàn tất" : "Booking chưa gửi điều hành" };
  const d = await db();
  const check = canCompleteOps(d.services.filter((s) => s.bookingId === b.id), b);
  if (!check.ok) return { error: check.reason };
  if (check.zero.length && !opts.zeroOk) return { error: `Chưa có giá: ${check.zero.join(", ")}. Nhập giá, hoặc xác nhận các dòng này miễn phí / đã gồm` };
  const v = computeView(d, { ...b, opsStatus: "COMPLETED" });
  // Tour huỷ: doanh thu = tiền giữ lại, còn khoản khách trả chưa xác nhận thì chưa biết giữ được bao nhiêu
  if (b.status === "CANCELLED" && v.finance.awaiting > 0) return { error: "Còn tiền khách chờ Kế toán xác nhận — xác nhận xong mới hoàn tất tour đã huỷ" };
  // Luôn chụp tỷ lệ + số tiền lúc hoàn tất (kể cả bấm trước ngày về) — sau này đổi tỷ lệ hoa hồng không làm đổi số đã chốt
  const snapshot = commissionSnapshotOf(v.commission, todayISO()), closeSnapshot = closeSnapshotOf(v.finance, new Date().toISOString());
  const done = await txOrError(await sql(), async (t) => {
    // Vừa bị huỷ / sửa giá / đã hoàn tất giữa chừng → số chụp ở trên không còn đúng
    const [row] = await t("SELECT * FROM app.booking WHERE id = $1 FOR UPDATE", [b.id]);
    const now = row && fromRow<Booking>(row);
    if (!now || now.status !== b.status || now.opsStatus !== b.opsStatus || EDIT_KEYS.some((k) => !sameVal(editOf(now)[k], editOf(b)[k]))) throw new PayError("Booking vừa thay đổi — tải lại trang");
    await assertTourMoney(t, b.id, v.finance);
    await updateRow(t, "booking", b.id, { opsStatus: "COMPLETED", opsCompletedAt: todayISO(), opsCompletedById: user.id, commissionSnapshot: snapshot, closeSnapshot: JSON.stringify(closeSnapshot), settledAt: null, settledById: null });
    await insertRow(t, "ops_log", { bookingId: b.id, date: todayISO(), content: `Hoàn tất tour (${user.name})`, byId: user.id });
    await notifySales(t, b, user, b.status === "CANCELLED" ? `${user.name} đã hoàn tất tour (booking huỷ) — huỷ xong với NCC` : `${user.name} đã hoàn tất tour — hoa hồng đã chốt`);
    if (b.opsOwnerId && b.opsOwnerId !== user.id) await notifyOps(t, b, user, `${user.name} đã hoàn tất tour`);
  });
  if ("error" in done) return { error: done.error };
  await audit(user.id, "booking", b.id, "ops_completed", { revenue: closeSnapshot.revenue, cost: closeSnapshot.cost, profit: closeSnapshot.profit, snapshot: true, ...(check.zero.length ? { zeroOk: check.zero } : {}) });
  touch(b.id);
  return { ok: true };
}

/** Mở lại để sửa chi phí → hoa hồng quay về Tạm tính, ghi log, báo quản lý */
export async function reopenOps(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const { user, b } = await load(bookingId);
  if (!b || !canOperateBooking(user, b)) return { error: "Chỉ điều hành phụ trách / Ops Manager / Quản lý được mở lại tour" };
  if (b.opsStatus !== "COMPLETED") return { error: "Tour chưa hoàn tất" };
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) return { fieldErrors: { reason: "Nhập lý do mở lại" } };
  const hadSnapshot = !!b.commissionSnapshot, settled = isSettled(b);
  const s = await sql();
  await s.tx(async (t) => {
    await updateRow(t, "booking", b.id, { opsStatus: "IN_PROGRESS", opsCompletedAt: null, opsCompletedById: null, commissionSnapshot: null, closeSnapshot: null, settledAt: null, settledById: null });
    await insertRow(t, "ops_log", {
      bookingId: b.id,
      date: todayISO(),
      content: `Mở lại tour đã hoàn tất: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}, đã báo Quản lý (${user.name})`,
      byId: user.id,
    });
    const text = `${user.name} mở lại tour đã hoàn tất: ${reason}${hadSnapshot ? " — hoa hồng đã chốt chuyển về Tạm tính" : ""}`;
    await notifyManagers(t, b, user, text);
    if (hadSnapshot) await notifySales(t, b, user, text);
    if (settled) await notifyFinance(t, b, user, `${text}. Tour đã quyết toán, hoàn tất lại thì phải quyết toán lại`);
    await notifyOps(t, b, user, text);
  });
  await audit(user.id, "booking", b.id, "ops_reopened", { reason, hadSnapshot, settled: settled || undefined });
  touch(b.id);
  return { ok: true };
}
