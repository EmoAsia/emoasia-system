"use server";

import { allBookingViews, computeView, db } from "@/lib/data/repo";
import { fundOptionsOf } from "@/lib/data/funds";
import { hasChatChannels } from "@/lib/integrations/leads";
import { tourOptions } from "@/lib/data/tours";
import { addDays, diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { DEPOSIT_STATE_LABEL, depositState } from "@/lib/domain/booking-state";
import { OPS_STATUS_LABEL, REQUEST_STATUS_LABEL } from "@/lib/domain/labels";
import { money } from "@/lib/format";
import { can, canEditOps, canEditRequest, canManageFinance, canMessageCustomer, canRecordPayment, canSeeBooking, canSeeTrip, canViewCustomers, canViewSuppliers, chatLeadScope, isSalesTeam } from "@/lib/rbac";
import { canSeeCustomer } from "@/lib/data/customers";
import { supplierLines, isOutstanding } from "@/lib/domain/supplier-ledger";
import { SUPPLIER_TYPE_LABEL, supplierTypes } from "@/lib/domain/suppliers";
import { tripStage, TRIP_STAGE_LABEL } from "@/lib/domain/trip";
import { followUpDue, lastFeedback, noReplyStreak } from "@/lib/domain/follow-up";
import { paxText } from "@/lib/domain/pax-range";
import { rowsOf } from "@/lib/data/core-cache";
import { hasQuote } from "@/lib/domain/request-list";
import { leadUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import type { PickBooking } from "@/app/(app)/cash/cash-client";

/** Dữ liệu cho "Ghi tiền khách về" mở từ thanh trên: booking người dùng được ghi tiền, còn phải thu lên đầu */
export async function quickPayContext() {
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  const recv = new Map((await allBookingViews(today)).map((v) => [v.booking.id, Math.max(0, v.finance.receivable)]));
  const bookings: PickBooking[] = d.bookings
    .filter((b) => b.status !== "CANCELLED" && canRecordPayment(user, b))
    .map((b) => ({
      id: b.id, no: b.bookingNo, code: b.code ?? undefined, customer: b.customerName, start: b.startDate, receivable: recv.get(b.id) ?? 0,
      fxRate: b.currency === "USD" ? b.fxRate : undefined,
      invoices: d.customerInvoices.filter((i) => i.bookingId === b.id && i.status !== "VOID").map((i) => ({ id: i.id, label: `${i.invoiceNo}${i.title ? ` · ${i.title}` : ""}${i.billTo?.name ? ` · ${i.billTo.name}` : ""}` })),
    }))
    .sort((a, b) => Number(b.receivable > 0) - Number(a.receivable > 0) || a.start.localeCompare(b.start));
  return { bookings, methods: d.settings.paymentMethods, usdRate: d.settings.usdRate, today, funds: bookings.length || canManageFinance(user) ? fundOptionsOf(d) : undefined };
}

/** Dữ liệu cho "Request mới" mở từ thanh trên (như trang Requests) */
export async function quickRequestContext() {
  const user = await requireUser();
  if (!can(user, "request.create")) return null;
  const d = await db();
  return {
    hasChat: !!chatLeadScope(user) && (await hasChatChannels()),
    canAssign: can(user, "request.assign"),
    sales: d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode })),
    me: { id: user.id, tag: user.codeTag, salesCode: user.salesCode },
    sources: d.settings.requestSources,
    today: todayISO(),
    tours: await tourOptions(),
  };
}

export interface PeekData {
  href: string;
  kind: "booking" | "request" | "supplier" | "customer";
  title: string;
  sub: string;
  status: string;
  facts: { label: string; value: string; tone?: "red" | "amber" | "green" }[];
  todo: string[];
  notes: { who: string; at: string; body: string }[];
  /** Thẻ di chuột: giá trị sao chép nhanh (SĐT NCC…) */
  copy?: { label: string; value: string }[];
  /** Thẻ di chuột: link việc tiếp theo */
  links?: { label: string; href: string }[];
}

