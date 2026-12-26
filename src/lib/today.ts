import { isHolding } from "./domain/booking-state";
import { headCount } from "./domain/guests";
import { money, pct } from "./format";
import { fmtInv } from "./domain/invoice";
import { depositMet, isImportCostLine } from "./domain/suppliers";
import { addDays, diffDays, vnDay } from "./domain/dates";
import { bookingUrl, quoteHref, requestUrl } from "./trip-nav";
import type { BookingFinance } from "./domain/finance";
import type { Booking, FollowUp, ISODate, Lead, OpsService, SupplierPayment, Traveller, User } from "./domain/types";
import { followUpContext, noReplyStreak } from "./domain/follow-up";
import { isOpenRequest } from "./domain/request-list";
import { checklistDue, departureChecklist, holdExpiring, passportExpiring } from "./domain/ops";
import { flightsOnDay, hasArrivalAndDeparture, type Flight } from "./domain/flights";
import type { Quote } from "./domain/quote";
import { can, canSeeBooking, canSeeRequest, isManagerRole, managesSales } from "./rbac";

/**
 * Trang "Hôm nay": danh sách việc cần làm theo vai trò, sắp theo độ gấp.
 * Hàm thuần (không đọc DB) để test được.
 */
/** Nhắc hạn giữ chỗ của booking trước bao nhiêu ngày */
const HOLD_REMIND_DAYS = 3;
/** Nhắc cut-off trước bao nhiêu ngày */
export const CUTOFF_DAYS = 3;

export type TaskKind =
  | "confirmed"
  | "hold"
  | "new_lead"
  | "follow_up"
  | "payment"
  | "send_to_ops"
  | "guest_info"
  | "flight"
  | "ops_pending"
  | "ncc_change"
  | "ops_close"
  | "ops_unassigned"
  | "supplier_hold"
  | "checklist"
  | "cutoff"
  | "import_cost"
  | "margin"
  | "departing"
  | "review";

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  confirmed: "Khách xác nhận",
  hold: "Giữ chỗ",
  new_lead: "Request mới",
  follow_up: "Follow-up",
  payment: "Thu tiền",
  send_to_ops: "Gửi điều hành",
  guest_info: "Thông tin đoàn",
  flight: "Đón / tiễn bay",
  ops_pending: "Dịch vụ chưa xác nhận",
  ncc_change: "Cần đổi / huỷ với NCC",
  ops_close: "Hoàn tất tour",
  ops_unassigned: "Chưa phân công điều hành",
  supplier_hold: "Giữ chỗ / hạn cọc NCC",
  cutoff: "Cut-off",
  import_cost: "Chi phí chưa chi tiết",
  checklist: "Trước khởi hành",
  margin: "Margin bất thường",
  departing: "Sắp khởi hành",
  review: "Xin review",
};

export interface Task {
  key: string;
  kind: TaskKind;
  title: string;
  detail: string;
  href: string;
  /** Ngày hạn (để sắp xếp + hiện "quá hạn N ngày") */
  due?: ISODate;
  /** 0 = gấp nhất */
  urgency: 0 | 1 | 2;
  /** Người phụ trách việc này (sales của request / booking, điều hành phụ trách) — quản lý xem việc của ai */
  ownerId?: string;
  /** Chuyến đi (booking / request) — gộp các việc cùng chuyến */
  tripId?: string;
  /** Danh sách chi tiết (vd các mục còn thiếu trước khởi hành) */
  items?: string[];
  /** Request mới / follow-up: request để ghi nhanh từ Dashboard + số lần khách chưa phản hồi liên tiếp */
  requestId?: string;
  noReplyStreak?: number;
}

