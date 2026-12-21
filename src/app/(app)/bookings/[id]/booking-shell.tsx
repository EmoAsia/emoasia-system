import { Lock, MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActivitySheetButton, BookingSectionTitle } from "@/components/booking-nav";
import { NotesAutoRefresh } from "@/components/internal-notes-client";
import { PageBody, PageHeader } from "@/components/page-header";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { TripBar } from "@/components/trip-bar";
import { handoffChecks } from "@/lib/data/handoff";
import { markTripRead } from "@/lib/data/notifications";
import { computeView, db } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, todayISO } from "@/lib/domain/dates";
import { messageVars, renderTemplate } from "@/lib/domain/message";
import { scheduleStatus } from "@/lib/domain/schedule";
import { bookingStage, nextStep } from "@/lib/domain/trip";
import type { Booking, User } from "@/lib/domain/types";
import { canChangeCode, canEditBookingPrice, canEditBookingSales, canRecordPayment, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { tripBarProps } from "@/lib/trip-bar-data";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripActivity } from "../../_trip/activity";
import { BookingStatusPill, EditBookingDialog, SendToOpsButton } from "./booking-actions";
import type { PillTone } from "@/components/lean";
import { BOOKING_STATUS_LABEL, OPS_STATUS_LABEL } from "@/lib/domain/labels";
import { uxShellEnabled } from "@/lib/features";
import { money } from "@/lib/format";
import { fmtDate } from "@/lib/domain/dates";
import { SidePanelTabs } from "@/components/side-panel";
import { ChatSection } from "../../_trip/chat-section";
import { canViewChat } from "@/lib/rbac";

/**
 * Khung chung của mọi mục trong 1 booking (/bookings/<id>/*), giữ nguyên vị trí khi chuyển mục:
 * đầu trang (Bookings › khách › mục đang mở + Gửi tin · Gửi điều hành · Trạng thái · Sửa · Hoạt động)
 * → thanh chuyến đi (số booking, code, khách, ngày, người phụ trách, giai đoạn) → hàng mục / mục con
 * → nội dung mục. Cột Hoạt động chỉ ở Tổng quan; các mục khác mở ngăn Hoạt động.
 * Thao tác riêng của từng mục (In, Hoàn tất tour…) nằm ở hàng PageActions đầu nội dung.
 */
