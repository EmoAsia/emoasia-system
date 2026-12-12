import { InfoTip } from "@/components/info-tip";
import { TripBar } from "@/components/trip-bar";
import { bookingUrl, quoteUrl } from "@/lib/trip-nav";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge as TripBkBadge, OpsStatusBadge as TripOpsBadge } from "@/components/status-badge";
import { VAT_LABEL } from "@/lib/domain/labels";
import { IMPORT_COST_DESCRIPTION, isImportCostLine, selectableSupplier, supplierStatus, supplierTypes } from "@/lib/domain/suppliers";
import { citiesData } from "@/lib/data/cities";
import { supplierExtras } from "@/lib/data/suppliers";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ServiceStatusBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { bookingView, db, getBooking, usersMap } from "@/lib/data/repo";
import { addDays, diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { ApproveTourDialog, ConfirmTxnButtons, TxnConfirmTag, VoidTxnButton } from "@/app/(app)/finance/_lib/finance-client";
import { canCompleteOps, serviceAmount } from "@/lib/domain/finance";
import { CLOSE_FLAG_LABEL, closeCheck } from "@/lib/domain/finance/reports";
import { awaitsApproval, guideAdvances, toPendingSupplierPayments } from "@/lib/domain/finance/txn";
import { pendingByBooking } from "@/lib/data/finance-ledger";
import { TXN_KIND_LABEL } from "@/lib/domain/labels";
import { fundOptions } from "@/lib/data/funds";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { SERVICE_CATEGORIES } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canCloseTour, canConfirmTxn, canMarkOpsDone, canVoidTxn, txnNeedsConfirm, canManageFinance, canReopenTour, canEditSuppliers, canChangeCode, canOperateBooking, canEditTravellers, canMarkFinalConfirmation, canSeeBooking, canSeeTrip, canWriteOpsLog, isOpsTeam } from "@/lib/rbac";
import { markTripRead } from "@/lib/data/notifications";
import { InternalNotes } from "@/components/internal-notes";
import { departureChecklist, groupBySupplier, passportExpiring } from "@/lib/domain/ops";
import { FlightsCard } from "../travellers/flights-card";
import { VISA_STATUS_LABEL } from "@/lib/domain/types";
import { BookingLinkRow, InvoiceButton } from "./docs-client";
import { Button } from "@/components/ui/button";

import { RESOURCE_KIND_LABEL, conflictsFor, dayCount } from "@/lib/domain/resources";
import { AssignDialog, RemoveAssignmentButton, ShiftTourDialog } from "../../../operations/resources-client";
import { FinalConfirmationToggle, OpsOwnerSelect, SupplierRequestButton } from "./ops-workflow";
import { cn } from "@/lib/utils";
import { CostComparisonCard } from "@/components/cost-comparison";
import { compareCosts } from "@/lib/domain/quote-ops";
import { requireUser } from "@/lib/session";
import {
  ChangeCodeDialog, CompleteOpsButton, DeleteServiceButton, OpsInfoDialog, OpsLogForm, PaySupplierDialog, PrintButton,
  ReopenDialog, ServiceDialog, OpsDoneButton, GuideTxnDialog,
} from "./ops-actions";


