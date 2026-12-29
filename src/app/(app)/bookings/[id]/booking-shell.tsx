import { partnerOptions } from "@/lib/data/customers";
import { ChannelTag } from "@/components/channel-tag";
import { cancelFeeOf } from "@/lib/domain/cancel-policy";
import { Lock } from "lucide-react";
import { cookies } from "next/headers";
import { PanelSheetButton, SidePanelFrame } from "@/components/side-panel";
import { PANEL_COOKIE, parsePanelPref } from "@/lib/side-panel";
import { AutoRefresh } from "@/components/live";
import { PageBody, PageHeader } from "@/components/page-header";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { TripBar } from "@/components/trip-bar";
import { handoffChecks } from "@/lib/data/handoff";
import { markTripRead } from "@/lib/data/notifications";
import { bookingMoneyVars } from "@/lib/data/trip-message";
import { computeView, db, type CoreDB } from "@/lib/data/repo";
import { headCount } from "@/lib/domain/guests";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { messageVars } from "@/lib/domain/message";
import { clientName } from "@/lib/domain/user-name";
import { serviceHealth } from "@/lib/domain/ops";
import { bookingStage, nextStep } from "@/lib/domain/trip";
import type { Booking, User } from "@/lib/domain/types";
import { canMessageCustomer, canChangeCode, canEditBookingSales, canEditClosedAt, canReassignBookingSales, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { tripBarProps } from "@/lib/trip-bar-data";
import { cn } from "@/lib/utils";
import { TripActivity } from "../../_trip/activity";
import { bookingPanel } from "./booking-panel";
import { EditBookingDialog, SendToOpsButton } from "./booking-actions";
import { BookingMoreMenu, type CancelInfo } from "./booking-cancel";
import { ConfirmHoldButton } from "./booking-hold";
import { Pill, type PillTone } from "@/components/lean";
import { OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { CANCEL_REASON_LABEL, DEPOSIT_STATE_LABEL, cancelPlan, depositState, holdLate, isHolding, saleLabel } from "@/lib/domain/booking-state";
import { cancelMoney, inBookingCurrency } from "@/lib/domain/finance";
import { isAwaitingConfirm } from "@/lib/domain/finance/txn";
import { rowsOf } from "@/lib/data/core-cache";

/**
 * Khung chung của mọi mục trong 1 booking (/bookings/<id>/*), giữ nguyên vị trí khi chuyển mục:
 * đầu trang dính (Bookings › khách + hàng mục)
 * → thanh chuyến đi (khách, trạng thái, số booking, code, ngày, người phụ trách + thao tác) → mục con
 * → nội dung mục. → Internal notes · Activity log (cuối mọi mục,
 * và cả trong panel phải SidePanelFrame cùng Việc cần làm · Khách & lưu ý).
 * Thao tác riêng của từng mục (In, Hoàn tất tour…) nằm ở hàng PageActions đầu nội dung.
 */
export async function BookingShell({ user, b, children }: { user: User; b: Booking; children: React.ReactNode }) {
  const d = await db();
  const today = todayISO();
  const r = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  await markTripRead(user.id, { requestId: r?.id, bookingId: b.id });
  const users = new Map(d.users.map((u) => [u.id, u]));
  const view = computeView(d, b, today);
  const f = view.finance;
  const stage = bookingStage(b, today);
  const step = nextStep(stage, { receivable: f.receivable, quoteSent: !!r?.quoteSentAt });
  const editBk = canEditBookingSales(user, b);
  const issues = checkTourCode(b.code, { start: b.startDate, days: diffDays(b.startDate, b.endDate) + 1, pax: b.adults + b.children });
  const bar = await tripBarProps(user, b, "overview");
  const templates = d.messageTemplates.filter((t) => t.active);
  // Điều hành / marketing không liên hệ khách
  const canMessage = canMessageCustomer(user);
  const salesUser = users.get(b.salesId);
  const msgVars = messageVars({
    customer: b.customerName,
    sales: salesUser && clientName(salesUser),
    bookingNo: b.bookingNo,
    startDate: b.startDate,
    endDate: b.endDate,
    pax: headCount(b),
    days: diffDays(b.startDate, b.endDate) + 1,
    ...(await bookingMoneyVars(d, b, today)),
  });
  // Sales phụ trách / hỗ trợ hiện tại vẫn có trong danh sách dù đã khoá / rời team (không thì lưu form sẽ gỡ mất)
  const salesList = d.users
    .filter((u) => isSalesTeam(u) || u.id === b.salesId || u.id === b.supportSalesId)
    .map((u) => ({ id: u.id, name: isSalesTeam(u) ? u.name : `${u.name} (không còn trong team Sales)`, tag: u.codeTag, salesCode: u.salesCode }));
  // Gửi điều hành: nút ở đầu trang khi chưa gửi
  const sendOk = step.kind === "send_to_ops" && b.opsStatus === "NOT_SENT" && editBk;
  const holding = isHolding(b);
  // Đang đi: ngày thứ mấy của chuyến
  const tripDay = today >= b.startDate && today <= b.endDate && b.status !== "CANCELLED" ? { n: diffDays(b.startDate, today) + 1, of: diffDays(b.startDate, b.endDate) + 1 } : undefined;
  const noteCount = d.internalNotes.filter((n) => n.bookingId === b.id).length + d.opsLogs.filter((l) => l.bookingId === b.id && l.manual).length;
  // Đầu trang chỉ 1 trạng thái: gộp trạng thái booking + điều hành (+ số dịch vụ đã xác nhận / ngày thứ mấy)
  const svc = serviceHealth(d.services.filter((s) => s.bookingId === b.id), b);
  const dep = depositState(f);
  const pill: { tone: PillTone; label: string } =
    b.status === "CANCELLED" ? { tone: "red", label: "Đã huỷ" }
    : holding ? { tone: holdLate(b.holdUntil!, today) && dep !== "WAITING" ? "red" : "amber", label: `${saleLabel(b, dep, today)} · ${b.opsStatus === "NOT_SENT" ? "chưa gửi điều hành" : svc.total ? `${svc.booked}/${svc.total} dịch vụ xác nhận` : "đang điều"}` }
    : b.opsStatus === "COMPLETED" ? { tone: "green", label: "Hoàn tất tour" }
    : b.opsStatus === "NOT_SENT" ? { tone: dep === "PAID" ? "gray" : "amber", label: dep === "PAID" ? "Chưa gửi điều hành" : `${DEPOSIT_STATE_LABEL[dep]} · chưa gửi điều hành` }
    : tripDay ? { tone: "blue", label: `Đang đi · ngày ${tripDay.n}/${tripDay.of}` }
    : f.ended ? { tone: "amber", label: "Đã kết thúc · chưa hoàn tất" }
    : { tone: svc.ok ? "green" : "amber", label: svc.outside ? `Đang điều · ${svc.outside} dịch vụ ngoài ngày tour` : svc.total ? `Đang điều · ${svc.booked}/${svc.total} xác nhận` : OPS_STATUS_LABEL.IN_PROGRESS };
  const pillTitle = `${saleLabel(b, dep, today)} · Điều hành: ${OPS_STATUS_LABEL[b.opsStatus]}`;

  const panel = await bookingPanel({ user, b, r, paid: f.paid, awaiting: f.awaiting, noteCount, today });

  return (
    <SidePanelFrame sections={panel} initial={parsePanelPref((await cookies()).get(PANEL_COOKIE)?.value)}>
      {/* Bản in của từng mục có tiêu đề riêng */}
      <div className="contents print:hidden">
        <PageHeader title={b.customerName} crumbs={[{ href: "/bookings", label: "Bookings" }]} bodyTitle />
      </div>
      <PageBody>
        <AutoRefresh watch={`trip:${b.id}${r ? `,${r.id}` : ""}`} />
        <TripBar
          {...bar}
          link={bar.link ? { ...bar.link, label: "Request gốc" } : undefined}
          active={undefined}
          actions={
            <>
              <PanelSheetButton count={noteCount} />
              {editBk && <EditBookingDialog b={b} partners={partnerOptions(d)} sales={salesList} codeLocked={!canChangeCode(user, b)} closedAtLocked={!canEditClosedAt(user, b)} canReassign={canReassignBookingSales(user) && b.opsStatus !== "COMPLETED" && !b.commissionSnapshot} usdRate={d.settings.usdRate} />}
              {holding && editBk && <ConfirmHoldButton id={b.id} today={today} sent={b.opsStatus !== "NOT_SENT"} variant={sendOk ? "outline" : undefined} />}
              {sendOk && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} checks={handoffChecks(d, b, f)} />}
              {canMessage && templates.length > 0 && (
                <SendMessageDialog
                  templates={templates}
                  vars={msgVars}
                  stage={stage}
                  phone={b.phone ?? r?.phone}
                  email={b.email ?? r?.email}
                  target={{ bookingId: b.id }}
                />
              )}
              {editBk && b.opsStatus !== "COMPLETED" && <BookingMoreMenu c={cancelInfo(d, b, today)} />}
            </>
          }
          badges={
            <>
              <Pill tone={pill.tone} title={pillTitle}>{pill.label}</Pill>
              <ChannelTag channel={b.channel} partner={d.customers.find((c) => c.id === b.partnerId)?.name} />
              {b.status === "CANCELLED" && b.cancelReason && <span className="text-xs text-muted-foreground">{b.cancelledAt && `${fmtDate(b.cancelledAt)} · `}{CANCEL_REASON_LABEL[b.cancelReason]}</span>}
              {b.opsStatus !== "NOT_SENT" && <span className="text-muted-foreground" title="Đã gửi điều hành: code tour đã khoá"><Lock className="size-3.5" /><span className="sr-only">code tour đã khoá</span></span>}
              {issues.length > 0 && <span className="text-xs text-amber-700">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
            </>
          }
        />

        {children}
        <TripActivity user={user} r={r} b={b} place="page" />
      </PageBody>
    </SidePanelFrame>
  );
}

/** Số liệu cho hộp thoại Huỷ / Khôi phục (hậu quả báo trước khi bấm) */
function cancelInfo(d: CoreDB, b: Booking, today: string): CancelInfo {
  const services = rowsOf(d.services, "bookingId", b.id);
  const paidFor = new Set(services.filter((s) => rowsOf(d.supplierPayments, "opsServiceId", s.id).length).map((s) => s.id));
  const plan = cancelPlan(services, b.opsStatus !== "NOT_SENT", (id) => paidFor.has(id));
  // Chỉ dịch vụ NCC đã xác nhận mới có phí huỷ
  const fees = plan.ask.filter((s) => s.status === "BOOKED").map((s) => cancelFeeOf(s, d.suppliers.find((x) => x.id === s.supplierId)?.cancelPolicy, 0, today)), known = fees.filter((x) => x.why);
  const waiting = rowsOf(d.finTxns, "bookingId", b.id).filter((t) => t.kind === "CUSTOMER_IN" && isAwaitingConfirm(t) && !t.flagNote).reduce((t, x) => t + inBookingCurrency(b, x), 0);
  const cancelledWithSupplier = new Set((b.cancelUndo ?? []).filter((u) => !u.dropped).map((u) => u.id));
  return {
    id: b.id, currency: b.currency ?? "VND", cancelled: b.status === "CANCELLED",
    received: cancelMoney(b, rowsOf(d.payments, "bookingId", b.id)).paid + waiting,
    supplierFee: { total: known.reduce((t, x) => t + x.fee, 0), known: known.length, unknown: fees.length - known.length },
    ask: plan.ask.length, drop: plan.drop.length, rebook: services.filter((s) => s.status === "CANCELLED" && cancelledWithSupplier.has(s.id)).length,
    reason: b.cancelReason, note: b.cancelNote, fee: b.cancelFee,
    hold: isHolding(b) ? { until: b.holdUntil!, start: b.startDate, today, request: !!b.requestId } : undefined,
  };
}

/** Hàng thao tác riêng của 1 mục (In, Hoàn tất tour…): luôn ở đầu nội dung, canh phải */
export function PageActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 print:hidden", className)}>{children}</div>;
}