/** Nhóm việc theo mảng — lọc nhanh ở trang Hôm nay */
export type TaskSide = "sales" | "ops" | "review";
export const TASK_SIDE_LABEL: Record<TaskSide, string> = { sales: "Bán hàng", ops: "Điều hành", review: "Cần rà" };
export const TASK_SIDE: Record<TaskKind, TaskSide> = {
  confirmed: "sales", hold: "sales", new_lead: "sales", follow_up: "sales", payment: "sales", send_to_ops: "sales", guest_info: "sales", departing: "sales", review: "sales",
  flight: "ops", ops_pending: "ops", ncc_change: "ops", ops_close: "ops", ops_unassigned: "ops", supplier_hold: "ops", checklist: "ops", cutoff: "ops", import_cost: "ops",
  margin: "review",
};

export interface TodayInput {
  user: User;
  today: ISODate;
  requests: Lead[];
  bookings: Booking[];
  finance: Map<string, BookingFinance>;
  /** Báo giá (để nhắc chốt booking khi khách đã xác nhận chương trình) */
  quotes?: Pick<Quote, "id" | "requestId" | "bookingId" | "revision" | "status" | "customerConfirmedAt" | "customerConfirmName" | "customerConfirmNote" | "viewCount" | "sentAt">[];
  /** Lịch sử follow-up (ngữ cảnh cho việc follow-up: lần thứ mấy, feedback gần nhất) */
  followUps?: Pick<FollowUp, "requestId" | "feedback" | "noReply">[];
  /** Dịch vụ điều hành + danh sách đoàn (để nhắc giữ chỗ, hạn cọc NCC, checklist trước khởi hành) */
  services?: OpsService[];
  /** Đã trả NCC (đủ cọc thì hết nhắc hạn cọc) */
  supplierPayments?: Pick<SupplierPayment, "opsServiceId" | "amount">[];
  travellers?: Pick<Traveller, "bookingId" | "name" | "passportNo" | "passportExpiry" | "visaStatus">[];
  /** Chuyến bay của đoàn (nhắc đón / tiễn, thiếu chuyến bay) */
  flights?: Flight[];
}

/** Nhắc sales xin thông tin đoàn khi còn ≤ N ngày khởi hành */
export const GUEST_INFO_DAYS = 30;
/** Lời khách nhắn kèm lúc xác nhận */
const said = (note?: string) => (note?.trim() ? ` · khách nhắn “${note.trim().replace(/\s+/g, " ").slice(0, 160)}${note.trim().length > 160 ? "…" : ""}”` : "");
const fmtDay = (d: ISODate) => d.split("-").reverse().slice(0, 2).join("/");
const isManager = (u: User) => managesSales(u);
const tripHref = (b: Booking) => `/bookings/${b.id}`;
const label = (name: string, code?: string) => (code ? `${name} · ${code}` : name);

