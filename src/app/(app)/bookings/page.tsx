import { partnerOptions } from "@/lib/data/customers";
import { notFound } from "next/navigation";
import { agesOf } from "@/lib/domain/guests";
import { PageBody, PageHeader } from "@/components/page-header";
import { bookingUrl } from "@/lib/trip-nav";
import { rowsOf } from "@/lib/data/core-cache";
import { allBookingViews, db, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { can, canSeeBooking, canSeeProfit, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { BOOKING_COLUMNS, bookingColumn, payPart } from "@/lib/domain/booking-list";
import { depositState, holdLate, holdText, isHolding } from "@/lib/domain/booking-state";
import { channelFilterOptions, channelFilterValues } from "@/lib/domain/channel";
import { visibleCommission } from "@/lib/domain/commission";
import { bookingToVnd, sellingPriceRaw } from "@/lib/domain/finance";
import { BookingsTable, type BookingRow } from "./bookings-table";
import { NewBookingDialog } from "./new-booking-dialog";
import { BookingsBoard } from "./bookings-board";
import { tripBirthdays } from "@/lib/domain/birthday";
import { BookingsCalendar } from "./bookings-calendar";
import type { BoardCard } from "@/components/board";
import { ParamFilter } from "@/components/param-filter";
import { ViewSwitch } from "@/components/view-switch";
import { boardCols, mapCols, pickView } from "@/lib/list-view";

export const metadata = { title: "Bookings" };

const VIEWS = ["list", "calendar", "board"] as const;

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ view?: string; s?: string; o?: string; c?: string; m?: string }> }) {
  const user = await requireUser();
  if (!can(user, "booking.view")) notFound();
  const { s = "", o = "", c = "", m, ...sp } = await searchParams;
  const view = pickView(sp.view, VIEWS);
  const today = todayISO();
  const users = await usersMap();
  const d0 = await db();
  const partners = partnerOptions(d0), partnerName = new Map(partners.map((p) => [p.id, p.name]));
  // Dịch vụ của phiếu điều tour (không tính dòng huỷ) — cột Giai đoạn "Đang điều · đã xác nhận / tổng"
  const svcTotal = new Map<string, number>();
  for (const sv of d0.services) if (sv.status !== "CANCELLED") svcTotal.set(sv.bookingId, (svcTotal.get(sv.bookingId) ?? 0) + 1);
  const paysBy = new Map<string, typeof d0.payments>();
  for (const x of d0.payments) paysBy.set(x.bookingId, [...(paysBy.get(x.bookingId) ?? []), x]);
  const allCommission = can(user, "commission.view_all");
  const rows: BookingRow[] = (await allBookingViews(today))
    .filter((v) => canSeeBooking(user, v.booking))
    .map(({ booking: b, finance: f, commission: c }) => {
      const showProfit = canSeeProfit(user, b);
      // Ops thấy giá bán (người dùng chốt 12/2026); tiền thu / đợt cọc không có cột cho Ops nên không gửi xuống
      const money = <T,>(v: T, none: T): T => (showProfit ? v : none);
      return {
        id: b.id,
        href: bookingUrl(b),
        bookingNo: b.bookingNo,
        code: b.code,
        customerName: b.customerName,
        find: [...rowsOf(d0.customerInvoices, "bookingId", b.id).map((x) => x.invoiceNo), b.phone, b.email].filter(Boolean).join(" "),
        channel: b.channel ?? "B2C",
        partnerId: b.partnerId ?? "",
        partner: partnerName.get(b.partnerId ?? "") ?? "",
        salesId: b.salesId,
        salesName: users.get(b.salesId)?.name ?? "",
        supportSalesId: b.supportSalesId ?? "",
        supportName: b.supportSalesId ? users.get(b.supportSalesId)?.name ?? "" : "",
        // Đang giữ chỗ chưa có ngày chốt: không lọt vào lọc theo Ngày chốt
        closedAt: isHolding(b) ? "" : b.closedAt,
        holdUntil: isHolding(b) ? b.holdUntil! : "",
        startDate: b.startDate,
        endDate: b.endDate,
        pax: b.adults + b.children,
        nationality: b.nationality ?? "",
        status: b.status,
        depositState: depositState(f),
        awaiting: money(f.awaiting, 0),
        refundDue: money(f.refundDue + f.overpaid, 0),
        opsStatus: b.opsStatus,
        price: f.price,
        // Các cột tiền quy VND (cộng tổng được); tiền tệ gốc + tỷ giá ở cột riêng
        landTourVN: bookingToVnd(b, b.landTourVN),
        landTourIntl: bookingToVnd(b, b.landTourIntl),
        airfare: bookingToVnd(b, b.airfare),
        currency: b.currency ?? "VND",
        fxRate: b.currency === "USD" ? b.fxRate ?? 1 : 1,
        priceOrig: sellingPriceRaw(b),
        opsOwnerId: b.opsOwnerId ?? "none",
        cutOffDate: b.cutOffDate ?? "",
        note: b.note ?? "",
        otherNotes: b.otherNotes ?? "",
        birthdays: b.status === "CANCELLED" ? [] : tripBirthdays(rowsOf(d0.travellers, "bookingId", b.id), b),
        opsOwnerName: b.opsOwnerId ? users.get(b.opsOwnerId)?.name ?? "" : "",
        cost: f.cost,
        // Chưa có chi phí → chưa tính được lãi, margin, hoa hồng (tránh hiện cả giá bán là lãi)
        profit: showProfit && !c.noCost ? f.profit : null,
        margin: showProfit && f.cost > 0 ? f.marginPct : null,
        marginFlag: showProfit ? f.marginFlag : null,
        paid: money(f.paid, 0),
        receivable: money(f.receivable, 0),
        overdue: money(f.overdue, 0),
        overdueSince: f.overdueSince ?? "",
        // Đợt sớm nhất của invoice = đợt cọc (orderedInstallments) — hạn cọc khi chưa cọc
        depositDue: f.dues[0]?.dueDate ?? "",
        servicesTotal: svcTotal.get(b.id) ?? 0,
        servicesPending: f.pendingServices,
        deposit: payPart(showProfit ? paysBy.get(b.id) ?? [] : [], "DEPOSIT"),
        balance: payPart(showProfit ? paysBy.get(b.id) ?? [] : [], "BALANCE"),
        // Hoa hồng: người xem được tất cả thấy cả sales chính + hỗ trợ, sales chỉ thấy phần của mình
        commission: showProfit && c.state !== "NONE" && !c.noCost ? visibleCommission(c, user.id, allCommission)?.total ?? null : null,
        commissionMonth: c.month,
        commissionState: c.state,
      };
    });
  const salesOptions = (await db()).users.filter((u) => (u.teams ?? []).includes("SALES")).map((u) => ({ value: u.id, label: u.name }));
  const months = [...new Set(rows.map((r) => r.commissionMonth))].sort().reverse();
  const closedMonths = [...new Set(rows.map((r) => r.closedAt?.slice(0, 7)).filter(Boolean))].sort().reverse();
  const opsOwnerOptions = [
    ...[...new Set(rows.map((r) => r.opsOwnerId).filter((id) => id !== "none"))]
      .map((id) => ({ value: id, label: users.get(id)?.name ?? id }))
      .sort((a, b) => a.label.localeCompare(b.label, "vi")),
    { value: "none", label: "Chưa giao" },
  ];

  const showSales = can(user, "booking.view_all");
  const showFinance = can(user, "finance.view_all") || user.role === "SALES";
  // Calendar / Board: lọc theo người, kênh bán ngay ở server (List có bộ lọc riêng của bảng)
  const by = (want: string, ids: (string | undefined)[]) => !want || (want === "none" ? !ids[0] || ids[0] === "none" : ids.includes(want));
  const picked = view === "list" ? rows : rows.filter((r) => (!showSales || (by(s, [r.salesId, r.supportSalesId]) && by(o, [r.opsOwnerId]))) && (!c || channelFilterValues(r.channel, r.partnerId).includes(c)));
  const filters = (
    <>
      {showSales && <>
      <ParamFilter param="s" label="Lọc theo sales" all="Tất cả sales" none="Chưa có sales" options={salesOptions} value={s} />
      <ParamFilter param="o" label="Lọc theo điều hành" all="Tất cả điều hành" none="Chưa giao" options={opsOwnerOptions.filter((x) => x.value !== "none")} value={o} />
      </>}
      <ParamFilter param="c" label="Lọc theo kênh bán" all="Tất cả kênh" options={channelFilterOptions(partners)} value={c} />
    </>
  );
  const listQuery = [showSales && s && s !== "none" && `&f.salesId=${encodeURIComponent(s)}`, showSales && o && `&f.opsOwnerId=${encodeURIComponent(o)}`, c && `&f.channel=${encodeURIComponent(c)}`].filter(Boolean).join("");

  const viewSwitch = <ViewSwitch path="/bookings" views={VIEWS} value={view} keep={{ s, o, c }} />;
  return (
    <>
      <PageHeader
        title="Bookings"
        actions={
          <>
          {can(user, "request.create") && user.role !== "MARKETING" ? (
            <NewBookingDialog
              usdRate={(await db()).settings.usdRate}
              ages={agesOf((await db()).settings)}
              sources={(await db()).settings.requestSources}
              partners={partners}
              sales={(await db()).users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }))}
              me={user.id}
              meTag={{ tag: user.codeTag, salesCode: user.salesCode }}
              canAssign={can(user, "request.assign")}
              today={today}
            />
          ) : null}
          </>
        }
      />
      <PageBody>
        {view === "calendar" && <BookingsCalendar viewSwitch={viewSwitch} rows={picked} today={today} month={m} filters={filters} />}
        {view === "board" && <BoardView viewSwitch={viewSwitch} rows={picked} today={today} filters={filters} showFinance={showFinance} showSales={showSales} listQuery={listQuery} />}
        {view === "list" && <BookingsTable
          viewSwitch={viewSwitch}
          rows={rows}
          partners={partners}
          meId={user.id}
          salesOptions={salesOptions}
          months={months}
          closedMonths={closedMonths}
          opsOwnerOptions={opsOwnerOptions}
          today={today}
          showSales={showSales}
          showFinance={showFinance}
          showCommission={allCommission || user.role === "SALES"}
          assignOps={can(user, "ops.edit_all") ? (await db()).users.filter((u) => u.active && isOpsTeam(u)).map((u) => ({ value: u.id, label: u.name })) : undefined}
        />}
      </PageBody>
    </>
  );
}

