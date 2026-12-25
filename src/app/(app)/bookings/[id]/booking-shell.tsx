import { Lock, MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cookies } from "next/headers";
import { PanelSheetButton, SidePanelFrame } from "@/components/side-panel";
import { PANEL_COOKIE, parsePanelPref } from "@/lib/side-panel";
import { NotesAutoRefresh } from "@/components/internal-notes-client";
import { PageBody, PageHeader } from "@/components/page-header";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { TripBar } from "@/components/trip-bar";
import { handoffChecks } from "@/lib/data/handoff";
import { markTripRead } from "@/lib/data/notifications";
import { computeView, db } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, todayISO } from "@/lib/domain/dates";
import { messageVars } from "@/lib/domain/message";
import { serviceHealth } from "@/lib/domain/ops";
import { scheduleStatus } from "@/lib/domain/schedule";
import { bookingStage, nextStep } from "@/lib/domain/trip";
import type { Booking, User } from "@/lib/domain/types";
import { canMessageCustomer, canChangeCode, canEditBookingPrice, canEditBookingSales, canReassignBookingSales, canRecordPayment, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { tripBarProps } from "@/lib/trip-bar-data";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripActivity } from "../../_trip/activity";
import { bookingPanel } from "./booking-panel";
import { BookingStatusPill, EditBookingDialog, SendToOpsButton } from "./booking-actions";
import type { PillTone } from "@/components/lean";
import { BOOKING_STATUS_LABEL, OPS_STATUS_LABEL } from "@/lib/domain/labels";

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
  const payOk = canRecordPayment(user, b);
  const issues = checkTourCode(b.code, { start: b.startDate, days: diffDays(b.startDate, b.endDate) + 1, pax: b.adults + b.children });
  const bar = await tripBarProps(user, b, "overview");
  const nextDue = scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), f.paid, today).find((x) => x.state !== "PAID");
  const templates = d.messageTemplates.filter((t) => t.active);
  // Điều hành / marketing không liên hệ khách
  const canMessage = canMessageCustomer(user);
  const msgVars = messageVars({
    customer: b.customerName,
    sales: users.get(b.salesId)?.name,
    bookingNo: b.bookingNo,
    code: b.code,
    startDate: b.startDate,
    endDate: b.endDate,
    pax: b.adults + b.children,
    days: diffDays(b.startDate, b.endDate) + 1,
    total: f.price,
    paid: f.paid,
    nextDue: nextDue ? { amount: nextDue.remaining, dueDate: nextDue.dueDate } : undefined,
    currency: b.currency,
    fxRate: b.fxRate,
  });
  // Sales phụ trách / hỗ trợ hiện tại vẫn có trong danh sách dù đã khoá / rời team (không thì lưu form sẽ gỡ mất)
  const salesList = d.users
    .filter((u) => isSalesTeam(u) || u.id === b.salesId || u.id === b.supportSalesId)
    .map((u) => ({ id: u.id, name: isSalesTeam(u) ? u.name : `${u.name} (không còn trong team Sales)`, tag: u.codeTag, salesCode: u.salesCode }));
  // Gửi điều hành: nút ở đầu trang khi chưa gửi
  const sendOk = step.kind === "send_to_ops" && editBk;
  // Đang đi: ngày thứ mấy của chuyến
  const tripDay = today >= b.startDate && today <= b.endDate && b.status !== "CANCELLED" ? { n: diffDays(b.startDate, today) + 1, of: diffDays(b.startDate, b.endDate) + 1 } : undefined;
  const noteCount = d.internalNotes.filter((n) => n.bookingId === b.id).length + d.opsLogs.filter((l) => l.bookingId === b.id).length;
  // Đầu trang chỉ 1 trạng thái: gộp trạng thái booking + điều hành (+ số dịch vụ đã xác nhận / ngày thứ mấy)
  const svc = serviceHealth(d.services.filter((s) => s.bookingId === b.id), b);
  const pill: { tone: PillTone; label: string } =
    b.status === "CANCELLED" ? { tone: "red", label: BOOKING_STATUS_LABEL.CANCELLED }
    : b.opsStatus === "COMPLETED" ? { tone: "green", label: "Hoàn tất tour" }
    : b.opsStatus === "NOT_SENT" ? { tone: b.status === "PENDING" ? "amber" : "gray", label: b.status === "PENDING" ? "Chưa cọc · chưa gửi điều hành" : "Chưa gửi điều hành" }
    : tripDay ? { tone: "blue", label: `Đang đi · ngày ${tripDay.n}/${tripDay.of}` }
    : f.ended ? { tone: "amber", label: "Đã kết thúc · chưa hoàn tất" }
    : { tone: svc.ok ? "green" : "amber", label: svc.outside ? `Đang điều · ${svc.outside} dịch vụ ngoài ngày tour` : svc.total ? `Đang điều · ${svc.booked}/${svc.total} xác nhận` : OPS_STATUS_LABEL.IN_PROGRESS };
  const pillTitle = `Booking: ${BOOKING_STATUS_LABEL[b.status]} · Điều hành: ${OPS_STATUS_LABEL[b.opsStatus]}`;

  const panel = await bookingPanel({ user, b, r, paid: f.paid, noteCount, today });

  return (
    <SidePanelFrame sections={panel} initial={parsePanelPref((await cookies()).get(PANEL_COOKIE)?.value)}>
      <PageHeader
        title={b.customerName}
        crumbs={[{ href: "/bookings", label: "Bookings" }]}
      />
      <PageBody>
        <NotesAutoRefresh />
        <TripBar
          {...bar}
          people={b.note && b.note.length <= 60 ? b.note : bar.people}
          link={bar.link ? { ...bar.link, label: "Request gốc" } : undefined}
          active={undefined}
          actions={
            <>
              <PanelSheetButton count={noteCount} />
              {editBk && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} priceLocked={!canEditBookingPrice(user, b)} canReassign={canReassignBookingSales(user) && b.opsStatus !== "COMPLETED" && !b.commissionSnapshot} usdRate={d.settings.usdRate} />}
              {sendOk && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} checks={handoffChecks(d, b, f.paid)} />}
              {canMessage && templates.length > 0 && (
                <SendMessageDialog
                  templates={templates}
                  vars={msgVars}
                  stage={stage}
                  phone={b.phone ?? r?.phone}
                  email={b.email ?? r?.email}
                  target={{ bookingId: b.id }}
                  trigger={sendOk ? undefined : <Button size="sm"><MessageSquareText /> Tin nhắn mẫu</Button>}
                />
              )}
            </>
          }
          badges={
            <>
              <BookingStatusPill b={b} tone={pill.tone} label={pill.label} title={pillTitle} canChange={editBk || payOk} />
              {b.opsStatus !== "NOT_SENT" && <span className="text-muted-foreground" title="Đã gửi điều hành: code & giá bán đã khoá"><Lock className="size-3.5" /><span className="sr-only">code & giá đã khoá</span></span>}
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

/** Hàng thao tác riêng của 1 mục (In, Hoàn tất tour…): luôn ở đầu nội dung, canh phải */
export function PageActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 print:hidden", className)}>{children}</div>;
}