export function todayTasks({ user, today, requests, bookings, finance, quotes = [], services = [], supplierPayments = [], travellers = [], flights = [], followUps = [] }: TodayInput): Task[] {
  const supplierPaid = new Map<string, number>();
  for (const p of supplierPayments) supplierPaid.set(p.opsServiceId, (supplierPaid.get(p.opsServiceId) ?? 0) + p.amount);
  const tasks: Task[] = [];
  const mgr = isManager(user);
  const isSales = user.role === "SALES";
  const isOps = user.role === "OPERATOR" || user.role === "OPS_MANAGER" || user.role === "ADMIN" || isManagerRole(user.role);
  const mineB = (b: Booking) => b.salesId === user.id || b.supportSalesId === user.id;
  const live = bookings.filter((b) => b.status !== "CANCELLED" && canSeeBooking(user, b));
  const days = (date: ISODate) => diffDays(today, date); // >0: còn N ngày, <0: quá hạn
  const reqById = new Map(requests.map((r) => [r.id, r]));
  const bkById = new Map(bookings.map((b) => [b.id, b]));

  // 0. Khách đã bấm xác nhận chương trình nhưng chưa chốt booking (không nhắc thêm lần nữa ở follow-up)
  const confirmed = new Set<string>();
  for (const q of quotes) {
    if (!q.customerConfirmedAt || (q.bookingId ? q.status !== "SENT" : q.status !== "SENT" && q.status !== "ACCEPTED")) continue;
    // Chương trình của booking: khách xác nhận bản chưa phải revision chính → sales đặt làm revision chính
    if (q.bookingId) {
      const b = bkById.get(q.bookingId);
      if (!b || b.status === "CANCELLED" || b.acceptedQuoteId === q.id || !canSeeBooking(user, b)) continue;
      if (isSales ? !mineB(b) : !mgr) continue;
      tasks.push({
        key: `conf-${q.id}`, kind: "confirmed", urgency: 0, due: vnDay(q.customerConfirmedAt), href: quoteHref(q),
        title: label(b.customerName, b.code), detail: `${q.customerConfirmName ?? "Khách"} đã xác nhận chương trình RV${q.revision} — đặt làm revision chính nếu dùng bản này${said(q.customerConfirmNote)}`,
      });
      continue;
    }
    const r = requests.find((x) => x.id === q.requestId);
    if (!r || r.bookingId || r.status === "LOST" || !canSeeRequest(user, r)) continue;
    if (isSales ? r.salesId !== user.id : !mgr) continue;
    confirmed.add(r.id);
    tasks.push({
      key: `conf-${q.id}`, kind: "confirmed", urgency: 0, due: vnDay(q.customerConfirmedAt), href: quoteHref(q),
      title: label(r.customerName, r.code), detail: `${q.customerConfirmName ?? "Khách"} đã xác nhận RV${q.revision} — liên hệ nhận cọc và chốt booking${said(q.customerConfirmNote)}`,
    });
  }

  // 1. Request mới: sales → của mình chưa liên hệ; quản lý/marketing → chưa chia sales
  for (const r of requests) {
    if (r.status !== "NEW" || !canSeeRequest(user, r)) continue;
    if (isSales ? r.salesId === user.id : can(user, "request.assign") && !r.salesId) {
      tasks.push({
        key: `lead-${r.id}`, kind: "new_lead", urgency: 0, due: r.receivedAt, href: requestUrl(r),
        title: label(r.customerName, r.code),
        detail: r.salesId ? "Chưa liên hệ — liên hệ trong 1–2 giờ" : "Chưa chia cho sales",
        requestId: r.salesId === user.id ? r.id : undefined,
      });
    }
  }

  // 2. Follow-up: sales → của mình đến hạn, hoặc đang làm dở mà chưa hẹn; quản lý → toàn đội, chỉ quá hạn
  if (isSales || mgr) {
    for (const r of requests) {
      if (!isOpenRequest(r) || confirmed.has(r.id) || (!r.nextFollowUpAt && (r.status === "NEW" || !isSales)) || !canSeeRequest(user, r)) continue;
      if (isSales && r.salesId !== user.id) continue;
      const n = r.nextFollowUpAt ? days(r.nextFollowUpAt) : 0;
      if (isSales ? n > 0 : n >= 0) continue;
      // Hẹn đúng hạn giữ chỗ: đã có việc Giữ chỗ của booking
      const held = r.bookingId ? bkById.get(r.bookingId) : undefined;
      if (held && isHolding(held) && r.nextFollowUpAt && r.nextFollowUpAt >= held.holdUntil!) continue;
      const fus = followUps.filter((f) => f.requestId === r.id);
      const q = quotes
        .filter((x) => x.requestId === r.id && (x.status === "SENT" || x.status === "ACCEPTED"))
        .sort((a, b) => b.revision - a.revision)[0];
      const sent = q?.sentAt ? vnDay(q.sentAt) : undefined;
      tasks.push({
        key: `fu-${r.id}`, kind: "follow_up", urgency: n < 0 ? 0 : 1, due: r.nextFollowUpAt, href: requestUrl(r, "follow-up"),
        title: label(r.customerName, r.code),
        detail: followUpContext(fus, q ? { revision: q.revision, viewCount: q.viewCount, sentDays: sent ? diffDays(sent, today) : undefined } : null),
        requestId: r.id, noReplyStreak: noReplyStreak(fus),
      });
    }
  }

  // 3. Giữ chỗ sắp / đã hết hạn: sales chốt, gia hạn hoặc huỷ; quản lý chỉ thấy khi quá hạn. Khách báo đã trả thì chờ Kế toán
  if (isSales || mgr) {
    for (const b of live) {
      if (!isHolding(b) || (isSales && !mineB(b)) || (finance.get(b.id)?.awaiting ?? 0) > 0) continue;
      const n = days(b.holdUntil!);
      if (isSales ? n > HOLD_REMIND_DAYS : n >= 0) continue;
      tasks.push({
        key: `keep-${b.id}`, kind: "hold", urgency: n <= 0 ? 0 : 1, due: b.holdUntil, href: tripHref(b),
        title: label(b.customerName, b.code), detail: n < 0 ? "Quá hạn giữ chỗ, khách chưa cọc: gia hạn, chốt hoặc huỷ" : "Sắp hết giữ chỗ, khách chưa cọc: thu cọc hoặc gia hạn",
      });
    }
  }

  // 3b. Thu tiền: đợt quá hạn / sắp đến hạn (≤ 3 ngày); đang giữ chỗ thì việc ở trên đã gồm
  if (isSales || mgr) {
    for (const b of live) {
      if ((isSales && !mineB(b)) || isHolding(b)) continue;
      const f = finance.get(b.id);
      const open = (f?.dues ?? []).filter((x) => x.state !== "PAID" && !x.waiting && days(x.dueDate) <= 3);
      if (open.length === 0 || (mgr && !isSales && !open.some((x) => x.state === "OVERDUE"))) continue;
      const first = open[0];
      // Invoice USD: nói đúng số USD khách đang thấy trên invoice
      const amount = open.every((x) => x.currency === "USD") ? fmtInv("USD", open.reduce((t, x) => t + x.owed, 0)) : `${money(open.reduce((t, x) => t + x.remaining, 0))}đ`;
      tasks.push({
        key: `pay-${b.id}`, kind: "payment", urgency: days(first.dueDate) < 0 ? 0 : 1, due: first.dueDate, href: tripHref(b),
        title: label(b.customerName, b.code),
        detail: `${first.label}: còn ${amount}`,
      });
    }
  }

  // 4. Đã chốt nhưng chưa gửi điều hành
  if (isSales || mgr) {
    for (const b of live) {
      if (b.opsStatus !== "NOT_SENT" || (isSales && b.salesId !== user.id)) continue;
      const n = days(b.startDate);
      if (n < 0 || (!isSales && n > 14)) continue;
      tasks.push({
        key: `ops-${b.id}`, kind: "send_to_ops", urgency: n <= 14 ? 0 : 2, due: b.startDate, href: tripHref(b),
        title: label(b.customerName, b.code), detail: `Chưa gửi điều hành · khởi hành ${n === 0 ? "hôm nay" : `sau ${n} ngày`}`,
      });
    }
  }

  // 5. Điều hành: dịch vụ chưa xác nhận cho tour ≤ 14 ngày; tour đã xong mà chưa chốt
  //    Booking đã phân công → chỉ người phụ trách thấy (quản lý thấy tất cả)
  if (isOps && can(user, "ops.edit")) {
    for (const b of live) {
      if (b.opsStatus === "IN_PROGRESS" && !b.opsOwnerId && can(user, "ops.edit_all")) {
        tasks.push({
          key: `own-${b.id}`, kind: "ops_unassigned", urgency: days(b.startDate) <= 14 ? 0 : 2, due: b.startDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code), detail: `Chưa có điều hành phụ trách · khách đến ${fmtDay(b.startDate)}`,
        });
      }
      if (b.opsOwnerId && b.opsOwnerId !== user.id && user.role === "OPERATOR") continue;
      const svs = services.filter((x) => x.bookingId === b.id && x.status !== "CANCELLED");
      // D24: bản Booking form mới đổi / bỏ dòng đã đặt → xử lý với NCC trước tiên
      const ncc = svs.filter((x) => x.pendingAction);
      if (ncc.length && b.opsStatus === "IN_PROGRESS") {
        tasks.push({
          key: `ncc-${b.id}`, kind: "ncc_change", urgency: 0, due: b.startDate, href: `/bookings/${b.id}/ops`, ownerId: b.opsOwnerId,
          title: label(b.customerName, b.code), detail: `Booking form mới: ${ncc.length} dịch vụ cần đổi / huỷ với NCC`,
          items: ncc.map((x) => `${x.pendingAction === "CHANGE" ? "Đổi" : "Huỷ"}: ${x.description}${x.supplierName ? ` (${x.supplierName})` : ""}`),
        });
      }
      for (const sv of svs) {
        if (holdExpiring(sv, today, 2)) {
          tasks.push({
            key: `hold-${sv.id}`, kind: "supplier_hold", urgency: 0, due: sv.holdUntil, href: `/bookings/${b.id}/ops`,
            title: label(b.customerName, b.code), detail: `${sv.supplierName ?? "NCC"} giữ chỗ “${sv.description}” đến ${fmtDay(sv.holdUntil!)} — chốt hoặc gia hạn`,
          });
        } else if (sv.depositDue && days(sv.depositDue) <= 3 && !depositMet(sv.unitPrice * sv.quantity, supplierPaid.get(sv.id) ?? 0)) {
          tasks.push({
            key: `dep-${sv.id}`, kind: "supplier_hold", urgency: days(sv.depositDue) <= 0 ? 0 : 1, due: sv.depositDue, href: `/bookings/${b.id}/ops`,
            title: label(b.customerName, b.code), detail: `Hạn cọc ${sv.supplierName ?? "NCC"}: “${sv.description}”`,
          });
        }
      }
      if (b.opsStatus === "IN_PROGRESS" && checklistDue(b.startDate, today, 7)) {
        const f0 = finance.get(b.id);
        const miss = departureChecklist({ booking: b, travellers: travellers.filter((t) => t.bookingId === b.id), flights: flights.filter((x) => x.bookingId === b.id), services: svs, paid: f0?.paid ?? 0, supplierPaid, today }).filter((c) => !c.ok);
        if (miss.length) {
          tasks.push({
            key: `chk-${b.id}`, kind: "checklist", urgency: days(b.startDate) <= 3 ? 0 : 1, due: b.startDate, href: `/bookings/${b.id}/ops`,
            title: label(b.customerName, b.code), detail: `Khách đến ${fmtDay(b.startDate)} · còn thiếu ${miss.length} mục`, items: miss.map((m) => m.label),
          });
        }
      }
      // Đón / tiễn bay hôm nay và ngày mai (giờ địa phương như trên vé)
      if (b.opsStatus !== "NOT_SENT") {
        const fs = flights.filter((x) => x.bookingId === b.id);
        for (const [day, urg] of [[today, 0], [addDays(today, 1), 1]] as const) {
          const { pickups, dropoffs } = flightsOnDay(fs, day);
          const when = day === today ? "Hôm nay" : "Ngày mai";
          for (const [x, kind] of [...pickups.map((x) => [x, "Đón"] as const), ...dropoffs.map((x) => [x, "Tiễn"] as const)]) {
            tasks.push({
              key: `flt-${x.id}-${kind}`, kind: "flight", urgency: urg, due: day, href: `/bookings/${b.id}/ops`,
              title: label(b.customerName, b.code),
              detail: kind === "Đón" ? `${when} đón bay ${x.flightNo} · hạ cánh ${x.arrAirport} ${x.arrTime}` : `${when} tiễn bay ${x.flightNo} · cất cánh ${x.depAirport} ${x.depTime}`,
            });
          }
        }
      }
      // Chưa nhập cut-off: booking đang điều, khởi hành trong 30 ngày
      if (!b.cutOffDate && b.opsStatus === "IN_PROGRESS" && days(b.startDate) >= 0 && days(b.startDate) <= 30) {
        tasks.push({
          key: `nocod-${b.id}`, kind: "cutoff", urgency: days(b.startDate) <= 7 ? 0 : 1, due: b.startDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code), detail: `Chưa nhập ngày cut-off — khách đến ${fmtDay(b.startDate)}`,
        });
      }
      // Cut-off (COD): hạn chốt với NCC — nhắc trước CUTOFF_DAYS ngày tới khi tour khởi hành
      if (b.cutOffDate && b.opsStatus !== "COMPLETED" && days(b.cutOffDate) <= CUTOFF_DAYS && days(b.startDate) >= 0) {
        const c = days(b.cutOffDate);
        tasks.push({
          key: `cod-${b.id}`, kind: "cutoff", urgency: c <= 1 ? 0 : 1, due: b.cutOffDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code),
          detail: c < 0 ? `Đã quá cut-off ${fmtDay(b.cutOffDate)} — khách đến ${fmtDay(b.startDate)}` : `Cut-off ${c === 0 ? "hôm nay" : fmtDay(b.cutOffDate)} — chốt dịch vụ với NCC`,
        });
      }
      // Tour sắp đi mà chi phí vẫn chỉ là 1 dòng tổng import từ sheet (chưa có chi tiết dịch vụ)
      if (b.opsStatus !== "COMPLETED" && days(b.startDate) >= 0 && days(b.startDate) <= 14 && svs.length > 0 && svs.every(isImportCostLine)) {
        tasks.push({
          key: `imp-${b.id}`, kind: "import_cost", urgency: days(b.startDate) <= 3 ? 0 : 2, due: b.startDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code), detail: `Khách đến ${fmtDay(b.startDate)} · chi phí vẫn là tổng từ sheet — nhập dịch vụ chi tiết (hoặc giữ nếu còn điều trên sheet)`,
        });
      }
      const f = finance.get(b.id);
      const n = days(b.startDate);
      if (b.opsStatus === "IN_PROGRESS" && f && f.pendingServices > 0 && n >= 0 && n <= 14) {
        tasks.push({
          key: `pend-${b.id}`, kind: "ops_pending", urgency: n <= 3 ? 0 : 1, due: b.startDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code), detail: `${f.pendingServices} dịch vụ chờ xác nhận · khởi hành ${n === 0 ? "hôm nay" : `sau ${n} ngày`}`,
        });
      }
      if (b.opsStatus === "IN_PROGRESS" && diffDays(b.endDate, today) > 0 && !isHolding(b)) {
        tasks.push({
          key: `close-${b.id}`, kind: "ops_close", urgency: 1, due: b.endDate, href: `/bookings/${b.id}/ops`,
          title: label(b.customerName, b.code), detail: "Tour đã kết thúc — nhập đủ chi phí, trả NCC rồi Hoàn tất tour",
        });
      }
    }
  }

  // 6. Margin bất thường (người xem được lợi nhuận toàn công ty)
  if (can(user, "finance.view_all")) {
    for (const b of live) {
      const f = finance.get(b.id);
      if (!f?.marginFlag) continue;
      tasks.push({
        key: `mg-${b.id}`, kind: "margin", urgency: 1, href: `/bookings/${b.id}/ops`,
        title: label(b.customerName, b.code),
        detail: `Margin ${pct(f.marginPct)} — ${f.marginFlag === "HIGH" ? "cao, có thể thiếu chi phí" : `thấp hơn mức tối thiểu ${f.minMargin}%`}`,
      });
    }
  }

  // 7. Sales (người liên hệ khách — điều hành không chat với khách):
  //    xin thông tin đoàn (≤ 30 ngày), gửi xác nhận cuối + nhắc khách trước khi đi (≤ 7 ngày), xin review sau tour (≤ 3 ngày)
  if (isSales) {
    for (const b of live) {
      if (!mineB(b) || isHolding(b)) continue;
      const n = days(b.startDate);
      if (n >= 0 && n <= GUEST_INFO_DAYS) {
        const ts = travellers.filter((t) => t.bookingId === b.id);
        const pax = headCount(b);
        const miss = [
          ts.length < pax && `danh sách khách ${ts.length}/${pax}`,
          ts.some((t) => !t.passportNo?.trim()) && "số hộ chiếu",
          passportExpiring(ts, b.startDate).length > 0 && "hộ chiếu sắp hết hạn",
          !hasArrivalAndDeparture(flights.filter((x) => x.bookingId === b.id)) && "chuyến bay đến / về",
          ts.some((t) => !t.visaStatus) && "visa",
        ].filter(Boolean);
        if (miss.length) {
          tasks.push({
            key: `gi-${b.id}`, kind: "guest_info", urgency: n <= 7 ? 0 : 1, due: b.startDate, href: bookingUrl(b, "travellers"),
            title: label(b.customerName, b.code), detail: `Khách đến ${fmtDay(b.startDate)} · xin khách: ${miss.join(", ")}`,
          });
        }
      }
      if (n >= 0 && n <= 7) {
        const final = !b.finalConfirmationAt && b.opsStatus !== "NOT_SENT";
        tasks.push({
          key: `dep-${b.id}`, kind: "departing", urgency: final ? 1 : 2, due: b.startDate, href: final ? `/bookings/${b.id}/ops` : tripHref(b),
          title: label(b.customerName, b.code), detail: `Khách đến ${n === 0 ? "hôm nay" : `sau ${n} ngày`} — ${final ? "gửi xác nhận cuối cho khách rồi đánh dấu ở Phiếu điều tour, nhắc khách" : "nhắc khách"}`,
        });
      }
      const after = diffDays(b.endDate, today);
      if (after >= 1 && after <= 3) {
        tasks.push({
          key: `rv-${b.id}`, kind: "review", urgency: 2, due: b.endDate, href: tripHref(b),
          title: label(b.customerName, b.code), detail: "Tour vừa kết thúc — cảm ơn khách, xin review",
        });
      }
    }
  }

  // Gắn người phụ trách + chuyến đi cho từng việc (theo id trong href)
  for (const t of tasks) {
    const bid = t.href.match(/\/bookings\/([^/?#]+)/)?.[1];
    const b = bid ? bkById.get(bid) : undefined;
    const rid = !b ? t.href.match(/\/requests\/([^/?#]+)/)?.[1] : undefined;
    const r = rid ? reqById.get(rid) : undefined;
    t.tripId ??= b?.id ?? r?.id;
    if (t.ownerId === undefined) t.ownerId = b ? (TASK_SIDE[t.kind] === "ops" ? b.opsOwnerId : b.salesId) : r?.salesId;
  }
  return tasks.sort((a, b) => a.urgency - b.urgency || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
}

/** "Quá hạn 3 ngày" / "Hôm nay" / "Ngày mai" / "Còn 2 ngày" */
export function dueLabel(due: ISODate | undefined, today: ISODate): { text: string; tone: "red" | "amber" | "gray" } | null {
  if (!due) return null;
  const n = diffDays(today, due);
  if (n < 0) return { text: `Quá hạn ${-n} ngày`, tone: "red" };
  if (n === 0) return { text: "Hôm nay", tone: "amber" };
  if (n === 1) return { text: "Ngày mai", tone: "amber" };
  return { text: `Còn ${n} ngày`, tone: "gray" };
}