/** View Board: mỗi cột một chặng; chỉ gửi các thẻ đầu + số đếm / tổng tiền cả cột */
function BoardView({ rows, today, filters, showFinance, showSales, listQuery, viewSwitch }: { viewSwitch: React.ReactNode; listQuery: string; rows: BookingRow[]; today: string; filters: React.ReactNode; showFinance: boolean; showSales: boolean }) {
  const { cols, totals } = boardCols(
    rows,
    BOOKING_COLUMNS,
    (r) => bookingColumn(r, today),
    // Đã về / hoàn tất: mới về trước; còn lại: đi sớm trước
    (a, b, col) => (col === "ENDED" || col === "COMPLETED" ? b.endDate.localeCompare(a.endDate) : a.startDate.localeCompare(b.startDate)),
    (r) => r.price,
  );
  const card = (r: BookingRow): BoardCard => {
    const flags: BoardCard["flags"] = [];
    const open = r.opsStatus !== "COMPLETED";
    if (r.holdUntil) flags.push({ icon: "warn", text: holdText(r.holdUntil, today), tone: holdLate(r.holdUntil, today) ? "red" : "amber" });
    if (showFinance && r.overdue > 0) flags.push({ icon: "pay", text: "Quá hạn thu", tone: "red" });
    if (open && r.opsStatus === "IN_PROGRESS" && r.servicesPending > 0)
      flags.push({ icon: "ops", text: `${r.servicesPending}/${r.servicesTotal} DV chưa XN`, tone: r.cutOffDate && r.cutOffDate < today ? "red" : "amber" });
    if (open && r.opsStatus !== "NOT_SENT" && r.opsOwnerId === "none") flags.push({ icon: "warn", text: "Chưa giao điều hành", tone: "amber" });
    return {
      id: r.id, href: r.href, name: r.customerName, code: `${r.bookingNo} · ${r.code}`, when: `${fmtDate(r.startDate).slice(0, 5)} → ${fmtDate(r.endDate)}`,
      pax: r.pax, who: showSales ? r.salesName || "Chưa có sales" : undefined, whoMissing: !r.salesName, value: r.price, flags,
    };
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">{filters}</div>
      <div className="flex">{viewSwitch}</div>
      <BookingsBoard cols={mapCols(cols, card)} totals={totals} listQuery={listQuery} />
    </>
  );
}
