import Link from "next/link";
import { ClipboardList, Lock, MessageSquare, Wallet } from "lucide-react";
import { ActivitySheetButton, BookingSectionTitle } from "@/components/booking-nav";
import { NotesAutoRefresh } from "@/components/internal-notes-client";
import { PageBody, PageHeader } from "@/components/page-header";
import { SendMessageDialog } from "@/components/send-message-dialog";
import { BookingStatusBadge, OpsStatusBadge } from "@/components/status-badge";
import { TripBar } from "@/components/trip-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { handoffChecks } from "@/lib/data/handoff";
import { markTripRead } from "@/lib/data/notifications";
import { computeView, db } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, todayISO } from "@/lib/domain/dates";
import { messageVars } from "@/lib/domain/message";
import { scheduleStatus } from "@/lib/domain/schedule";
import { bookingStage, nextStep } from "@/lib/domain/trip";
import type { Booking, User } from "@/lib/domain/types";
import { pct } from "@/lib/format";
import { canChangeCode, canEditBookingPrice, canEditBookingSales, canRecordPayment, canSeeProfit, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { tripBarProps } from "@/lib/trip-bar-data";
import { bookingUrl } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";
import { TripActivity } from "../../_trip/activity";
import { BookingStatusDialog, EditBookingDialog, SendToOpsButton } from "./booking-actions";

/** Tên ngắn của các mục kiểm tra bàn giao (dải "Tiếp theo" khi chưa gửi điều hành) */
const HANDOFF_SHORT: Record<string, string> = { deposit: "Cọc", services: "Dịch vụ", travellers: "Danh sách khách", visa: "Visa", flights: "Chuyến bay" };

/**
 * Khung chung của mọi mục trong 1 booking (/bookings/<id>/*), giữ nguyên vị trí khi chuyển mục:
 * đầu trang (Bookings › khách › mục đang mở + Gửi tin · Trạng thái · Sửa · Hoạt động)
 * → thanh chuyến đi (số booking, code, khách, ngày, người phụ trách, giai đoạn) → dải "Tiếp theo" → hàng mục / mục con
 * → cảnh báo margin → nội dung mục. Cột Hoạt động chỉ ở Tổng quan; các mục khác mở ngăn Hoạt động.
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
  const showProfit = canSeeProfit(user, b);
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
  });
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name }));
  const checks = step.kind === "send_to_ops" ? handoffChecks(d, b, f.paid) : [];
  const noteCount = d.internalNotes.filter((n) => n.bookingId === b.id).length;

  return (
    <>
      <PageHeader
        title={<BookingSectionTitle />}
        crumbs={[{ href: "/bookings", label: "Bookings" }, { href: bookingUrl(b), label: b.customerName }]}
        actions={
          <>
            {canMessage && templates.length > 0 && (
              <SendMessageDialog templates={templates} vars={msgVars} stage={stage} phone={b.phone ?? r?.phone} email={b.email ?? r?.email} target={{ bookingId: b.id }} />
            )}
            {/* Điện thoại: nút phụ gọn (padding nhỏ) nhưng vẫn giữ chữ — icon trơn khó đoán */}
            <span className="contents max-sm:[&_:is(button,a)]:gap-1 max-sm:[&_:is(button,a)]:px-2">
              {(editBk || payOk) && <BookingStatusDialog b={b} />}
              {editBk && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} priceLocked={!canEditBookingPrice(user, b)} />}
              <ActivitySheetButton count={noteCount}>
                <TripActivity user={user} r={r} b={b} sticky={false} />
              </ActivitySheetButton>
            </span>
          </>
        }
      />
      <PageBody>
        <NotesAutoRefresh />
        <TripBar
          {...bar}
          active={undefined}
          stage={stage}
          badges={
            <>
              <BookingStatusBadge s={b.status} />
              <OpsStatusBadge s={b.opsStatus} />
              {b.opsStatus !== "NOT_SENT" && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> code & giá đã khoá</span>}
              {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
            </>
          }
        >
          {/* Bước tiếp theo: một dải mảnh ngay trên hàng mục, giống nhau ở mọi mục */}
          {step.kind !== "none" && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
              <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
                <p><span className="font-medium text-primary">Tiếp theo:</span> {step.hint}</p>
                {checks.length > 0 && (
                  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Thông tin bàn giao">
                    {checks.map((c) => (
                      <li key={c.key} title={c.label} className={cn("inline-flex items-center gap-1", c.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-300")}>
                        <span aria-hidden>{c.ok ? "✓" : "○"}</span>
                        {HANDOFF_SHORT[c.key] ?? c.label}{c.detail && !c.ok && <span className="text-muted-foreground">({c.detail})</span>}
                        <span className="sr-only">{c.ok ? "— đã có" : "— còn thiếu"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {step.kind === "send_to_ops" && <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "services")}><ClipboardList /> Booking form</Link></Button>}
                {step.kind === "send_to_ops" && editBk && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} checks={checks} />}
                {step.kind === "open_ops" && <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "ops")}><ClipboardList /> {step.label}</Link></Button>}
                {/* Ghi tiền theo đợt invoice ở Tài chính › Invoice (gán đúng invoice) */}
                {step.kind === "payment" && payOk && <Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "payments")}><Wallet /> Ghi thanh toán</Link></Button>}
                {step.kind === "review" && <Button asChild size="sm" variant="outline"><Link href={`${bookingUrl(b)}#activity`}><MessageSquare /> Ghi lại feedback</Link></Button>}
              </div>
            </div>
          )}
        </TripBar>

        {showProfit && f.marginFlag && (
          <Alert className={cn(f.marginFlag === "HIGH" ? "border-amber-300 text-amber-800" : "border-rose-300 text-rose-800")}>
            <AlertTitle>{f.marginFlag === "HIGH" ? `Margin ${pct(f.marginPct)} cao bất thường` : `Margin ${pct(f.marginPct)} thấp hơn mức tối thiểu ${f.minMargin}%`}</AlertTitle>
            <AlertDescription>{f.marginFlag === "HIGH" ? "Tour chưa chốt — chi phí có thể chưa nhập đủ." : "Cần Sales Manager / Quản lý xem lại giá bán hoặc chi phí."}</AlertDescription>
          </Alert>
        )}

        {children}
      </PageBody>
    </>
  );
}

/** Hàng thao tác riêng của 1 mục (In, Hoàn tất tour…): luôn ở đầu nội dung, canh phải */
export function PageActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 print:hidden", className)}>{children}</div>;
}
