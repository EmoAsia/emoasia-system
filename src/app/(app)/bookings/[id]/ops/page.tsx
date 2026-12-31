import { cancelFeeOf } from "@/lib/domain/cancel-policy";
import { headCount, partyShort } from "@/lib/domain/guests";
import { linesWithSingles } from "@/lib/domain/quote";
import { Fragment } from "react";
import { InfoTip } from "@/components/info-tip";
import { bookingQuoteUrl, bookingUrl } from "@/lib/trip-nav";
import { quotesOfOwner } from "@/lib/domain/quote-owner";
import { VAT_LABEL } from "@/lib/domain/labels";
import { IMPORT_COST_DESCRIPTION, depositMet, guideIdOf, isImportCostLine, payeeKey } from "@/lib/domain/suppliers";
import { serviceDueDate } from "@/lib/domain/supplier-ledger";
import { supplierExtras } from "@/lib/data/suppliers";
import { bankUnverified } from "@/lib/domain/supplier-alerts";
import Link from "next/link";
import { programDocOf, ProgramDocCard } from "../../../_trip/docs-card";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { NoteCell, NumberCell, StatusCell, DateCell, OpsTodo, PayeeCell, RefCell } from "./service-cells";
import { AddServiceMenu, PaySelectAll, PaySelectBar, PaySelectBox, PaySelectProvider, type PayPick } from "./pay-select";
import { ServiceRowMenu } from "./row-menu";
import { OpsStatusBadge } from "@/components/status-badge";
import { LINE_BOX, Meter, Pill } from "@/components/lean";
import { SVC_TONE } from "./service-tone";
import { SERVICE_STATUS_LABEL } from "@/lib/domain/labels";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { bookingView, db, getBooking, usersMap, withQuotes } from "@/lib/data/repo";
import { docLinkUntil, emergencyPhone } from "@/lib/booking-docs";
import { addDays, diffDays, fmtDate, todayISO, vnDay, fmtDateTime } from "@/lib/domain/dates";
import { canCompleteOps, overpaidOf, serviceAmount, unpriced } from "@/lib/domain/finance";
import { fundOptionsOf, payFunds, prepaidFunds } from "@/lib/data/funds";
import { guideAdvances, guideCover, isUnsettled } from "@/lib/domain/finance/guide";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { SERVICE_CATEGORIES } from "@/lib/domain/types";
import { money, pct } from "@/lib/format";
import { canManageFinance, canEditSuppliers, canChangeCode, canOperateBooking, canEditTravellers, canMarkFinalConfirmation, canSeeBooking, canSeeProfit, canWriteOpsLog, isOpsTeam } from "@/lib/rbac";
import { markTripRead } from "@/lib/data/notifications";
import { canRequestSupplier, departureChecklist, groupBySupplier, outOfTour, passportExpiring, supplierChangeMessage } from "@/lib/domain/ops";
import { flightLabel, flightsOnDay } from "@/lib/domain/flights";
import { loadBookingForm } from "@/lib/data/booking-form";
import { programStart } from "@/lib/domain/trip-change";
import { FlightsCard } from "../travellers/flights-card";
import { BirthdayList } from "@/components/birthday-list";
import { tripBirthdays } from "@/lib/domain/birthday";
import { VISA_STATUS_LABEL } from "@/lib/domain/types";
import { BookingLinkRow, GuideSheetButton } from "./docs-client";
import { Button } from "@/components/ui/button";

import { RESOURCE_KIND_LABEL, activeAssignments, conflictsFor, dayCount } from "@/lib/domain/resources";
import { AssignDialog, RemoveAssignmentButton, ShiftTourDialog } from "../../../operations/resources-client";
import { FinalConfirmationToggle, OpsOwnerSelect, SupplierRequestButton } from "./ops-workflow";
import { cn } from "@/lib/utils";
import { CostComparisonCard } from "@/components/cost-comparison";
import { compareCosts, quotedCostByService } from "@/lib/domain/quote-ops";
import { requireUser } from "@/lib/session";
import {
  ChangeCodeDialog, CompleteOpsButton, DeleteServiceButton, OpsInfoDialog, OpsLogForm, PrintButton,
  ReopenDialog,
} from "./ops-actions";
import { AddServiceButton, ServiceDialog } from "./service-form";
import { SupplierTxnsCard } from "./supplier-txns-card";
import { PageActions } from "../booking-shell";
import { PanelSlot } from "@/components/side-panel";
import { payRequestsData } from "@/lib/data/payment-requests";
import { PAY_REQ_STATUS_LABEL, requestedByService, serviceRequestState } from "@/lib/domain/payment-request";
import { FORM_FIELDS, otherService, type FormField, type PendingDetail } from "@/lib/domain/booking-form";
import { extraDetail, hotelRooms, requestQuantityText } from "@/lib/domain/ops";
import type { OpsService } from "@/lib/domain/types";
import { ResolveAllCancelButton, ResolveCancelButton, ResolveChangeButton, SupplierNoteButton } from "./pending-client";
import { CANCEL_REASON_LABEL } from "@/lib/domain/booking-state";

export const metadata = { title: "Phiếu điều tour" };
const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

const FIELD_LABEL: Record<FormField, string> = { category: "Loại", date: "Ngày", checkOut: "Check-out", startTime: "Giờ", region: "Vùng", description: "Tên", detail: "Chi tiết", quantity: "Số lượng", note: "Ghi chú" };
/**
 * Bảng dịch vụ co theo bề rộng khung (mở panel thì hẹp lại): hẹp thì Thanh toán xuống dưới Tình trạng và ẩn Vốn báo giá
 * (chênh lệch vẫn hiện dưới Giá đặt); hẹp nữa thì NCC xuống dưới tên dịch vụ. Bản in luôn đủ cột.
 */
const FULL_COL = "@max-[68rem]/svc:hidden print:table-cell!";
const FULL_SUB = "hidden @max-[68rem]/svc:block print:hidden!";
const NCC_COL = "@max-[62rem]/svc:hidden print:table-cell!";
const NCC_SUB = "hidden @max-[62rem]/svc:block print:hidden!";

/** Bảng nhiều cột khi in: chữ nhỏ, xuống dòng để không mất mép phải */
const PRINT_TABLE = "print:text-[10px] print:[&_*]:text-[length:inherit] print:[&_td]:p-1 print:[&_td]:whitespace-normal print:[&_th]:h-7 print:[&_th]:px-1";

/** Giá trị cũ → mới của 1 trường Cần đổi */
function fmtField(k: FormField, s: OpsService, det: PendingDetail): string {
  const v = (x: Partial<OpsService>) => {
    if (k === "quantity") return requestQuantityText(det.category ?? s.category, Number(x.quantity) || 0, x.date ?? s.date, x.checkOut ?? s.checkOut);
    if (k === "date" || k === "checkOut") return fmtDate(x[k] as string | undefined) || "—";
    if (k === "category") return SERVICE_CATEGORY_LABEL[x.category ?? s.category];
    return (x[k] as string | undefined) || "—";
  };
  return `${v(s)} → ${v({ ...s, ...det } as Partial<OpsService>)}`;
}