/** Ngăn xem nhanh (docs/UX-PLAN.md 1.4): tóm tắt booking / request của 1 dòng, không chuyển trang */
export async function peekTrip(href: string): Promise<PeekData | null> {
  const user = await requireUser();
  const m = href.match(/^\/(bookings|requests)\/([0-9a-f-]{36})/);
  if (!m) return null;
  const d = await db();
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const today = todayISO();
  const notesOf = (f: (n: (typeof d.internalNotes)[number]) => boolean) =>
    d.internalNotes.filter(f).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3)
      .map((n) => ({ who: users.get(n.authorId) ?? "?", at: n.createdAt, body: n.body }));
  if (m[1] === "bookings") {
    const b = d.bookings.find((x) => x.id === m[2]);
    if (!b) return null;
    if (!canSeeBooking(user, b)) return null; // giá bán, công nợ — thấy request chưa đủ (Marketing)
    const f = computeView(d, b, today).finance;
    const live = d.services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED");
    const booked = live.filter((s) => s.status === "BOOKED").length;
    const todo: string[] = [];
    if (f.refundDue > 0) todo.push(`Còn phải hoàn khách ${money(f.refundDue)}đ`);
    if (b.status !== "CANCELLED" && f.receivable > 0 && b.startDate <= addDays(today, 14)) todo.push(`Còn phải thu ${money(f.receivable)}đ — khởi hành ${fmtDate(b.startDate)}`);
    if (b.opsStatus === "NOT_SENT" && b.status !== "CANCELLED") todo.push("Chưa gửi điều hành");
    if (live.length > booked && b.opsStatus !== "NOT_SENT") todo.push(`${live.length - booked} dịch vụ chưa xác nhận`);
    return {
      href: `/bookings/${b.id}`, kind: "booking", title: b.customerName,
      sub: [b.bookingNo, b.code, `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)}`, b.adults + b.children ? `${b.adults + b.children} khách` : ""].filter(Boolean).join(" · "),
      status: b.status === "CANCELLED" ? "Đã huỷ" : `${DEPOSIT_STATE_LABEL[depositState(f)]} · ${OPS_STATUS_LABEL[b.opsStatus]}`,
      facts: [
        { label: "Sales", value: users.get(b.salesId) ?? "—" },
        { label: "Điều hành", value: b.opsOwnerId ? users.get(b.opsOwnerId) ?? "—" : "Chưa gán", tone: b.opsOwnerId ? undefined : "amber" },
        { label: "Giá bán", value: `${money(f.price)}đ` },
        { label: "Đã thu", value: `${money(f.paid)}đ`, tone: f.paid > 0 ? "green" : undefined },
        { label: "Còn phải thu", value: `${money(Math.max(0, f.receivable))}đ`, tone: f.receivable > 0 ? "red" : undefined },
        { label: "Dịch vụ", value: live.length ? `${booked}/${live.length} đã đặt` : "—" },
        ...(b.note ? [{ label: "Ghi chú", value: b.note }] : []),
      ],
      todo,
      notes: notesOf((n) => n.bookingId === b.id),
    };
  }
  const r = d.requests.find((x) => x.id === m[2]);
  if (!r) return null;
  const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
  if (!canSeeTrip(user, r, b)) return null;
  const todo: string[] = [];
  if (r.nextFollowUpAt && r.nextFollowUpAt <= today) todo.push(`Follow-up ${r.nextFollowUpAt < today ? "quá hạn" : "hôm nay"} (${fmtDate(r.nextFollowUpAt)})`);
  if (r.status === "NEW") todo.push("Chưa liên hệ khách");
  return {
    href: `/requests/${r.id}`, kind: "request", title: r.customerName,
    sub: [r.code, r.travelStart ? fmtDate(r.travelStart) : r.travelDateText, r.days ? `${r.days} ngày` : "", r.pax ? `${paxText(r)} khách` : "", r.source].filter(Boolean).join(" · "),
    status: REQUEST_STATUS_LABEL[r.status],
    facts: [
      { label: "Sales", value: r.salesId ? users.get(r.salesId) ?? "—" : "Chưa gán", tone: r.salesId ? undefined : "amber" },
      { label: "Nhận", value: fmtDate(r.receivedAt) },
      { label: "Việc tiếp", value: r.nextFollowUpAt ? fmtDate(r.nextFollowUpAt) : "—", tone: r.nextFollowUpAt && r.nextFollowUpAt < today ? "red" : undefined },
      ...(r.refPackage ? [{ label: "Ref package", value: r.refPackage }] : []),
      ...(b ? [{ label: "Booking", value: b.bookingNo }] : []),
      ...(r.customerNotes ? [{ label: "Khách ghi", value: r.customerNotes.slice(0, 200) }] : []),
    ],
    todo,
    notes: notesOf((n) => n.requestId === r.id && !n.bookingId),
  };
}

/**
 * Thẻ di chuột (docs/UX-PLAN.md 2.1): tóm tắt booking / request (như xem nhanh), nhà cung cấp, khách hàng.
 * Kiểm quyền như trang tương ứng; không trả SĐT / email khách.
 */