export async function BookingShell({ user, b, children }: { user: User; b: Booking; children: React.ReactNode }) {
  const d = await db();
  const today = todayISO();
  // Giao diện mới: panel phải (Tổng quan · Ghi chú · Nhật ký) ở mọi mục — docs/UX-PLAN.md 1.5
  const ux = uxShellEnabled(d.settings);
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
  const canMessage = user.role !== "OPERATOR" && user.role !== "OPS_MANAGER" && user.role !== "MARKETING";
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
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name }));
  // Gửi điều hành: nút ở đầu trang khi chưa gửi
  const sendOk = step.kind === "send_to_ops" && editBk;
  // Đang đi: ngày thứ mấy của chuyến
  const tripDay = today >= b.startDate && today <= b.endDate && b.status !== "CANCELLED" ? { n: diffDays(b.startDate, today) + 1, of: diffDays(b.startDate, b.endDate) + 1 } : undefined;
  const noteCount = d.internalNotes.filter((n) => n.bookingId === b.id).length;
  // Đầu trang chỉ 1 trạng thái: gộp trạng thái booking + điều hành (+ số dịch vụ đã xác nhận / ngày thứ mấy)
  const live = d.services.filter((s) => s.bookingId === b.id && s.status !== "CANCELLED");
  const booked = live.filter((s) => s.status === "BOOKED").length;
  const pill: { tone: PillTone; label: string } =
    b.status === "CANCELLED" ? { tone: "red", label: BOOKING_STATUS_LABEL.CANCELLED }
    : b.opsStatus === "COMPLETED" ? { tone: "green", label: "Hoàn tất tour" }
    : b.opsStatus === "NOT_SENT" ? { tone: b.status === "PENDING" ? "amber" : "gray", label: b.status === "PENDING" ? "Chưa cọc · chưa gửi điều hành" : "Chưa gửi điều hành" }
    : tripDay ? { tone: "blue", label: `Đang đi · ngày ${tripDay.n}/${tripDay.of}` }
    : f.ended ? { tone: "amber", label: "Đã kết thúc · chưa hoàn tất" }
    : { tone: live.length && booked === live.length ? "green" : "amber", label: live.length ? `Đang điều · ${booked}/${live.length} xác nhận` : OPS_STATUS_LABEL.IN_PROGRESS };
  const pillTitle = `Booking: ${BOOKING_STATUS_LABEL[b.status]} · Điều hành: ${OPS_STATUS_LABEL[b.opsStatus]}`;

  return (
    <>
      <PageHeader
        title={<BookingSectionTitle />}
        crumbs={[{ href: "/bookings", label: "Bookings" }, { href: bookingUrl(b), label: b.customerName }]}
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
              {!ux && (
                <ActivitySheetButton count={noteCount}>
                  <TripActivity user={user} r={r} b={b} sticky={false} />
                </ActivitySheetButton>
              )}
              {editBk && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} priceLocked={!canEditBookingPrice(user, b)} usdRate={d.settings.usdRate} />}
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
              {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
            </>
          }
        />

        {ux ? (
          <div className="grid items-start gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-4">{children}</div>
            <aside className="min-w-0 xl:sticky xl:top-[7.5rem] xl:max-h-[calc(100svh-8.5rem)] xl:overflow-y-auto print:hidden">
              <SidePanelTabs
                tabs={[
                  {
                    key: "overview", label: "Tổng quan",
                    content: (
                      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 text-sm">
                        <dt className="text-muted-foreground">Booking</dt><dd>{BOOKING_STATUS_LABEL[b.status]}</dd>
                        <dt className="text-muted-foreground">Điều hành</dt><dd>{OPS_STATUS_LABEL[b.opsStatus]}</dd>
                        <dt className="text-muted-foreground">Sales</dt><dd>{users.get(b.salesId)?.name ?? "—"}</dd>
                        <dt className="text-muted-foreground">Phụ trách ĐH</dt><dd className={cn(!b.opsOwnerId && "text-amber-600")}>{b.opsOwnerId ? users.get(b.opsOwnerId)?.name : "Chưa gán"}</dd>
                        <dt className="text-muted-foreground">Giá bán</dt><dd className="tabular-nums">{money(f.price)}đ</dd>
                        <dt className="text-muted-foreground">Đã thu</dt><dd className="text-emerald-600 tabular-nums">{money(f.paid)}đ</dd>
                        <dt className="text-muted-foreground">Còn phải thu</dt><dd className={cn("tabular-nums", f.receivable > 0 && "text-rose-600")}>{money(Math.max(0, f.receivable))}đ</dd>
                        {nextDue && <><dt className="text-muted-foreground">Đợt tiếp</dt><dd className="tabular-nums">{money(nextDue.remaining)}đ · {fmtDate(nextDue.dueDate)}</dd></>}
                      </dl>
                    ),
                  },
                  { key: "activity", label: "Ghi chú · Nhật ký", badge: noteCount, content: <TripActivity user={user} r={r} b={b} sticky={false} className="rounded-none border-0 bg-transparent py-0 shadow-none ring-0 [--card-spacing:0px]" /> },
                  // Chat ngay trong panel: trả lời khách khi đang ở mục khác (Pricing, Phiếu điều tour…) — docs/UX-PLAN.md 1.6
                  ...(r && canViewChat(user, r, b) ? [{ key: "chat", label: "Chat", content: <ChatSection user={user} r={r} b={b} templates={templates.map((t) => ({ id: t.id, name: t.name, body: renderTemplate(t.body, msgVars) }))} /> }] : []),
                ]}
              />
            </aside>
          </div>
        ) : children}
      </PageBody>
    </>
  );
}

/** Hàng thao tác riêng của 1 mục (In, Hoàn tất tour…): luôn ở đầu nội dung, canh phải */
export function PageActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 print:hidden", className)}>{children}</div>;
}