export default async function OpsSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const today = todayISO();
  const d = await withQuotes(await db(), [b.acceptedQuoteId]);
  const payGuard = await supplierExtras();
  const users = await usersMap();
  const req = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  await markTripRead(user.id, { requestId: req?.id, bookingId: b.id });
  // Hộp thoại dịch vụ tải danh mục (dịch vụ, giá, NCC) khi mở — `loadOpsCatalog`; trang chỉ gửi phần nhẹ
  const programQuoteId = b.acceptedQuoteId;
  const programFrom = programStart(d.quotes.find((q) => q.id === programQuoteId), b);
  const flights = d.flights.filter((x) => x.bookingId === b.id);
  const catalog = {
    cityOfDate: Object.fromEntries(d.quoteDays.filter((x) => programQuoteId && x.quoteId === programQuoteId && x.cityId).map((x) => [addDays(programFrom, x.dayNo - 1), x.cityId!])),
    usdRate: d.settings.usdRate,
    oldPct: d.settings.oldPricePct,
    canCreateSupplier: canEditSuppliers(user),
    pax: b.adults + b.children,
    defaultDate: b.startDate,
    flightOfDate: Object.fromEntries(Array.from({ length: Math.min(60, Math.max(0, diffDays(b.startDate, b.endDate)) + 1) }, (_, i) => addDays(b.startDate, i)).flatMap((day) => {
      const { pickups, dropoffs } = flightsOnDay(flights, day);
      const label = [...new Set([...pickups, ...dropoffs].map(flightLabel))].join("; ");
      return label ? [[day, label]] : [];
    })),
  };
  const { finance: f } = await bookingView(b, today);
  const services = d.services.filter((s) => s.bookingId === b.id);
  // NCC nhập tự do: gợi ý tên đã dùng (toàn bộ phiếu điều tour) + danh mục
  const importCost = services.find(isImportCostLine);
  const acceptedQuote = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  // Chương trình đã chốt theo ngày (báo giá giá tay không sinh dòng dịch vụ → điều hành xem khách sạn / lịch ở đây)
  const programDays = acceptedQuote ? d.quoteDays.filter((x) => x.quoteId === acceptedQuote.id).sort((a, c) => a.dayNo - c.dayNo) : [];
  const newerQuote = acceptedQuote ? quotesOfOwner(d.quotes, { bookingId: b.id }).filter((q) => q.revision > acceptedQuote.revision && q.status !== "DRAFT" && q.status !== "DECLINED").at(-1) : undefined;
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const logs = d.opsLogs.filter((l) => l.bookingId === b.id && l.manual).sort((a, x) => (a.date < x.date ? 1 : -1));
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const program = d.documents.filter((x) => x.bookingId === b.id && x.kind === "PROGRAM").at(-1);
  const ops = canOperateBooking(user, b);
  const editable = ops && b.opsStatus === "IN_PROGRESS";
  const check = canCompleteOps(services, b);
  const pr = await payRequestsData();
  const requested = requestedByService(pr.requests, pr.lines);
  const requestedTotal = services.reduce((t, s) => t + (requested.get(s.id) ?? 0), 0);
  const todo = services.filter((s) => s.pendingAction && s.status !== "CANCELLED");
  const cancels = todo.filter((s) => s.pendingAction === "CANCEL");
  const cancelFee = (s: OpsService) => cancelFeeOf(s, d.suppliers.find((x) => x.id === s.supplierId)?.cancelPolicy, paidBySvc.get(s.id) ?? 0, today);
  const canPay = ops || canManageFinance(user);
  const funds = canPay ? fundOptionsOf(d, user) : undefined;
  const prepaid = prepaidFunds(d), cover = guideCover(d);
  const guideNote = guideAdvances(d.finTxns.filter((t) => t.bookingId === b.id)).filter(isUnsettled)
    .map((g) => `${d.resources.find((r) => r.id === g.resourceId)?.name ?? "Guide"} ${g.outstanding > 0 ? "còn giữ" : "chi quá, công ty nợ"} ${money(Math.abs(g.outstanding))}đ`).join(", ");
  // Hoàn tất tour là khoá chi phí: nhắc phần tiền chưa xong với guide, NCC
  const closeNotes = [guideNote && `Chưa quyết toán guide: ${guideNote}. Hoàn tất rồi thì thực chi của guide không sửa được chi phí nữa.`, f.supplierOver > 0.5 && `NCC còn phải hoàn ${money(f.supplierOver)}đ (dịch vụ đã huỷ / giảm giá sau khi trả). NCC không hoàn đủ thì ghi phần giữ lại thành Phí huỷ trước.`].filter(Boolean).join("\n");
  const myAssignments = d.assignments.filter((a) => a.bookingId === b.id);
  // Người đang phụ trách đã khoá / rời team vẫn hiện tên (không thì ô chọn hiện "Chưa phân công")
  const operators = d.users.filter((u) => isOpsTeam(u) || u.id === b.opsOwnerId).map((u) => ({ id: u.id, name: isOpsTeam(u) ? u.name : `${u.name} (không còn trong team Ops)` }));
  const checklist = departureChecklist({ booking: b, travellers, flights, services, paid: f.paid, awaiting: f.awaiting, supplierPaid: paidBySvc, today });
  const passportSoon = passportExpiring(travellers, b.startDate);
  const daysToGo = diffDays(today, b.startDate);
  const groups = groupBySupplier(services);
  const requests = d.supplierRequests.filter((r) => r.bookingId === b.id);
  // Số trên thanh icon của panel: NCC còn dịch vụ chưa gửi yêu cầu · phân công trùng lịch đoàn khác
  const toRequest = groups.filter((g) => !guideIdOf(g.key) && g.services.some((x) => canRequestSupplier(x) && x.status !== "REQUESTED")).length;
  const groupOf = new Map(groups.map((g) => [g.key, g]));
  // Ghi chú chung của bản Booking form đang làm theo (không phải nháp sales chưa gửi)
  const formNote = b.opsStatus === "NOT_SENT" ? undefined : (await loadBookingForm(b.id)).versions.at(-1)?.note;
  const clashCount = myAssignments.filter((a) => conflictsFor(a, activeAssignments(d)).some((x) => x.bookingId !== b.id)).length;
  const showProfit = canSeeProfit(user, b);
  // Bảng dịch vụ chia theo loại như sheet điều tour, trong loại xếp theo ngày (chưa có ngày xuống cuối)
  const sortedServices = [...services].sort((x, y) => SERVICE_CATEGORIES.indexOf(x.category) - SERVICE_CATEGORIES.indexOf(y.category) || (x.date ?? "9999").localeCompare(y.date ?? "9999"));
  const liveServices = services.filter((s) => s.status !== "CANCELLED");
  // Bản xác nhận cuối không ghi tình trạng: khách đọc như đã chắc chắn hết
  const expired = (kind: "voucher" | "guide") => ((kind === "voucher" ? b.voucherToken : b.guideToken) && docLinkUntil(kind, b) < today ? `Link đã hết hạn ${fmtDate(docLinkUntil(kind, b))}` : undefined);
  const unsure = liveServices.filter((s) => (s.status !== "BOOKED" || s.pendingAction) && !s.selfBooked && s.category !== "CANCELLATION").length;
  const liveTotal = liveServices.reduce((t, s) => t + serviceAmount(s), 0);
  // Vốn báo giá từng dòng (dòng của bản chính); dịch vụ thêm ngoài báo giá để trống
  const quotedBy = acceptedQuote ? quotedCostByService(linesWithSingles(acceptedQuote, d.quoteLines.filter((l) => l.quoteId === acceptedQuote.id)), services) : undefined;
  const quotedTotal = quotedBy ? [...quotedBy.values()].reduce((t, x) => t + x, 0) : 0;
  const linkedActual = quotedBy ? liveServices.filter((s) => quotedBy.has(s.id)).reduce((t, s) => t + serviceAmount(s), 0) : 0;
  const depositPct = (s: OpsService) => (s.supplierId ? d.suppliers.find((x) => x.id === s.supplierId)?.depositPct : undefined);
  const canPick = ops && !canManageFinance(user) && b.opsStatus !== "NOT_SENT";
  const payPicks: PayPick[] = canPick
    ? liveServices
        // Đang Cần huỷ: chưa biết phí, đợi huỷ xong rồi đề nghị trả dòng Phí huỷ
        .filter((s) => payeeKey(s) && !s.partnerPaid && s.pendingAction !== "CANCEL")
        .map((s) => ({ s, left: serviceAmount(s) - (paidBySvc.get(s.id) ?? 0) - (cover.get(s.id) ?? 0) - (requested.get(s.id) ?? 0) }))
        .filter((x) => x.left > 0.5)
        .map(({ s, left }) => ({
          serviceId: s.id, description: s.description, date: s.date, left, supplierKey: payeeKey(s)!,
          supplierName: s.supplierName ?? d.suppliers.find((x) => x.id === s.supplierId)?.name ?? "NCC",
          bankUnverified: !!s.supplierId && bankUnverified(payGuard.banksOf.get(s.supplierId) ?? []), dueDate: serviceDueDate(s, b, d.suppliers.find((x) => x.id === s.supplierId), serviceAmount(s) - left), amount: serviceAmount(s), depositPct: depositPct(s),
        }))
    : [];
  // Ngày điền sẵn khi thêm dịch vụ: khách sạn nối tiếp ngày trả phòng cuối, loại khác theo dòng cuối cùng loại; không vượt ngày về
  const nextDate = Object.fromEntries(SERVICE_CATEGORIES.map((c) => {
    const last = liveServices.filter((s) => s.category === c && !isImportCostLine(s)).map((s) => (c === "HOTEL" ? s.checkOut ?? s.date : s.date) ?? "").sort().at(-1);
    return [c, !last ? b.startDate : last > b.endDate ? b.endDate : last];
  }));
  const addProps = { bookingId: b.id, catalog, nextDate, importCost: importCost ? importCost.unitPrice * importCost.quantity : undefined };
  const shownCategories = SERVICE_CATEGORIES.filter((c) => services.some((s) => s.category === c) || (editable && c !== "CANCELLATION"));
  const emptyCategories = shownCategories.filter((c) => !services.some((s) => s.category === c));
  // Ô tick: đổi tình trạng nhiều dòng (phiếu đang mở) hoặc đề nghị thanh toán
  const showPick = editable || canPick;
  const payable = new Set(payPicks.map((p) => p.serviceId));
  const rowPicks = showPick ? sortedServices.filter((s) => editable || payable.has(s.id)).map((s) => ({ serviceId: s.id, label: s.description, amount: s.status === "CANCELLED" ? 0 : serviceAmount(s), off: s.status === "CANCELLED" })) : [];

  /** Gửi NCC từ menu của dòng: cả nhóm dòng còn mở của NCC đó đi chung 1 yêu cầu */
  const sendProps = (s: OpsService) => {
    if (s.selfBooked || s.category === "CANCELLATION" || isImportCostLine(s) || guideIdOf(payeeKey(s)) || !(canRequestSupplier(s) || (s.pendingAction === "CHANGE" && s.status !== "CANCELLED"))) return undefined;
    const g = payeeKey(s) ? groupOf.get(payeeKey(s)!) : undefined;
    const rows = g?.services.filter(canRequestSupplier) ?? [];
    return { key: g?.key ?? "", name: g?.supplierName ?? "", count: rows.length, resend: rows.length > 0 && rows.every((x) => x.status === "REQUESTED"), blocked: !g ? "Chọn NCC trong danh sách trước" : s.pendingAction ? "Bấm Đã đổi trước" : undefined };
  };

  /** Nội dung từng ô của 1 dòng — dùng chung cho bảng (máy tính, bản in) và thẻ (điện thoại) */
  const cells = (s: OpsService) => {
    const ref = { bookingId: b.id, serviceId: s.id, label: s.description };
    const dayNo = s.date ? diffDays(b.startDate, s.date) + 1 : 0;
    const amt = serviceAmount(s);
    const paid = paidBySvc.get(s.id) ?? 0, covered = cover.get(s.id) ?? 0, over = overpaidOf(s, paid);
    const st = serviceRequestState(s.id, pr.requests, pr.lines);
    const hotel = s.category === "HOTEL";
    const rooms = hotelRooms(s);
    const canCell = editable && !isImportCostLine(s);
    const dateText = s.date ? (
      <>
        <span className="block">{fmtDate(s.date).slice(0, 5)}{s.startTime && <b className="font-medium"> {s.startTime}</b>}{s.checkOut && ` → ${fmtDate(s.checkOut).slice(0, 5)}`}</span>
        <span className="block text-xs text-muted-foreground">{s.checkOut ? `${diffDays(s.date, s.checkOut)} đêm` : [WEEKDAY[new Date(`${s.date}T00:00:00Z`).getUTCDay()], dayNo >= 1 && `ngày ${dayNo}`].filter(Boolean).join(" · ")}</span>
      </>
    ) : <span className="text-muted-foreground">{s.checkOut ? `→ ${fmtDate(s.checkOut).slice(0, 5)}` : canCell ? <span className="print:hidden">+ ngày</span> : "—"}</span>;
    const payeeText = <>{s.supplierName ?? <span className="text-muted-foreground">{canCell ? <span className="print:hidden">+ chọn NCC</span> : "—"}</span>}{s.resourceId && s.category !== "GUIDE" && <span className="text-xs text-muted-foreground"> (guide)</span>}</>;
    const quoted = quotedBy?.get(s.id);
    const tone = s.status === "ON_HOLD" && s.holdUntil && s.holdUntil <= today ? "red" : SVC_TONE[s.status];
    const text = s.status === "ON_HOLD" && s.holdUntil ? `Giữ chỗ tới ${fmtDate(s.holdUntil).slice(0, 5)}` : SERVICE_STATUS_LABEL[s.status];
    return {
      date: (
        <>
          {canCell ? <DateCell {...ref} date={s.date} checkOut={s.checkOut} startTime={s.startTime} hotel={hotel}>{dateText}</DateCell> : dateText}
          {outOfTour(s, b) && !isImportCostLine(s) && <div className="text-xs font-medium text-rose-700">Ngoài ngày tour</div>}
        </>
      ),
      name: (
        <>
          <div className="font-medium">{s.description}</div>
          <div className="text-xs text-muted-foreground">{[s.region, extraDetail(s)].filter(Boolean).join(" · ")} {/* nút thêm ghi chú nằm cùng dòng này */}
            <NoteCell {...ref} value={s.note} editable={editable} />
          </div>
        </>
      ),
      payee: s.selfBooked ? (
        <><span className="text-muted-foreground">Khách tự đặt</span>{canCell ? <RefCell {...ref} value={s.bookingRef} /> : s.bookingRef && <div className="text-xs text-muted-foreground">{s.bookingRef}</div>}</>
      ) : (
        <>
          {canCell && s.category !== "CANCELLATION" ? <PayeeCell {...ref} category={s.category} payee={payeeKey(s)} name={s.supplierName} canCreate={catalog.canCreateSupplier}>{payeeText}</PayeeCell> : payeeText}
          {canCell ? <RefCell {...ref} value={s.bookingRef} /> : s.bookingRef && <div className="text-xs text-muted-foreground">{s.bookingRef}</div>}
          {/* Lái xe thường chỉ biết sát ngày: ô trống chỉ hiện khi sắp đi / đang đi, trước đó nhập ở nút Sửa */}
          {s.category === "TRANSPORT" && (canCell && (s.driverInfo || daysToGo <= 7) ? <RefCell {...ref} field="driverInfo" value={s.driverInfo} /> : s.driverInfo && <div className="text-xs text-muted-foreground">Lái xe: {s.driverInfo}</div>)}
          {s.contactInfo && <div className="text-xs text-muted-foreground">{s.contactInfo}</div>}
          {s.vat && <div className={cn("text-xs", s.vat === "VAT" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{VAT_LABEL[s.vat]}</div>}
          {s.invoiceReceivedAt && <div className="text-xs text-emerald-700">✓ Đã nhận HĐ{s.invoiceNo ? ` ${s.invoiceNo}` : ""}</div>}
        </>
      ),
      qty: rooms ? (
        <>
          {editable ? <NumberCell {...ref} field="rooms" value={rooms.rooms} /> : rooms.rooms}
          <div className="text-xs whitespace-nowrap text-muted-foreground">phòng × {rooms.nights} đêm</div>
        </>
      ) : (
        <>
          {editable ? <NumberCell {...ref} field="quantity" value={s.quantity} /> : String(s.quantity).replace(".", ",")}
          {hotel && !isImportCostLine(s) && <div className="text-xs whitespace-nowrap text-muted-foreground">phòng × đêm</div>}
        </>
      ),
      price: s.selfBooked ? <span className="text-muted-foreground">—</span> : (
        <>
          {(!editable || s.quantity !== 1) && <div className="font-medium">{money(amt)}</div>}
          {editable
            ? <div className={s.quantity !== 1 ? "text-xs text-muted-foreground" : "font-medium"}><NumberCell {...ref} field="unitPrice" value={s.unitPrice} />{s.quantity !== 1 && (hotel ? " / đêm" : " / đv")}</div>
            : s.quantity !== 1 && <div className="text-xs text-muted-foreground">{money(s.unitPrice)}{hotel ? " / đêm" : " / đv"}</div>}
          {s.status === "BOOKED" && unpriced(s) && <div className="text-xs font-medium text-rose-700">Chưa có giá</div>}
          {quoted && s.status !== "CANCELLED" && Math.abs(amt - quoted) >= 0.5 && <div className={cn("text-xs", amt > quoted ? "text-rose-700" : "text-emerald-700")}>{amt > quoted ? "+" : "−"}{money(Math.abs(amt - quoted))}</div>}
        </>
      ),
      status: (
        <>
          {s.selfBooked ? <Pill tone={s.status === "CANCELLED" ? "gray" : "green"}>{s.status === "CANCELLED" ? text : "Khách tự đặt"}</Pill>
            : editable ? <StatusCell {...ref} status={s.status} tone={tone} text={text} holdUntil={s.holdUntil} depositDue={s.depositDue} paid={paid} cancelFee={cancelFee(s)} reconfirmed={s.status === "BOOKED" && !s.pendingAction && s.category !== "CANCELLATION" ? !!s.reconfirmedAt : undefined} />
            : <Pill tone={tone}>{text}</Pill>}
          {s.pendingAction && <div className="text-xs font-medium text-rose-700">{s.pendingAction === "CHANGE" ? "Cần đổi" : "Cần huỷ"}</div>}
          {s.reconfirmedAt && s.status === "BOOKED" && <div className="text-xs text-emerald-700">✓ Chốt lại {fmtDate(vnDay(s.reconfirmedAt)).slice(0, 5)}</div>}
          {s.depositDue && s.status !== "CANCELLED" && !depositMet(amt, paid + covered, depositPct(s)) && <div className={cn("text-xs", s.depositDue <= today && !depositMet(amt, paid + covered + (requested.get(s.id) ?? 0), depositPct(s)) ? "font-medium text-rose-700" : "text-muted-foreground")}>hạn cọc {fmtDate(s.depositDue)}</div>}
          {s.supplierNote && <div className="max-w-40 text-xs whitespace-normal italic text-muted-foreground">“{s.supplierNote}”</div>}
        </>
      ),
      hasPay: !!s.partnerPaid || paid > 0 || covered > 0.5 || (!!st && st.status !== "PAID"),
      pay: (
        <>
          {s.partnerPaid && s.status !== "CANCELLED" && <div className="text-violet-700">Đại lý trả</div>}
          {over > 0 ? <div className="text-amber-700">NCC phải hoàn {money(over)}</div> : paid > 0 && (paid >= amt ? <div className="text-emerald-700" title={`Đã chi ${money(paid)}`}>✓ Đã chi</div> : <div>Đã chi <span className="whitespace-nowrap">{money(paid)}</span></div>)}
          {st && st.status !== "PAID" && <div className={cn("text-xs", st.status === "REJECTED" ? "text-rose-700" : "text-amber-700")} title={st.reason}>{PAY_REQ_STATUS_LABEL[st.status]}{st.status !== "REJECTED" && <> · <span className="whitespace-nowrap">{money(st.amount)}</span></>}</div>}
          {covered > 0.5 && <div className="text-xs text-sky-700" title="Guide đang giữ tiền cho khoản này, chờ quyết toán guide">Guide giữ {money(covered)}</div>}
          {!paid && covered <= 0.5 && !(st && st.status !== "PAID") && <span className="text-muted-foreground">—</span>}
        </>
      ),
      // Trên dòng chỉ Sửa · Xoá; thao tác khác (đề nghị TT, trả NCC, hoá đơn) trong ⋯
      actions: (
        <>
          {editable && <ServiceDialog bookingId={b.id} category={s.category} s={s} catalog={catalog} />}
          {editable && <DeleteServiceButton bookingId={b.id} serviceId={s.id} name={s.description} />}
          <ServiceRowMenu
            bookingId={b.id} bookingNo={b.bookingNo} serviceId={s.id} label={s.description} today={today}
            send={editable ? sendProps(s) : undefined}
            copy={editable && !isImportCostLine(s) ? { hotel, dated: !!s.date } : undefined}
            invoice={(ops || canManageFinance(user)) && s.status !== "CANCELLED" && !s.selfBooked ? { invoiceNo: s.invoiceNo, receivedAt: s.invoiceReceivedAt } : undefined}
            pay={canManageFinance(user) && s.status !== "CANCELLED" && amt - paid - covered - (requested.get(s.id) ?? 0) > 0.5 ? { due: amt - paid - covered - (requested.get(s.id) ?? 0), funds: payFunds(funds, prepaid, s.supplierId), methods: d.settings.paymentMethods, bankUnverified: !!s.supplierId && bankUnverified(payGuard.banksOf.get(s.supplierId) ?? []) } : undefined}
          />
        </>
      ),
    };
  };

  return (
    <>
        {/* Thao tác của phiếu điều tour: hàng thao tác đầu nội dung (đầu trang là khung chung của booking) */}
        <PageActions>
          <PrintButton />
          {ops && b.opsStatus !== "NOT_SENT" && canChangeCode(user, b) && <ChangeCodeDialog bookingId={b.id} code={b.code} />}
          {ops && b.opsStatus === "IN_PROGRESS" && b.status !== "CANCELLED" && <ShiftTourDialog bookingId={b.id} start={b.startDate} />}
          {ops && b.opsStatus === "IN_PROGRESS" && <CompleteOpsButton bookingId={b.id} ended={f.ended || b.status === "CANCELLED"} blocker={check.ok ? undefined : check.reason} warning={closeNotes || undefined} sum={{ revenue: f.revenue, cost: f.cost, profit: showProfit ? f.profit : undefined, supplierDue: f.supplierDue, receivable: f.receivable, zero: check.zero }} />}
          {ops && b.opsStatus === "COMPLETED" && <ReopenDialog bookingId={b.id} settled={!!b.settledAt} />}
        </PageActions>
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
            {b.customerName} · {fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {partyShort(b)} · Sales: {users.get(b.salesId)?.name}
          </span>
        </div>
        {b.opsStatus === "NOT_SENT" && <p className={cn(LINE_BOX, "text-sm text-amber-700")}>Sales chưa gửi booking cho điều hành.</p>}
        {b.opsStatus === "COMPLETED" && <p className={cn(LINE_BOX, "text-sm text-emerald-700")}>Đã hoàn tất tour ngày {fmtDate(b.opsCompletedAt)} bởi {users.get(b.opsCompletedById ?? "")?.name} — giá bán và chi phí đã khoá.</p>}
        {b.status === "CANCELLED" && b.opsStatus === "IN_PROGRESS" && <p className={cn(LINE_BOX, "text-sm text-rose-700 print:hidden")}>Booking đã huỷ {fmtDate(b.cancelledAt)}{b.cancelReason && ` · ${CANCEL_REASON_LABEL[b.cancelReason]}`}{b.cancelNote && `: ${b.cancelNote}`}. {todo.length ? "Huỷ từng dịch vụ với NCC ở danh sách dưới." : "Đã xử lý xong với NCC, bấm Hoàn tất tour để khoá số."}</p>}
        {b.status !== "CANCELLED" && b.opsStatus === "IN_PROGRESS" && f.ended && <p className={cn(LINE_BOX, "text-sm text-amber-700 print:hidden")}>Tour đã kết thúc, chưa hoàn tất.</p>}

        {todo.length > 0 && (
          <section className="space-y-2 print:hidden" aria-labelledby="ncc-todo">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="ncc-todo" className="flex items-center font-semibold">
                Cần xử lý với NCC <span className="ml-1.5 text-rose-700">{todo.length}</span>
                <InfoTip>Booking bị huỷ, hoặc Booking form bản mới đổi / bỏ dòng đã gửi NCC, đã đặt, đã trả tiền. Làm việc với NCC rồi bấm Đã đổi / Đã huỷ (kèm phí huỷ nếu có). Còn dòng ở đây thì chưa hoàn tất tour được.</InfoTip>
              </h2>
              {editable && cancels.length > 1 && <ResolveAllCancelButton bookingId={b.id} items={cancels.map((s) => ({ id: s.id, name: s.description, suggest: cancelFee(s) }))} />}
            </div>
            <ul className="divide-y rounded-xl border bg-card text-sm">
              {todo.map((s) => {
                const det = (s.pendingDetail ?? {}) as PendingDetail;
                const changes = FORM_FIELDS.filter((k) => k in det).map((k) => `${FIELD_LABEL[k]}: ${fmtField(k, s, det)}`);
                const sup = s.supplierId ? d.suppliers.find((x) => x.id === s.supplierId) : undefined;
                return (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <span className={cn("mr-3 text-xs font-semibold uppercase", s.pendingAction === "CHANGE" ? "text-amber-700" : "text-rose-700")}>{s.pendingAction === "CHANGE" ? "Cần đổi" : "Cần huỷ"}</span>
                      <span className="font-medium">{s.description}</span>
                      <span className="text-muted-foreground"> · {fmtDate(s.date)}{s.supplierName ? ` · ${s.supplierName}` : ""}{det.version ? ` · Booking form v${det.version}` : ""}</span>
                      {changes.length > 0 && <div className="text-xs">{changes.join(" · ")}</div>}
                    </div>
                    {editable && (
                      <div className="flex shrink-0 items-center gap-1">
                        {payeeKey(s) && s.status !== "PENDING" && s.status !== "DECLINED" && <SupplierNoteButton phone={sup?.phone} text={supplierChangeMessage({ booking: b, service: s, changes, operator: { name: user.name, phone: user.whatsapp } })} />}
                        {s.pendingAction === "CHANGE"
                          ? <ResolveChangeButton bookingId={b.id} serviceId={s.id} title={s.description} changes={changes} category={det.category ?? s.category} other={otherService(s, det)} payee={payeeKey(s)} supplierName={s.supplierName} unitPrice={s.unitPrice} bookingRef={s.bookingRef} status={s.status} hotel={(det.category ?? s.category) === "HOTEL"} canCreate={catalog.canCreateSupplier} />
                          : <ResolveCancelButton bookingId={b.id} serviceId={s.id} description={s.description} paid={paidBySvc.get(s.id) ?? 0} suggest={cancelFee(s)} />}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {formNote && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/40">
            <span className="font-semibold">Ghi chú chung của sales</span>
            <p className="whitespace-pre-line">{formNote}</p>
          </div>
        )}

        {b.status !== "CANCELLED" && <BirthdayList bookingId={b.id} items={tripBirthdays(travellers, b)} editable={editable} />}

        {/* Thanh chi phí: tổng chi phí NCC (+ lãi) · đã chi / chờ kế toán / còn phải trả */}
        <div className="grid gap-x-10 gap-y-3 rounded-xl border bg-card px-4 py-3.5 sm:px-5 md:grid-cols-[auto_minmax(0,1fr)] md:items-center print:hidden">
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">
              Chi phí NCC{quotedBy && <> · vốn báo giá {money(quotedTotal)}</>} · {b.status === "CANCELLED" ? `phí huỷ khách chịu ${money(f.sold)}` : `giá bán ${money(f.price)}`}
            </div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">
              {money(f.cost)}
              {showProfit && f.cost > 0 && <span className="ml-1.5 text-sm font-normal text-muted-foreground">· lãi {money(f.profit)} ({pct(f.marginPct)})</span>}
            </div>
            <div className="text-xs text-muted-foreground">Điều hành <span className="font-medium text-foreground">{users.get(b.opsOwnerId ?? "")?.name ?? "chưa gán"}</span></div>
          </div>
          <div className="min-w-0">
            <Meter parts={[
              { value: f.supplierPaid, className: "bg-emerald-500" },
              { value: requestedTotal, className: "bg-sky-500" },
              { value: f.supplierDue - requestedTotal, className: "bg-primary/15" },
            ]} />
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground tabular-nums [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5 [&>span]:before:size-2 [&>span]:before:rounded-full">
              <span className="before:bg-emerald-500">Đã chi <b className="font-medium text-foreground">{money(f.supplierPaid)}</b></span>
              {requestedTotal > 0 && <span className="before:bg-sky-500">Chờ kế toán <b className="font-medium text-foreground">{money(requestedTotal)}</b></span>}
              <span className="before:bg-primary/20">Còn phải trả <b className={cn("font-medium", f.supplierDue - requestedTotal > 0.5 ? "text-amber-700" : "text-foreground")}>{money(Math.max(0, f.supplierDue - requestedTotal))}</b></span>
            </div>
          </div>
        </div>

        {/* Từ 1024px: Việc còn lại, checklist, lưu ý nằm ở panel phải (booking-panel.tsx) */}
        {b.opsStatus !== "NOT_SENT" && <div className="lg:hidden print:block"><OpsTodo bookingId={b.id} value={b.opsTodo} editable={editable} /></div>}

        <PaySelectProvider items={payPicks} rows={rowPicks}>
          <section className="space-y-2" aria-labelledby="ops-services">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="ops-services" className="text-[15px] font-semibold">
                Dịch vụ{" "}
                <span className="text-sm font-normal text-muted-foreground tabular-nums">
                  {liveServices.length} dòng{f.pendingServices > 0 && <> · <span className="text-amber-700" title={check.ok ? undefined : check.reason}>{f.pendingServices} chưa xác nhận</span></>} · {money(liveTotal)}
                </span>
              </h2>
              {editable && <span className="print:hidden"><AddServiceMenu categories={[...SERVICE_CATEGORIES]} {...addProps} /></span>}
            </div>
            {sortedServices.length === 0 && !editable ? (
              <p className="text-sm text-muted-foreground">Chưa có dịch vụ.</p>
            ) : (
              <>
              {/* Điện thoại: mỗi dịch vụ một thẻ (bảng 9 cột phải kéo ngang) */}
              <div className="space-y-4 md:hidden print:hidden">
                {shownCategories.map((cat) => {
                  const rows = sortedServices.filter((x) => x.category === cat);
                  const live = rows.filter((x) => x.status !== "CANCELLED");
                  return (
                    <section key={cat} aria-label={SERVICE_CATEGORY_LABEL[cat]} className="space-y-2">
                      <div className="flex min-h-7 items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                        <span><span className={cn("font-semibold", rows.length > 0 && "text-foreground")}>{SERVICE_CATEGORY_LABEL[cat]}</span>{rows.length > 0 && ` · ${live.length} dòng · ${money(live.reduce((t, x) => t + serviceAmount(x), 0))}`}</span>
                        {editable && <AddServiceButton category={cat} {...addProps} />}
                      </div>
                      {rows.map((s) => {
                        const c = cells(s);
                        return (
                          <article key={s.id} aria-label={s.description} className={cn("group/row space-y-2 rounded-xl border bg-card p-3 text-sm", s.status === "CANCELLED" && "text-muted-foreground line-through")}>
                            <div className="flex items-start gap-2.5">
                              {showPick && <span className="pt-0.5"><PaySelectBox id={s.id} label={s.description} /></span>}
                              <div className="min-w-0 flex-1">{c.name}</div>
                              <div className="shrink-0">{c.status}</div>
                            </div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                              <div className="tabular-nums">{c.date}</div>
                              <div className="text-right tabular-nums">{c.price}</div>
                              <div className="min-w-0">{c.payee}</div>
                              <div className="text-right tabular-nums">{c.qty}</div>
                            </div>
                            <div className="flex items-center justify-between border-t pt-1.5"><div className="tabular-nums">{c.pay}</div><div>{c.actions}</div></div>
                          </article>
                        );
                      })}
                    </section>
                  );
                })}
                <div className="flex justify-between rounded-xl border bg-card px-3 py-2 text-sm font-semibold tabular-nums"><span>Tổng</span><span>{money(liveTotal)}</span></div>
              </div>
              <div className="@container/svc overflow-hidden rounded-xl border bg-card max-md:hidden print:block! print:overflow-visible print:rounded-none">
                <Table containerClassName="print:overflow-visible" className="@max-[54rem]/svc:[&_td]:px-1.5 @max-[54rem]/svc:[&_th]:px-1.5 print:text-[10px] print:[&_*]:text-[length:inherit] print:[&_td]:p-1 print:[&_td]:whitespace-normal print:[&_th]:h-7 print:[&_th]:px-1 print:[&_tr]:break-inside-avoid">
                  <TableHeader>
                    <TableRow>
                      {showPick && <TableHead className="w-8 pl-3 print:hidden"><PaySelectAll /></TableHead>}
                      <TableHead className={cn(!showPick && "pl-3")}>Ngày</TableHead>
                      <TableHead>Dịch vụ</TableHead>
                      <TableHead className={NCC_COL}>NCC</TableHead>
                      <TableHead className="text-right">SL</TableHead>
                      <TableHead className="text-right">Giá đặt</TableHead>
                      {quotedBy && <TableHead className="text-right @max-[68rem]/svc:hidden print:hidden">Vốn báo giá<InfoTip>Giá vốn của dòng này trong báo giá RV{acceptedQuote!.revision} (bản chính). Dưới Giá đặt: chênh so với vốn báo — đỏ là đắt hơn, xanh là rẻ hơn. Trống: dịch vụ thêm ngoài báo giá.</InfoTip></TableHead>}
                      <TableHead>Tình trạng</TableHead>
                      <TableHead className={FULL_COL}>Thanh toán</TableHead>
                      <TableHead className="print:hidden"><span className="sr-only">Thao tác</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shownCategories.filter((c) => sortedServices.some((x) => x.category === c)).map((cat) => {
                      const rows = sortedServices.filter((x) => x.category === cat);
                      const live = rows.filter((x) => x.status !== "CANCELLED");
                      return (
                    <Fragment key={cat}>
                    <TableRow className="bg-muted/60 hover:bg-muted/60">
                      <TableCell colSpan={(showPick ? 1 : 0) + 8 + (quotedBy ? 1 : 0)} className="py-1 pl-3 text-xs text-muted-foreground tabular-nums">
                        <span className="inline-flex min-h-7 items-center gap-2">
                          <span><span className={cn("font-semibold", rows.length > 0 && "text-foreground")}>{SERVICE_CATEGORY_LABEL[cat]}</span>{rows.length > 0 && ` · ${live.length} dòng · ${money(live.reduce((t, x) => t + serviceAmount(x), 0))}`}</span>
                          {editable && <AddServiceButton category={cat} {...addProps} />}
                        </span>
                      </TableCell>
                    </TableRow>
                    {rows.map((s) => {
                      const c = cells(s);
                      return (
                        <TableRow key={s.id} className={cn("group/row", s.status === "CANCELLED" && "text-muted-foreground line-through")}>
                          {showPick && <TableCell className="pl-3 print:hidden"><PaySelectBox id={s.id} label={s.description} /></TableCell>}
                          <TableCell className={cn("whitespace-nowrap tabular-nums print:whitespace-nowrap!", !showPick && "pl-3")}>{c.date}</TableCell>
                          <TableCell className="min-w-48 whitespace-normal print:min-w-0">{c.name}<div className={cn("mt-0.5 text-xs", NCC_SUB)}>{c.payee}</div></TableCell>
                          <TableCell className={cn("max-w-52 min-w-32 text-sm whitespace-normal print:min-w-0", NCC_COL)}>{c.payee}</TableCell>
                          <TableCell className="text-right tabular-nums">{c.qty}</TableCell>
                          <TableCell className="text-right tabular-nums">{c.price}</TableCell>
                          {quotedBy && (
                            <TableCell className="text-right text-muted-foreground tabular-nums @max-[68rem]/svc:hidden print:hidden">
                              {quotedBy.has(s.id) ? (quotedBy.get(s.id) ? money(quotedBy.get(s.id)!) : "—") : <span className="text-xs">ngoài BG</span>}
                            </TableCell>
                          )}
                          <TableCell className="max-w-48 min-w-32 whitespace-normal">{c.status}{c.hasPay && <div className={cn("mt-0.5 text-xs tabular-nums", FULL_SUB)}>{c.pay}</div>}</TableCell>
                          <TableCell className={cn("max-w-36 text-sm whitespace-normal tabular-nums", FULL_COL)}>{c.pay}</TableCell>
                          <TableCell className="whitespace-nowrap text-right @max-[54rem]/svc:w-12 @max-[54rem]/svc:px-1 @max-[54rem]/svc:whitespace-normal print:hidden">{c.actions}</TableCell>
                        </TableRow>
                      );
                    })}
                    </Fragment>
                      );
                    })}
                    {/* Loại chưa có dòng: gom 1 hàng để thêm ngay tại chỗ, không in */}
                    {emptyCategories.length > 0 && (
                      <TableRow className="bg-muted/60 hover:bg-muted/60 print:hidden">
                        <TableCell colSpan={(showPick ? 1 : 0) + 8 + (quotedBy ? 1 : 0)} className="py-1 pl-3 text-xs whitespace-normal text-muted-foreground">
                          {sortedServices.length > 0 && <span className="mr-1">Thêm loại khác:</span>}
                          {emptyCategories.map((c) => <AddServiceButton key={c} category={c} {...addProps} named />)}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                  {/* Bản in nhiều trang: dòng Tổng chỉ in 1 lần ở cuối */}
                  <TableFooter className="print:table-row-group">
                    <TableRow>
                      {showPick && <TableCell className="print:hidden" />}
                      <TableCell colSpan={2} className="pl-3">Tổng</TableCell>
                      <TableCell className={NCC_COL} />
                      <TableCell />
                      <TableCell className="text-right font-semibold tabular-nums">{money(liveTotal)}</TableCell>
                      {quotedBy && (
                        <TableCell className="text-right tabular-nums @max-[68rem]/svc:hidden print:hidden">
                          <div className="text-muted-foreground">{money(quotedTotal)}</div>
                          {Math.abs(linkedActual - quotedTotal) >= 0.5 && <div className={cn("text-xs", linkedActual > quotedTotal ? "text-rose-700" : "text-emerald-700")} title="Chênh của các dòng có trong báo giá">{linkedActual > quotedTotal ? "+" : "−"}{money(Math.abs(linkedActual - quotedTotal))}</div>}
                        </TableCell>
                      )}
                      <TableCell />
                      <TableCell className={FULL_COL} />
                      <TableCell className="print:hidden" />
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
              </>
            )}
            <PaySelectBar hasPartner={!!b.partnerId} bookingId={b.id} canStatus={editable} canRequest={canPick} bookingNo={b.bookingNo} today={today} />
          </section>
        </PaySelectProvider>

          <Card className="gap-3 lg:hidden print:hidden">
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
                    <span className={c.ok ? "text-emerald-700" : "text-amber-700"}>{c.ok ? "✓" : "○"}</span>
                    <span className={c.ok ? "text-muted-foreground" : ""}>{c.label}</span>
                    {c.detail && <span className="text-xs text-muted-foreground">({c.detail})</span>}
                    {c.key === "final" && canMarkFinalConfirmation(user, b) && <span className="ml-auto"><FinalConfirmationToggle bookingId={b.id} sent={!!b.finalConfirmationAt} /></span>}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <PanelSlot id="ncc" icon="supplier" label="Nhà cung cấp" count={toRequest} tone="warn">
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Nhà cung cấp<InfoTip>Gửi 1 yêu cầu cho mỗi NCC kèm link để NCC tự xác nhận và nhập mã đặt chỗ</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="divide-y text-sm">
              {groups.length === 0 && <p className="text-muted-foreground">Chưa có dịch vụ.</p>}
              {groups.map((g) => {
                const open = g.services.filter((x) => canRequestSupplier(x) && x.status !== "REQUESTED"), resend = g.services.filter((x) => canRequestSupplier(x) && x.status === "REQUESTED").length;
                const waiting = g.services.filter((x) => x.status === "REQUESTED" || x.status === "ON_HOLD" || x.status === "WAITLIST");
                const done = g.services.filter((x) => x.status === "BOOKED").length;
                const last = requests.filter((r) => (g.supplierId ? r.supplierId === g.supplierId : r.supplierName.toLowerCase() === g.supplierName.toLowerCase())).at(-1);
                return (
                  <div key={g.key} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{g.supplierName}</div>
                      <div className="text-xs text-muted-foreground">
                        {done}/{g.services.length} đã xác nhận{waiting.length > 0 && <> · {waiting.length} chờ NCC</>}{open.length > 0 && <> · {open.length} chưa gửi</>}
                        {last && <> · gửi {fmtDateTime(last.createdAt)}{last.respondedAt ? " · NCC đã trả lời" : last.viewedAt ? " · NCC đã mở link" : " · NCC chưa mở"}</>}
                      </div>
                    </div>
                    {editable && g.supplierName !== "Chưa có nhà cung cấp" && !guideIdOf(g.key) && open.length + resend > 0 && (
                      <SupplierRequestButton bookingId={b.id} supplierKey={g.key} supplierName={g.supplierName} count={open.length + resend} resend={open.length === 0} />
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
          </PanelSlot>

        <PanelSlot id="docs" icon="doc" label="Giấy tờ">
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
            <BookingLinkRow bookingId={b.id} kind="voucher" warn={expired("voucher") ?? ([!emergencyPhone(d, b) && "Chưa có số gọi khẩn (WhatsApp của điều hành hoặc số công ty)", unsure && `Còn ${unsure} dịch vụ chưa chắc chắn, khách thấy “to be confirmed”`].filter(Boolean).join(". ") || undefined)} token={b.voucherToken} title="Xác nhận cuối cho khách (tiếng Anh)" hint="Chương trình từng ngày, khách sạn + địa chỉ + mã đặt chỗ, chuyến bay, guide, lái xe, số gọi khẩn. Gửi bằng mẫu tin có {{voucher_link}} thì tự đánh dấu đã gửi. Link hết hạn 30 ngày sau ngày về." canEdit={ops || canMarkFinalConfirmation(user, b)} />
            <BookingLinkRow bookingId={b.id} kind="guide" warn={expired("guide")} token={b.guideToken} title="Phiếu guide cả đoàn" hint="Mọi ngày của tour, dùng khi guide do nhà cung cấp cử. Guide / tài xế trong danh bạ có phiếu riêng ở mục Guide & tài xế. Có số hộ chiếu khách. Link hết hạn 7 ngày sau ngày về." canEdit={ops} />
          </CardContent>
        </Card>

        </PanelSlot>

        <PanelSlot id="guide" icon="guide" label="Guide & tài xế" count={clashCount} tone="bad">
        <Card className="gap-3 print:hidden">
          <CardHeader>
            <CardTitle>Guide & tài xế<InfoTip>Phân công theo ngày; người bị xếp trùng ngày với đoàn khác được đánh dấu đỏ</InfoTip></CardTitle>
            {ops && b.opsStatus !== "COMPLETED" && (
              <CardAction>
                <AssignDialog bookingId={b.id} start={b.startDate} end={b.endDate} resources={d.resources} assignments={activeAssignments(d)} codes={Object.fromEntries(d.bookings.map((x) => [x.id, x.code]))} guideLines={editable ? liveServices.flatMap((s) => (s.category === "GUIDE" && s.resourceId ? [s.resourceId] : [])) : undefined} openGuideLines={liveServices.filter((s) => s.category === "GUIDE" && !s.resourceId && !s.selfBooked).length} />
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="divide-y text-sm">
            {myAssignments.length === 0 && <p className="text-muted-foreground">Chưa phân công guide / tài xế.{services.some((x) => x.category === "GUIDE" && x.status !== "CANCELLED") && " Booking có dịch vụ guide."}</p>}
            {myAssignments.map((a) => {
              const r = d.resources.find((x) => x.id === a.resourceId);
              const clash = conflictsFor(a, activeAssignments(d)).filter((x) => x.bookingId !== b.id);
              return (
                <div key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{r ? RESOURCE_KIND_LABEL[r.kind] : "?"}</span>
                  <span className="font-medium">{r?.name}</span>
                  {r?.phone && <a href={`tel:${r.phone.replace(/\s/g, "")}`} className="text-primary hover:underline">{r.phone}</a>}
                  <span className="text-muted-foreground">{r?.languages ?? r?.vehicle}</span>
                  <span className="text-muted-foreground">· {fmtDate(a.dateFrom)} – {fmtDate(a.dateTo)} ({dayCount(a)} ngày)</span>
                  {a.note && <span className="text-xs italic text-muted-foreground">“{a.note}”</span>}
                  {clash.length > 0 && <span className="text-xs font-medium text-rose-700">⚠ trùng lịch: {clash.map((x) => d.bookings.find((y) => y.id === x.bookingId)?.code).join(", ")}</span>}
                  {ops && <span className="ml-auto flex items-center">
                    {b.opsStatus !== "NOT_SENT" && b.status !== "CANCELLED" && !(docLinkUntil("guide", b) < today) && <GuideSheetButton bookingId={b.id} assignmentId={a.id} phone={r?.phone} text={`Chào ${r?.name ?? "anh/chị"}, EmoAsia Travel gửi phiếu đoàn ${b.customerName} (${b.code}), ${fmtDate(a.dateFrom)} – ${fmtDate(a.dateTo)}, ${b.adults + b.children} khách:`} sign={[user.name, user.whatsapp].filter(Boolean).join(" · ")} />}
                    {b.opsStatus !== "COMPLETED" && <RemoveAssignmentButton bookingId={b.id} id={a.id} />}
                  </span>}
                </div>
              );
            })}
          </CardContent>
        </Card>

        </PanelSlot>

        <div className="grid gap-4 lg:hidden print:grid">
          <Card>
            <CardHeader>
              <CardTitle>Thông tin điều hành</CardTitle>
              {ops && <CardAction className="print:hidden"><OpsInfoDialog b={b} bkkOptions={[...new Set(["Booking", "Booked", ...d.bookings.map((x) => x.bkkStatus?.trim()).filter((x): x is string => !!x)])].sort()} /></CardAction>}
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p><span className="text-muted-foreground">Phone: </span>{b.phone ?? "—"}</p>
              <p><span className="text-muted-foreground">Email: </span>{b.email ?? "—"}</p>
              <p><span className="text-muted-foreground">Khách đã trả: </span>{money(f.credited)} · <span className="text-muted-foreground">còn lại </span>{money(f.receivable)}</p>
              {program && (
                <a href={program.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline"><ExternalLink className="size-3.5" /> Chương trình {program.label}</a>
              )}
              <p><span className="text-muted-foreground">BKK: </span>{b.bkkStatus ?? "—"} · <span className="text-muted-foreground">Cut-off: </span>{fmtDate(b.cutOffDate) || "—"}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Ăn uống · Lưu ý · Ghi chú</CardTitle>
              {/* Sửa ở mục Danh sách khách (một chỗ sửa) — phiếu điều tour chỉ hiện để xem / in */}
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

        {programDocOf(b, d.documents, d.quotes) && <ProgramDocCard doc={programDocOf(b, d.documents, d.quotes)!} />}

        <FlightsCard b={b} flights={flights} travellers={travellers} edit={false} manageHref={canEditTravellers(user, b) ? bookingUrl(b, "travellers") : undefined} />

        {acceptedQuote && programDays.length > 0 && (
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Chương trình chính · RV{acceptedQuote.revision}<InfoTip>Lịch từng ngày và nơi nghỉ đã hứa với khách{acceptedQuote.pricingMode === "MANUAL" && " (báo giá giá tay — không tự tạo dòng dịch vụ, điều hành nhập dịch vụ theo lịch này)"}</InfoTip></CardTitle>
              {newerQuote && <CardDescription className="text-amber-700 dark:text-amber-300">Có bản mới hơn RV{newerQuote.revision}{newerQuote.customerConfirmedAt ? " khách đã xác nhận" : " đã gửi khách"} — chưa phải revision chính, hỏi sales trước khi đặt</CardDescription>}
              <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={bookingQuoteUrl(b, acceptedQuote.revision)}>Mở chương trình</Link></Button></CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <Table className={PRINT_TABLE}>
                <TableHeader>
                  <TableRow><TableHead className="px-6">Ngày</TableHead><TableHead>Lịch trình</TableHead><TableHead>Bữa ăn</TableHead><TableHead className="pr-6">Nghỉ đêm</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {programDays.map((x) => (
                    <TableRow key={x.dayNo}>
                      <TableCell className="px-6 whitespace-nowrap">Ngày {x.dayNo} · {fmtDate(addDays(programFrom, x.dayNo - 1))}</TableCell>
                      <TableCell><div className="font-medium">{x.title}</div></TableCell>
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
          <div className="print:hidden"><CostComparisonCard
            c={compareCosts(linesWithSingles(acceptedQuote, d.quoteLines.filter((l) => l.quoteId === acceptedQuote.id)), services)}
            revision={acceptedQuote.revision}
            quoteId={acceptedQuote.id}
          /></div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Danh sách đoàn ({travellers.length}/{headCount(b)})</CardTitle>
            {passportSoon.length > 0 && <CardDescription className="text-amber-700 dark:text-amber-300">⚠ {passportSoon.length} hộ chiếu còn hạn dưới 6 tháng tính từ ngày đến</CardDescription>}
            <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={bookingUrl(b, "travellers")}>{canEditTravellers(user, b) ? "Sửa danh sách" : "Xem danh sách"}</Link></Button></CardAction>
          </CardHeader>
          <CardContent className="px-0">
            <Table className={PRINT_TABLE}>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">#</TableHead><TableHead>Họ tên</TableHead><TableHead className="print:hidden">Giới tính</TableHead><TableHead>Ngày sinh</TableHead>
                  <TableHead>Hộ chiếu</TableHead><TableHead>Quốc tịch</TableHead><TableHead>Visa</TableHead><TableHead className="pr-6">Ghi chú</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {travellers.map((t, i) => (
                  <TableRow key={t.id}>
                    <TableCell className="px-6">{i + 1}</TableCell>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell className="print:hidden">{t.sex}</TableCell>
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

        <SupplierTxnsCard d={d} b={b} user={user} canPay={canPay} funds={funds} today={today} className="print:hidden" payReqs={pr} />

        <Card>
          <CardHeader><CardTitle>Operation notes<InfoTip>Yêu cầu / thay đổi của khách chuyển cho điều hành — in kèm phiếu điều tour. Trao đổi nhanh với đồng nghiệp: Internal notes ngay bên dưới.</InfoTip></CardTitle></CardHeader>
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
    </>
  );
}