export async function peekEntity(href: string): Promise<PeekData | null> {
  const m = href.match(/^\/(bookings|requests|suppliers|customers)\/([0-9a-f-]{36})(?:[/?#]|$)/);
  if (!m) return null;
  if (m[1] === "bookings" || m[1] === "requests") {
    const p = await peekTrip(`/${m[1]}/${m[2]}`);
    if (!p) return null;
    const id = m[2];
    p.links = m[1] === "bookings"
      ? [{ label: "Tài chính", href: `/bookings/${id}/payments` }, { label: "Phiếu điều tour", href: `/bookings/${id}/ops` }, { label: "Chat", href: `/bookings/${id}/chat` }]
      : [{ label: "Báo giá", href: `/requests/${id}/quotes` }, { label: "Follow-up", href: `/requests/${id}/follow-up` }];
    return p;
  }
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  if (m[1] === "suppliers") {
    if (!canViewSuppliers(user)) return null;
    const s = d.suppliers.find((x) => x.id === m[2]);
    if (!s) return null;
    const mine = d.services.filter((x) => x.supplierId === s.id && x.status !== "CANCELLED");
    const upcoming = mine.filter((x) => (x.date ?? "") >= today).length;
    const facts: PeekData["facts"] = [
      { label: "Loại", value: supplierTypes(s).map((t) => SUPPLIER_TYPE_LABEL[t]).join(", ") || "—" },
      { label: "Lượt đặt sắp tới", value: String(upcoming) },
    ];
    // Công nợ: như trang Trả NCC (điều hành / kế toán), chỉ booking người dùng thấy
    if (canEditOps(user) || can(user, "finance.view_all")) {
      const visible = d.bookings.filter((b) => canSeeBooking(user, b));
      const due = supplierLines(mine, d.supplierPayments, visible).filter(isOutstanding).reduce((t, l) => t + l.due, 0);
      facts.push({ label: "Còn nợ NCC", value: `${money(due)}đ`, tone: due > 0 ? "amber" : undefined });
    }
    return {
      href: `/suppliers/${s.id}`, kind: "supplier", title: s.name, sub: [s.code, s.phone].filter(Boolean).join(" · "), status: s.active === false ? "Ngưng" : "",
      facts, todo: [], notes: [],
      copy: s.phone ? [{ label: "SĐT", value: s.phone }] : undefined,
      links: [{ label: "Công nợ", href: `/suppliers/${s.id}?tab=payables` }, { label: "Booking", href: `/suppliers/${s.id}?tab=bookings` }],
    };
  }
  const c = d.customers.find((x) => x.id === m[2]);
  if (!c || !canViewCustomers(user) || !canSeeCustomer(user, c.id, d.requests)) return null;
  const reqs = d.requests.filter((r) => r.customerId === c.id).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const last = reqs[0];
  const lastB = last?.bookingId ? d.bookings.find((b) => b.id === last.bookingId) : undefined;
  return {
    href: `/customers/${c.id}`, kind: "customer", title: c.name, sub: c.nationality ?? "", status: "",
    facts: [
      { label: "Request", value: String(reqs.length) },
      { label: "Booking", value: String(reqs.filter((r) => r.bookingId).length) },
      ...(last ? [{ label: "Gần nhất", value: `${fmtDate(last.receivedAt)} · ${TRIP_STAGE_LABEL[tripStage(last, lastB, today)]}` }] : []),
    ],
    todo: [], notes: [],
    links: last ? [{ label: "Chuyến gần nhất", href: lastB ? `/bookings/${lastB.id}` : `/requests/${last.id}` }] : undefined,
  };
}

export interface FollowUpQueueItem {
  id: string;
  leadHref: string;
  customer: string;
  sub: string;
  /** "quá 3 ngày" / "hôm nay" / "chưa hẹn" */
  due: string;
  overdue: boolean;
  quoted: boolean;
  streak: number;
  lastFeedback?: string;
  travelStart?: string;
  travelDateText?: string;
  /** Để nhắn / gọi ngay trên form — chỉ người được nhắn khách */
  contact?: { phone?: string; email?: string; name: string };
}

/**
 * Hàng đợi follow-up đến hạn (quá hạn, hôm nay, chưa hẹn) — xử lý lần lượt (docs/UX-PLAN.md 1.7).
 * Người bán (team Sales): request của mình; quản lý không bán: cả đội.
 */
export async function followUpQueue(): Promise<{ today: string; items: FollowUpQueueItem[] }> {
  const user = await requireUser();
  const d = await db();
  const today = todayISO();
  const all = can(user, "request.assign") && !isSalesTeam(user);
  const items = d.requests
    .filter((r) => followUpDue(r, today) && canEditRequest(user, r) && (all || r.salesId === user.id))
    .sort((a, b) => (a.nextFollowUpAt ?? a.receivedAt).localeCompare(b.nextFollowUpAt ?? b.receivedAt))
    .map((r) => {
      const fus = rowsOf(d.followUps, "requestId", r.id);
      const late = r.nextFollowUpAt ? diffDays(r.nextFollowUpAt, today) : 0;
      return {
        id: r.id, leadHref: leadUrl(r), customer: r.customerName,
        sub: [r.code, r.travelStart ? fmtDate(r.travelStart) : r.travelDateText, r.pax ? `${paxText(r)} khách` : "", REQUEST_STATUS_LABEL[r.status]].filter(Boolean).join(" · "),
        due: !r.nextFollowUpAt ? "chưa hẹn" : late > 0 ? `quá ${late} ngày` : "hôm nay", overdue: late > 0, quoted: hasQuote(r), streak: noReplyStreak(fus),
        lastFeedback: lastFeedback(fus), travelStart: r.travelStart, travelDateText: r.travelDateText,
        contact: canMessageCustomer(user) ? { phone: r.phone, email: r.email, name: r.customerName } : undefined,
      };
    });
  return { today, items };
}