export default async function OpsSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const today = todayISO();
  const d = await db();
  const payGuard = await supplierExtras();
  const cities = await citiesData();
  const cityName = new Map(cities.map((c) => [c.id, c.nameEn]));
  // Ô Vùng của dịch vụ = thành phố trong danh mục điểm đến
  const REGIONS = cities.filter((c) => c.active).map((c) => c.nameVi);
  const users = await usersMap();
  const req = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  await markTripRead(user.id, { requestId: req?.id, bookingId: b.id });
  const mentionables = d.users.filter((u) => canSeeTrip(u, req, b));
  const catalog = {
    products: d.products,
    prices: d.productPrices,
    supplierProducts: d.supplierProducts,
    usdRate: d.settings.usdRate,
    // NCC chọn được + NCC đang gắn ở booking này (kể cả đã ngưng, để còn hiện)
    suppliers: d.suppliers
      .filter((x) => selectableSupplier(x) || d.services.some((v) => v.bookingId === b.id && v.supplierId === x.id))
      .map((x) => ({ id: x.id, name: x.name, code: x.code, types: supplierTypes(x), status: supplierStatus(x), city: x.cityId ? cityName.get(x.cityId) : undefined, contact: [x.contactName, x.phone].filter(Boolean).join(" · ") || undefined })),
    canCreateSupplier: canEditSuppliers(user),
    pax: b.adults + b.children,
    defaultDate: b.startDate,
  };
  const { finance: f } = await bookingView(b, today);
  const services = d.services.filter((s) => s.bookingId === b.id);
  // NCC nhập tự do: gợi ý tên đã dùng (toàn bộ phiếu điều tour) + danh mục
  const importCost = services.find(isImportCostLine);
  const acceptedQuote = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  // Chương trình đã chốt theo ngày (báo giá giá tay không sinh dòng dịch vụ → điều hành xem khách sạn / lịch ở đây)
  const programDays = acceptedQuote ? d.quoteDays.filter((x) => x.quoteId === acceptedQuote.id).sort((a, c) => a.dayNo - c.dayNo) : [];
  const newerQuote = acceptedQuote ? d.quotes.filter((q) => q.requestId === acceptedQuote.requestId && q.revision > acceptedQuote.revision && q.status !== "DRAFT").at(-1) : undefined;
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const flights = d.flights.filter((x) => x.bookingId === b.id);
  const logs = d.opsLogs.filter((l) => l.bookingId === b.id).sort((a, x) => (a.date < x.date ? 1 : -1));
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  // Đề nghị trả NCC chờ Kế toán duyệt: chưa tính Đã trả, nhưng trừ khỏi phần còn đề nghị được
  const pendingBySvc = new Map<string, number>();
  for (const p of toPendingSupplierPayments(d.finTxns)) pendingBySvc.set(p.opsServiceId, (pendingBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const tourPending = canConfirmTxn(user) ? pendingByBooking(d).get(b.id) ?? [] : [];
  const program = d.documents.filter((x) => x.bookingId === b.id && x.kind === "PROGRAM").at(-1);
  const ops = canOperateBooking(user, b);
  const editable = ops && b.opsStatus === "IN_PROGRESS";
  const check = canCompleteOps(services);
  const closeWarn = closeCheck(f, services, d.finTxns, b.id, b).flags.filter((x) => x !== "PENDING_SERVICES").map((x) => CLOSE_FLAG_LABEL[x]).join(", ");
  const canPay = ops || canManageFinance(user);
  const funds = canPay ? await fundOptions() : undefined;
  // Lịch sử trả NCC + tạm ứng guide của booking (giao dịch còn hiệu lực)
  const svcName = new Map(services.map((s) => [s.id, `${s.supplierName ? `${s.supplierName} · ` : ""}${s.description}`]));
  const fundName = new Map(d.finAccounts.map((a) => [a.id, a.name]));
  const resName = new Map(d.resources.map((r) => [r.id, r.name]));
  const moneyTxns = d.finTxns
    .filter((t) => !t.voidedAt && t.bookingId === b.id && (t.kind === "SUPPLIER_PAY" || t.kind.startsWith("GUIDE_")))
    .sort((a, c) => c.date.localeCompare(a.date));
  const guideHeld = guideAdvances(d.finTxns).filter((g) => g.bookingId === b.id && g.outstanding > 0.5);
  const myAssignments = d.assignments.filter((a) => a.bookingId === b.id);
  const operators = d.users.filter((u) => isOpsTeam(u)).map((u) => ({ id: u.id, name: u.name }));
  const checklist = departureChecklist({ booking: b, travellers, flights, services, paid: f.paid, today });
  const passportSoon = passportExpiring(travellers, b.startDate);
  const daysToGo = diffDays(today, b.startDate);
  const groups = groupBySupplier(services);
  const requests = d.supplierRequests.filter((r) => r.bookingId === b.id);
  const reqTime = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <PageHeader
        title="Phiếu điều tour"
        crumbs={[{ href: "/bookings", label: "Bookings" }, { href: tripHomeHref(b), label: b.customerName }]}
      />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "ops")} badges={<><TripBkBadge s={b.status} /><TripOpsBadge s={b.opsStatus} /></>} />
        {/* Thao tác của phiếu điều tour: nằm trong trang (đầu trang giữ chung cho mọi tab của booking) */}
        <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
          <PrintButton />
          {ops && b.opsStatus !== "NOT_SENT" && canChangeCode(user, b) && <ChangeCodeDialog bookingId={b.id} code={b.code} />}
          {ops && b.opsStatus === "IN_PROGRESS" && <ShiftTourDialog bookingId={b.id} start={b.startDate} />}
          {b.opsStatus === "IN_PROGRESS" && b.opsDoneAt && <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Điều xong {fmtDate(b.opsDoneAt)}{b.opsDoneById && ` · ${users.get(b.opsDoneById)?.name ?? ""}`}</span>}
          {canMarkOpsDone(user, b) && b.opsStatus === "IN_PROGRESS" && <OpsDoneButton bookingId={b.id} done={!!b.opsDoneAt} />}
          {canCloseTour(user) && b.opsStatus === "IN_PROGRESS" && <CompleteOpsButton bookingId={b.id} ended={f.ended} blocker={check.ok ? undefined : check.reason} warn={closeWarn || undefined} />}
          {canReopenTour(user) && b.opsStatus === "COMPLETED" && <ReopenDialog bookingId={b.id} />}
        </div>
        {importCost && b.opsStatus !== "COMPLETED" && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-800 dark:bg-amber-950/40 print:hidden">
            <b>Chi phí đang là tổng lấy từ sheet</b> ({(importCost.unitPrice * importCost.quantity).toLocaleString("vi-VN")}đ — {IMPORT_COST_DESCRIPTION}), chưa có chi tiết dịch vụ.
            {" "}Khi thêm dịch vụ chi tiết đầu tiên, giữ tick “Xoá dòng {IMPORT_COST_DESCRIPTION}” để không tính chi phí 2 lần.
            {" "}Tour vẫn điều trên phiếu Google Sheets thì cứ để nguyên dòng này.
          </div>
        )}
        {/* Thanh chuyến đi ẩn khi in → giữ dòng tiêu đề này cho bản in */}
        <div className="hidden flex-wrap items-center gap-3 print:flex">
          <h1 className="font-mono text-lg font-semibold">{b.code}</h1>
          <OpsStatusBadge s={b.opsStatus} />
          <span className="text-sm text-muted-foreground">
            {b.customerName} · {fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {b.adults} NL{b.children ? ` + ${b.children} TE` : ""} · Sales: {users.get(b.salesId)?.name}
          </span>
        </div>
        {b.opsStatus === "NOT_SENT" && <p className="text-sm text-amber-600">Sales chưa gửi booking cho điều hành.</p>}
        {b.opsStatus === "COMPLETED" && <p className="text-sm text-emerald-700">Đã chốt tour ngày {fmtDate(b.opsCompletedAt)} bởi {users.get(b.opsCompletedById ?? "")?.name} — giá bán và chi phí đã khoá.</p>}
        {b.opsStatus === "IN_PROGRESS" && f.ended && <p className="text-sm text-amber-700 print:hidden">Tour đã kết thúc, chờ chốt{closeWarn && <> · còn: {closeWarn}</>}.</p>}

        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard label="Tổng chi phí" value={money(f.cost)} info="Không tính dịch vụ huỷ" />
          <StatCard label="Đã trả NCC" value={money(f.supplierPaid)} />
          <StatCard label="Còn phải trả NCC" value={money(f.supplierDue)} tone={f.supplierDue > 0 ? "warn" : undefined} />
          <StatCard label="Dịch vụ chưa xác nhận" value={f.pendingServices} tone={f.pendingServices ? "warn" : "good"} hint={check.ok ? (canCloseTour(user) ? "Có thể chốt tour" : "Đủ điều kiện để Kế toán chốt") : check.reason} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2 print:hidden">
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Trước khởi hành {daysToGo >= 0 && <span className="text-sm font-normal text-muted-foreground">· còn {daysToGo} ngày</span>}</CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-2">
                Điều hành phụ trách:
                <OpsOwnerSelect bookingId={b.id} value={b.opsOwnerId} options={operators} disabled={!ops} />
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1.5 text-sm">
                {checklist.map((c) => (
                  <li key={c.key} className="flex items-center gap-2">
                    <span className={c.ok ? "text-emerald-600" : "text-amber-600"}>{c.ok ? "✓" : "○"}</span>
                    <span className={c.ok ? "text-muted-foreground" : ""}>{c.label}</span>
                    {c.detail && <span className="text-xs text-muted-foreground">({c.detail})</span>}
                    {c.key === "final" && canMarkFinalConfirmation(user, b) && <span className="ml-auto"><FinalConfirmationToggle bookingId={b.id} sent={!!b.finalConfirmationAt} /></span>}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Nhà cung cấp<InfoTip>Gửi 1 yêu cầu cho mỗi NCC kèm link để NCC tự xác nhận và nhập mã đặt chỗ</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="divide-y text-sm">
              {groups.length === 0 && <p className="text-muted-foreground">Chưa có dịch vụ.</p>}
              {groups.map((g) => {
                const open = g.services.filter((x) => x.status === "PENDING" || x.status === "DECLINED");
                const waiting = g.services.filter((x) => x.status === "REQUESTED" || x.status === "ON_HOLD" || x.status === "WAITLIST");
                const done = g.services.filter((x) => x.status === "BOOKED").length;
                const last = requests.filter((r) => (g.supplierId ? r.supplierId === g.supplierId : r.supplierName.toLowerCase() === g.supplierName.toLowerCase())).at(-1);
                return (
                  <div key={g.key} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{g.supplierName}</div>
                      <div className="text-xs text-muted-foreground">
                        {done}/{g.services.length} đã xác nhận{waiting.length > 0 && <> · {waiting.length} chờ NCC</>}{open.length > 0 && <> · {open.length} chưa gửi</>}
                        {last && <> · gửi {reqTime.format(new Date(last.createdAt))}{last.respondedAt ? " · NCC đã trả lời" : last.viewedAt ? " · NCC đã mở link" : " · NCC chưa mở"}</>}
                      </div>
                    </div>
                    {editable && g.supplierName !== "Chưa có nhà cung cấp" && open.length + waiting.filter((x) => x.status === "REQUESTED").length > 0 && (
                      <SupplierRequestButton bookingId={b.id} supplierKey={g.key} supplierName={g.supplierName} count={open.length + waiting.filter((x) => x.status === "REQUESTED").length} resend={open.length === 0} />
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>

        <Card className="gap-1 print:hidden">
          <CardHeader>
            <CardTitle>Giấy tờ<InfoTip>Rooming list gửi khách sạn · xác nhận cuối cho khách · phiếu cho guide / tài xế (link riêng, không cần đăng nhập, không có giá vốn)</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="divide-y text-sm">
            <div className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium">Rooming list</div>
                <div className="text-xs text-muted-foreground">{travellers.filter((t) => t.room).length}/{travellers.length} khách đã xếp phòng · in hoặc tải CSV theo từng khách sạn</div>
              </div>
              <Button asChild size="sm" variant="outline"><Link href={`/bookings/${b.id}/rooming`}>Mở rooming list</Link></Button>
            </div>
            <BookingLinkRow bookingId={b.id} kind="voucher" token={b.voucherToken} title="Xác nhận cuối cho khách (tiếng Anh)" hint="Lịch từng ngày, khách sạn + mã đặt chỗ, guide / tài xế, liên hệ khẩn — gửi trước ngày đi rồi đánh dấu ở checklist" canEdit={ops || b.salesId === user.id} />
            <BookingLinkRow bookingId={b.id} kind="guide" token={b.guideToken} title="Phiếu guide / tài xế" hint="Danh sách đoàn, chuyến bay, ăn uống, dịch vụ từng ngày + SĐT nhà cung cấp, mã đặt chỗ" canEdit={ops} />
          </CardContent>
        </Card>

        <Card className="gap-3 print:hidden">
          <CardHeader>
            <CardTitle>Guide & tài xế<InfoTip>Phân công theo ngày; người bị xếp trùng ngày với đoàn khác được đánh dấu đỏ</InfoTip></CardTitle>
            {ops && b.opsStatus !== "COMPLETED" && (
              <CardAction>
                <AssignDialog bookingId={b.id} start={b.startDate} end={b.endDate} resources={d.resources} assignments={d.assignments} codes={Object.fromEntries(d.bookings.map((x) => [x.id, x.code]))} />
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="divide-y text-sm">
            {myAssignments.length === 0 && <p className="text-muted-foreground">Chưa phân công guide / tài xế.{services.some((x) => x.category === "GUIDE" && x.status !== "CANCELLED") && " Booking có dịch vụ guide."}</p>}
            {myAssignments.map((a) => {
              const r = d.resources.find((x) => x.id === a.resourceId);
              const clash = conflictsFor(a, d.assignments).filter((x) => x.bookingId !== b.id);
              return (
                <div key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{r ? RESOURCE_KIND_LABEL[r.kind] : "?"}</span>
                  <span className="font-medium">{r?.name}</span>
                  {r?.phone && <a href={`tel:${r.phone.replace(/\s/g, "")}`} className="text-primary hover:underline">{r.phone}</a>}
                  <span className="text-muted-foreground">{r?.languages ?? r?.vehicle}</span>
                  <span className="text-muted-foreground">· {fmtDate(a.dateFrom)} – {fmtDate(a.dateTo)} ({dayCount(a)} ngày)</span>
                  {a.note && <span className="text-xs italic text-muted-foreground">“{a.note}”</span>}
                  {clash.length > 0 && <span className="text-xs font-medium text-rose-600">⚠ trùng lịch: {clash.map((x) => d.bookings.find((y) => y.id === x.bookingId)?.code).join(", ")}</span>}
                  {ops && b.opsStatus !== "COMPLETED" && <span className="ml-auto"><RemoveAssignmentButton bookingId={b.id} id={a.id} /></span>}
                </div>
              );
            })}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Thông tin điều hành</CardTitle>
              {ops && <CardAction className="print:hidden"><OpsInfoDialog b={b} bkkOptions={[...new Set(["Booking", "Booked", ...d.bookings.map((x) => x.bkkStatus?.trim()).filter((x): x is string => !!x)])].sort()} /></CardAction>}
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p><span className="text-muted-foreground">Phone: </span>{b.phone ?? "—"}</p>
              <p><span className="text-muted-foreground">Email: </span>{b.email ?? "—"}</p>
              <p><span className="text-muted-foreground">Khách đã trả: </span>{money(f.paid)} · <span className="text-muted-foreground">còn lại </span>{money(f.receivable)}</p>
              {program && (
                <a href={program.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline"><ExternalLink className="size-3.5" /> Chương trình {program.label}</a>
              )}
              <p><span className="text-muted-foreground">BKK: </span>{b.bkkStatus ?? "—"} · <span className="text-muted-foreground">Cut-off: </span>{fmtDate(b.cutOffDate) || "—"}</p>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Ăn uống · Lưu ý · Ghi chú</CardTitle>
              {/* Sửa ở tab Khách & phòng (một chỗ sửa) — phiếu điều tour chỉ hiện để xem / in */}
              <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "travellers")}>{canEditTravellers(user, b) ? "Sửa" : "Xem"}</Link></Button></CardAction>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
              {([
                ["Chế độ ăn uống", b.dietary],
                ["Lưu ý khác", b.otherNotes],
                ["Ghi chú chuyến bay", b.flightsInfo],
                ["Ghi chú visa", b.visaInfo],
                ["VAT", b.vatNote],
              ] as const).map(([k, v]) => (
                <div key={k}>
                  <div className="text-xs font-medium text-muted-foreground uppercase">{k}</div>
                  <p className="whitespace-pre-line">{v || "—"}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        <FlightsCard b={b} flights={flights} travellers={travellers} edit={false} manageHref={canEditTravellers(user, b) ? bookingUrl(b, "travellers") : undefined} />

        {acceptedQuote && programDays.length > 0 && (
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Chương trình đã chốt · RV{acceptedQuote.revision}<InfoTip>Lịch từng ngày và nơi nghỉ đã hứa với khách{acceptedQuote.pricingMode === "MANUAL" && " (báo giá giá tay — không tự tạo dòng dịch vụ, điều hành nhập dịch vụ theo lịch này)"}</InfoTip></CardTitle>
              {newerQuote && <CardDescription className="text-amber-700 dark:text-amber-300">Có bản mới hơn RV{newerQuote.revision}{newerQuote.customerConfirmedAt ? " khách đã xác nhận" : " đã gửi khách"} — hỏi sales trước khi đặt</CardDescription>}
              <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={quoteUrl({ id: acceptedQuote.requestId, bookingId: b.id }, acceptedQuote.revision)}>Mở báo giá</Link></Button></CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow><TableHead className="px-6">Ngày</TableHead><TableHead>Lịch trình</TableHead><TableHead>Bữa ăn</TableHead><TableHead className="pr-6">Nghỉ đêm</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {programDays.map((x) => (
                    <TableRow key={x.dayNo}>
                      <TableCell className="px-6 whitespace-nowrap">N{x.dayNo} · {fmtDate(addDays(b.startDate, x.dayNo - 1))}</TableCell>
                      <TableCell><div className="font-medium">{x.title}</div>{x.route && <div className="text-xs text-muted-foreground">{x.route}</div>}</TableCell>
                      <TableCell>{x.meals}</TableCell>
                      <TableCell className="pr-6">{x.overnight}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {acceptedQuote && (
          <CostComparisonCard
            c={compareCosts(d.quoteLines.filter((l) => l.quoteId === acceptedQuote.id), services)}
            revision={acceptedQuote.revision}
            quoteId={acceptedQuote.id}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle>Danh sách đoàn ({travellers.length}/{b.adults + b.children})</CardTitle>
            {passportSoon.length > 0 && <CardDescription className="text-amber-700 dark:text-amber-300">⚠ {passportSoon.length} hộ chiếu còn hạn dưới 6 tháng tính từ ngày đến</CardDescription>}
            <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "travellers")}>{canEditTravellers(user, b) ? "Sửa danh sách" : "Xem danh sách"}</Link></Button></CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">#</TableHead><TableHead>Họ tên</TableHead><TableHead>Giới tính</TableHead><TableHead>Ngày sinh</TableHead>
                  <TableHead>Hộ chiếu</TableHead><TableHead>Quốc tịch</TableHead><TableHead>Visa</TableHead><TableHead className="pr-6">Ghi chú</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {travellers.map((t, i) => (
                  <TableRow key={t.id}>
                    <TableCell className="px-6">{i + 1}</TableCell>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell>{t.sex}</TableCell>
                    <TableCell>{fmtDate(t.dob)}</TableCell>
                    <TableCell>{t.passportNo}</TableCell>
                    <TableCell>{t.nationality}</TableCell>
                    <TableCell>{t.visaStatus ? VISA_STATUS_LABEL[t.visaStatus] : "Chưa rõ"}</TableCell>
                    <TableCell className="pr-6">{t.note}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {SERVICE_CATEGORIES.map((cat) => {
          const rows = services.filter((s) => s.category === cat);
          if (rows.length === 0 && !editable) return null;
          const total = rows.filter((s) => s.status !== "CANCELLED").reduce((t, s) => t + serviceAmount(s), 0);
          return (
            <Card key={cat}>
              <CardHeader>
                <CardTitle>{SERVICE_CATEGORY_LABEL[cat]}{cat === "FLIGHT" && <InfoTip>Nhập giá vốn vé — được tính vào chi phí booking</InfoTip>}</CardTitle>
                {editable && <CardAction className="print:hidden"><ServiceDialog bookingId={b.id} category={cat} regions={REGIONS} catalog={catalog} importCost={importCost ? importCost.unitPrice * importCost.quantity : undefined} /></CardAction>}
              </CardHeader>
              <CardContent className="px-0">
                {rows.length === 0 ? (
                  <p className="px-6 text-sm text-muted-foreground">Chưa có dịch vụ.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="px-6">{cat === "HOTEL" ? "Check-in → out" : "Ngày"}</TableHead>
                        <TableHead>Vùng</TableHead>
                        <TableHead>Nội dung / NCC</TableHead>
                        <TableHead>Chi tiết</TableHead>
                        <TableHead>Tình trạng</TableHead>
                        <TableHead>Code / liên hệ</TableHead>
                        <TableHead className="text-right">Đơn giá</TableHead>
                        <TableHead className="text-right">SL</TableHead>
                        <TableHead className="text-right">Thành tiền</TableHead>
                        <TableHead className="text-right">Đã trả</TableHead>
                        <TableHead className="print:hidden" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((s) => {
                        const amt = serviceAmount(s);
                        const paid = paidBySvc.get(s.id) ?? 0;
                        const waiting = pendingBySvc.get(s.id) ?? 0;
                        return (
                          <TableRow key={s.id} className={s.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                            <TableCell className="px-6 whitespace-nowrap">{fmtDate(s.date)}{s.checkOut && <> → {fmtDate(s.checkOut)}</>}</TableCell>
                            <TableCell>{s.region}</TableCell>
                            <TableCell>
                              <div className="font-medium">{s.description}</div>
                              {s.supplierName && <div className="text-xs text-muted-foreground">{s.supplierName}</div>}
                            </TableCell>
                            <TableCell className="max-w-48 whitespace-pre-line">{s.detail}</TableCell>
                            <TableCell>
                              <ServiceStatusBadge s={s.status} />
                              {s.status === "ON_HOLD" && s.holdUntil && <div className={cn("text-xs", s.holdUntil <= today ? "text-rose-600" : "text-muted-foreground")}>giữ đến {fmtDate(s.holdUntil)}</div>}
                              {s.depositDue && s.status !== "CANCELLED" && <div className="text-xs text-muted-foreground">hạn cọc {fmtDate(s.depositDue)}</div>}
                              {s.supplierNote && <div className="max-w-40 text-xs italic text-muted-foreground">“{s.supplierNote}”</div>}
                            </TableCell>
                            <TableCell className="text-xs">{s.bookingRef}{s.contactInfo && <div className="text-muted-foreground">{s.contactInfo}</div>}{s.vat && <div className={s.vat === "VAT" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{VAT_LABEL[s.vat]}</div>}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(s.unitPrice)}</TableCell>
                            <TableCell className="text-right tabular-nums">{s.quantity}</TableCell>
                            <TableCell className="text-right font-medium tabular-nums">{money(amt)}</TableCell>
                            <TableCell className={paid >= amt ? "text-right text-emerald-700 tabular-nums" : "text-right tabular-nums"}>{money(paid)}{waiting > 0 && <div className="whitespace-nowrap text-xs text-amber-700">chờ duyệt {money(waiting)}</div>}</TableCell>
                            <TableCell className="whitespace-nowrap text-right print:hidden">
                              {ops && s.status !== "CANCELLED" && <InvoiceButton bookingId={b.id} serviceId={s.id} invoiceNo={s.invoiceNo} receivedAt={s.invoiceReceivedAt} today={today} />}
                              {canPay && s.status !== "CANCELLED" && paid + waiting < amt - 0.5 && <PaySupplierDialog bookingId={b.id} serviceId={s.id} due={amt - paid - waiting} today={today} funds={funds} methods={d.settings.paymentMethods} needsApproval={txnNeedsConfirm(user)} bankUnverified={!!s.supplierId && bankUnverified(payGuard.banksOf.get(s.supplierId) ?? [])} />}
                              {editable && <ServiceDialog bookingId={b.id} category={cat} s={s} regions={REGIONS} catalog={catalog} />}
                              {editable && <DeleteServiceButton bookingId={b.id} serviceId={s.id} />}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={8} className="px-6">Cộng {SERVICE_CATEGORY_LABEL[cat].toLowerCase()}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{money(total)}</TableCell>
                        <TableCell colSpan={2} />
                      </TableRow>
                    </TableFooter>
                  </Table>
                )}
              </CardContent>
            </Card>
          );
        })}

        {(moneyTxns.length > 0 || canPay) && (
          <Card className="gap-3 print:hidden">
            <CardHeader>
              <CardTitle>Lịch sử trả NCC & tạm ứng guide<InfoTip>Các khoản đã ghi cho booking này. Trả NCC / tạm ứng do điều hành ghi là đề nghị chi: Kế toán duyệt xong mới tính Đã trả và trừ quỹ. Guide chi / hoàn ứng tính ngay, Kế toán xác nhận sau. Khoản bị từ chối / báo sai thì người ghi huỷ rồi ghi lại. Lô trả gộp: xem cả lô ở Tài chính › Thu chi.</InfoTip></CardTitle>
              {(tourPending.length > 0 || (canPay && b.opsStatus !== "NOT_SENT")) && <CardAction className="flex flex-wrap justify-end gap-2">
                {tourPending.length > 0 && <ApproveTourDialog items={tourPending} label={b.code} />}
                {canPay && b.opsStatus !== "NOT_SENT" && <GuideTxnDialog bookingId={b.id} guides={d.resources.filter((r) => r.kind === "GUIDE" && r.active).map((r) => ({ id: r.id, name: r.name }))} funds={funds} methods={d.settings.paymentMethods} today={today} needsConfirm={txnNeedsConfirm(user)} />}
              </CardAction>}
              {guideHeld.length > 0 && <CardDescription className="text-amber-700">Guide còn giữ: {guideHeld.map((g) => `${resName.get(g.resourceId) ?? "Guide"} ${money(g.outstanding)}đ`).join(" · ")}</CardDescription>}
            </CardHeader>
            <CardContent className="overflow-x-auto px-0">
              <Table className="min-w-[40rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Ngày</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Dịch vụ / guide</TableHead>
                    <TableHead>Quỹ · phương thức</TableHead>
                    <TableHead className="text-right">Số tiền</TableHead>
                    <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {moneyTxns.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="pl-6 whitespace-nowrap">{fmtDate(t.date)}</TableCell>
                      <TableCell className="whitespace-nowrap">{TXN_KIND_LABEL[t.kind]}{t.batchId && <span className="ml-1 rounded bg-muted px-1 text-xs text-muted-foreground">lô gộp</span>}</TableCell>
                      <TableCell>{t.opsServiceId ? svcName.get(t.opsServiceId) : null}{t.resourceId && <span className="text-muted-foreground">{t.opsServiceId ? " · " : ""}{resName.get(t.resourceId)}</span>}{t.note && <div className="text-xs text-muted-foreground">{t.note}</div>}</TableCell>
                      <TableCell className="text-xs">{[t.accountId ? fundName.get(t.accountId) : undefined, t.method].filter(Boolean).join(" · ") || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(t.amount)}<div><TxnConfirmTag needsConfirm={t.needsConfirm} flagNote={t.flagNote} awaiting={awaitsApproval(t)} /></div></TableCell>
                      <TableCell className="pr-6 text-right whitespace-nowrap">
                        {t.needsConfirm && canConfirmTxn(user) && <ConfirmTxnButtons id={t.batchId ? undefined : t.id} batchId={t.batchId} label={`${TXN_KIND_LABEL[t.kind]} ${money(t.amount)}`} flagged={!!t.flagNote} funds={funds} approve={awaitsApproval(t) ? { date: t.date, accountId: t.accountId, amount: t.amount, editAmount: !t.batchId && t.currency === "VND" } : undefined} />}
                        {!t.batchId && canVoidTxn(user, t) && <VoidTxnButton id={t.id} label={`${TXN_KIND_LABEL[t.kind]} ${money(t.amount)}`} />}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* 2 loại ghi chú đặt cạnh nhau: Operation notes = yêu cầu cho điều hành (in kèm phiếu); Internal note = trao đổi (cùng luồng với khung Hoạt động) */}
        <div className="grid items-start gap-4 lg:grid-cols-2 print:block">
        <Card>
          <CardHeader><CardTitle>Operation notes<InfoTip>Yêu cầu / thay đổi của khách chuyển cho điều hành — in kèm phiếu điều tour. Trao đổi nhanh với đồng nghiệp dùng Internal note (cùng luồng với khung Hoạt động của booking).</InfoTip></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {canWriteOpsLog(user, b) && b.opsStatus !== "NOT_SENT" && <OpsLogForm bookingId={b.id} sales={!ops} />}
            <ul className="space-y-2 text-sm">
              {logs.map((l) => (
                <li key={l.id} className="flex gap-3">
                  <span className="w-24 shrink-0 text-muted-foreground">{fmtDate(l.date)}</span>
                  <span>{l.content} <span className="text-xs text-muted-foreground">· {users.get(l.byId ?? "")?.name}</span></span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <InternalNotes notes={d.internalNotes.filter((n) => n.bookingId === b.id || (!!b.requestId && n.requestId === b.requestId))} users={users} me={user} target={{ bookingId: b.id }} mentionables={mentionables} className="print:hidden" />
        </div>
        <Link href={bookingUrl(b)} className="text-sm text-muted-foreground hover:underline print:hidden">← Về chuyến đi</Link>
      </PageBody>
    </>
  );
}
