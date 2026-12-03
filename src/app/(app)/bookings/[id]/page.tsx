import { settlementEnabled } from "@/lib/features";
import { paymentFinanceOptions } from "@/lib/data/finance-view";
import { FileText, Receipt } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ClipboardList, ExternalLink, Lock } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { TripBar } from "@/components/trip-bar";
import { TripView } from "../../_trip/trip-view";
import { tripBarProps } from "@/lib/trip-bar-data";
import { BookingStatusBadge, OpsStatusBadge, ToneBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { bookingView, db, getBooking, usersMap } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { diffDays, fmtDate, fmtMonth, todayISO } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL, PAYMENT_KIND_LABEL } from "@/lib/domain/labels";
import { money, pct } from "@/lib/format";
import { canChangeCode, canEditBookingSales, canRecordPayment, canSeeBooking, canSeeProfit, isOpsTeam } from "@/lib/rbac";
import { InternalNotes } from "@/components/internal-notes";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AddDocumentForm } from "../../requests/[id]/request-actions";
import { AddPaymentDialog, BookingStatusDialog, DeletePaymentButton, EditBookingDialog, SendToOpsButton } from "./booking-actions";

export const dynamic = "force-dynamic";

export default async function BookingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  // Booking có request gốc → trang chuyến đi (request + booking) ngay tại /bookings/<id>
  if (b.requestId) return <TripView id={b.requestId} section="overview" />;
  const today = todayISO();
  const d = await db();
  const users = await usersMap();
  const { finance: f, commission: c } = await bookingView(b, today);
  const payments = d.payments.filter((p) => p.bookingId === b.id).sort((a, x) => (a.date < x.date ? -1 : 1));
  const docs = d.documents.filter((x) => x.bookingId === b.id);
  const showProfit = canSeeProfit(user, b);
  const editable = canEditBookingSales(user, b);
  const salesList = d.users.filter((u) => u.role === "SALES" && u.active).map((u) => ({ id: u.id, name: u.name }));
  const issues = checkTourCode(b.code, { start: b.startDate, days: diffDays(b.startDate, b.endDate) + 1, pax: b.adults + b.children });
  const daysToStart = diffDays(today, b.startDate);
  const settleOn = settlementEnabled(d.settings);
  const payFin = paymentFinanceOptions(d, b.id);
  const payLocked = settleOn && (b.settlementStatus === "APPROVED" || b.settlementStatus === "SUBMITTED");

  return (
    <>
      <PageHeader
        title={b.code}
        crumbs={[{ href: "/bookings", label: "Bookings" }]}
        actions={
          <>
            {(editable || canRecordPayment(user, b)) && <BookingStatusDialog b={b} />}
            {editable && <EditBookingDialog b={b} sales={salesList} codeLocked={!canChangeCode(user, b)} />}
            {b.opsStatus === "NOT_SENT" && editable && b.status !== "CANCELLED" && <SendToOpsButton id={b.id} opsTeam={d.users.filter(isOpsTeam).map((u) => ({ id: u.id, name: u.name }))} defaultOwnerId={b.opsOwnerId} />}
            {b.opsStatus !== "NOT_SENT" && (
              <Button asChild size="sm">
                <Link href={`/bookings/${b.id}/ops`}><ClipboardList /> Phiếu điều tour</Link>
              </Button>
            )}
            <Button asChild variant="outline" size="sm"><Link href={`/bookings/${b.id}/invoices`}><FileText /> Invoice</Link></Button>
            {settleOn && b.opsStatus !== "NOT_SENT" && (
              <Button asChild variant="outline" size="sm"><Link href={`/bookings/${b.id}/settlement`}><Receipt /> Quyết toán</Link></Button>
            )}
          </>
        }
      />
      <PageBody>
        <TripBar
          {...await tripBarProps(user, b, "overview")}
          badges={
            <>
              <BookingStatusBadge s={b.status} />
              <OpsStatusBadge s={b.opsStatus} />
              {b.opsStatus !== "NOT_SENT" && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> Code & giá đã khoá từ {fmtDate(b.sentToOpsAt)}</span>
              )}
              {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
            </>
          }
        />

        {showProfit && f.marginFlag && (
          <Alert className={cn(f.marginFlag === "HIGH" ? "border-amber-300 text-amber-800" : "border-rose-300 text-rose-800")}>
            <AlertTriangle />
            <AlertTitle>{f.marginFlag === "HIGH" ? `Margin ${pct(f.marginPct)} cao bất thường` : `Margin ${pct(f.marginPct)} thấp hơn mức tối thiểu ${f.minMargin}%`}</AlertTitle>
            <AlertDescription>
              {f.marginFlag === "HIGH"
                ? "Điều hành chưa xác nhận Điều xong — chi phí trong phiếu điều tour có thể chưa nhập đủ."
                : "Cần Sales Manager / Quản lý xem lại giá bán hoặc chi phí."}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader><CardTitle>Thông tin tour</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {([
                  ["Ngày đến → đi", `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)} (${diffDays(b.startDate, b.endDate) + 1} ngày)`],
                  ["Khởi hành", daysToStart > 0 ? `còn ${daysToStart} ngày` : f.ended ? "đã kết thúc" : "đang chạy"],
                  ["Số khách", `${b.adults} người lớn${b.children ? ` + ${b.children} trẻ em` : ""}`],
                  ["Quốc tịch", b.nationality ?? "—"],
                  ["Sales", users.get(b.salesId)?.name],
                  ["Sales hỗ trợ", b.supportSalesId ? users.get(b.supportSalesId)?.name : "—"],
                  ["Ngày chốt", fmtDate(b.closedAt)],
                  ["Phone", b.phone ?? "—"],
                  ["Email", b.email ?? "—"],
                ] as [string, React.ReactNode][]).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="break-words">{v}</dd>
                  </div>
                ))}
              </dl>
              {b.note && <p className="mt-4 border-t pt-4 text-sm">{b.note}</p>}
              {b.requestId && <Link href={`/requests/${b.requestId}`} className="mt-3 inline-block text-xs text-muted-foreground hover:underline">← Request gốc</Link>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Tài chính</CardTitle>
              <CardDescription>Chi phí lấy từ phiếu điều tour (gồm giá vốn vé MB)</CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableBody>
                  <Row k="Land tour VN" v={money(b.landTourVN)} />
                  {b.landTourIntl > 0 && <Row k="Land tour nước ngoài" v={money(b.landTourIntl)} />}
                  <Row k="Vé máy bay (bán)" v={money(b.airfare)} />
                  <Row k="Tổng giá bán" v={money(f.price)} strong />
                  <Row k={`Chi phí (${b.opsStatus === "COMPLETED" ? "đã điều xong" : "đang cập nhật"})`} v={money(f.cost)} />
                  {showProfit && (
                    <>
                      <Row k="Lợi nhuận" v={money(f.profit)} strong />
                      <Row
                        k={`Margin (tối thiểu ${f.minMargin}%)`}
                        v={<span className={cn(f.marginFlag === "HIGH" && "text-amber-600", f.marginFlag === "LOW" && "text-rose-600")}>{pct(f.marginPct)}</span>}
                      />
                    </>
                  )}
                  <Row k="Đã trả nhà cung cấp" v={money(f.supplierPaid)} />
                  <Row k="Còn phải trả NCC" v={money(f.supplierDue)} />
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card id="payments" className="scroll-mt-20">
            <CardHeader>
              <CardTitle>Thanh toán của khách</CardTitle>
              <CardDescription>
                Đã thu <b className="text-foreground">{money(f.paid)}</b> · còn phải thu{" "}
                <b className={cn(f.receivable > 0 ? "text-amber-700" : "text-foreground")}>{money(f.receivable)}</b>
                {!f.ended && <> · còn giữ của khách {money(f.holding)}</>}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {payments.length === 0 && <p className="text-sm text-muted-foreground">Chưa có thanh toán.</p>}
              <ul className="divide-y text-sm">
                {payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-medium">{PAYMENT_KIND_LABEL[p.kind]} · {fmtDate(p.date)}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.currency === "USD" && `${p.originalAmount} USD × ${money(p.fxRate)} · `}
                        {p.method}
                        {p.note && ` · ${p.note}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className={cn("tabular-nums", p.kind === "REFUND" && "text-rose-600")}>{p.kind === "REFUND" ? "−" : ""}{money(p.amount)}</span>
                      {canRecordPayment(user, b) && <DeletePaymentButton bookingId={b.id} paymentId={p.id} />}
                    </div>
                  </li>
                ))}
              </ul>
              {canRecordPayment(user, b) && !payLocked && <AddPaymentDialog id={b.id} methods={d.settings.paymentMethods} usdRate={d.settings.usdRate} today={today} finance={payFin} />}
            </CardContent>
          </Card>

          {showProfit && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  Hoa hồng tháng {fmtMonth(c.month)}
                  {c.state === "FINAL" ? <ToneBadge t="green">Đã chốt</ToneBadge> : c.state === "ESTIMATED" ? <ToneBadge t="amber">Tạm tính</ToneBadge> : <ToneBadge t="gray">Không tính</ToneBadge>}
                </CardTitle>
                <CardDescription>
                  {c.state === "FINAL"
                    ? "Tour đã kết thúc và điều hành đã xác nhận Điều xong."
                    : "Chốt khi tour kết thúc và điều hành xác nhận Điều xong. Số hiện tại theo chi phí đang có."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <div className="flex justify-between"><span>{users.get(c.main.userId)?.name} ({pct(c.main.rate * 100)})</span><b className="tabular-nums">{money(c.main.amount)}</b></div>
                {c.support && (
                  <div className="flex justify-between"><span>{users.get(c.support.userId)?.name} — hỗ trợ ({pct(c.support.rate * 100)})</span><b className="tabular-nums">{money(c.support.amount)}</b></div>
                )}
              </CardContent>
            </Card>
          )}

          <Card id="docs" className="scroll-mt-20">
            <CardHeader><CardTitle>Tài liệu</CardTitle><CardDescription>Bảng tính giá, chương trình, invoice</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              <ul className="space-y-1.5 text-sm">
                {docs.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-2">
                    <a href={doc.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline">
                      <ExternalLink className="size-3.5" /> {DOCUMENT_KIND_LABEL[doc.kind]} {doc.label && <b>{doc.label}</b>}
                    </a>
                    <span className="text-xs text-muted-foreground">{fmtDate(doc.createdAt)}</span>
                  </li>
                ))}
              </ul>
              {(editable || canRecordPayment(user, b)) && <AddDocumentForm bookingId={b.id} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Điều hành</CardTitle>
              <CardDescription>
                {b.opsStatus === "NOT_SENT" ? "Chưa gửi điều hành" : b.opsStatus === "COMPLETED" ? `Điều xong ${fmtDate(b.opsCompletedAt)} · ${users.get(b.opsCompletedById ?? "")?.name ?? ""}` : `Đang điều · còn ${f.pendingServices} dịch vụ chưa xác nhận`}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {b.dietary && <p><span className="text-muted-foreground">Ăn uống: </span>{b.dietary}</p>}
              {b.otherNotes && <p><span className="text-muted-foreground">Lưu ý: </span>{b.otherNotes}</p>}
              <p className="text-muted-foreground">{d.travellers.filter((t) => t.bookingId === b.id).length}/{b.adults + b.children} khách đã có trong danh sách đoàn</p>
              {b.opsStatus !== "NOT_SENT" && (
                <Button asChild variant="outline" size="sm" className="w-full"><Link href={`/bookings/${b.id}/ops`}>Mở phiếu điều tour</Link></Button>
              )}
            </CardContent>
          </Card>
        </div>
        <InternalNotes notes={d.internalNotes.filter((n) => n.bookingId === b.id || (!!b.requestId && n.requestId === b.requestId))} users={users} me={user} target={{ bookingId: b.id }} />
      </PageBody>
    </>
  );
}

function Row({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <TableRow>
      <TableCell className={cn("px-6 text-muted-foreground", strong && "font-medium text-foreground")}>{k}</TableCell>
      <TableCell className={cn("px-6 text-right tabular-nums", strong && "font-semibold")}>{v}</TableCell>
    </TableRow>
  );
}
