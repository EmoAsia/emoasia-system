import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { bookingUrl } from "@/lib/trip-nav";
import { allBookingViews, db, usersMap } from "@/lib/data/repo";
import { todayISO } from "@/lib/domain/dates";
import { scheduleStatus, type PaymentDue } from "@/lib/domain/schedule";
import { can, canSeeBooking, canSeeProfit, isOpsTeam, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { payPart } from "@/lib/domain/booking-list";
import { bookingToVnd, sellingPriceRaw } from "@/lib/domain/finance";
import { BookingsTable, type BookingRow } from "./bookings-table";
import { NewBookingDialog } from "./new-booking-dialog";

export const metadata = { title: "Bookings" };

export default async function BookingsPage() {
  const user = await requireUser();
  if (!can(user, "booking.view")) notFound();
  const today = todayISO();
  const users = await usersMap();
  const d0 = await db();
  // Dịch vụ của phiếu điều tour (không tính dòng huỷ) — cột Giai đoạn "Đang điều · đã xác nhận / tổng"
  const svcTotal = new Map<string, number>();
  for (const sv of d0.services) if (sv.status !== "CANCELLED") svcTotal.set(sv.bookingId, (svcTotal.get(sv.bookingId) ?? 0) + 1);
  const duesBy = new Map<string, PaymentDue[]>();
  for (const x of d0.paymentDues) duesBy.set(x.bookingId, [...(duesBy.get(x.bookingId) ?? []), x]);
  const paysBy = new Map<string, typeof d0.payments>();
  for (const x of d0.payments) paysBy.set(x.bookingId, [...(paysBy.get(x.bookingId) ?? []), x]);
  const rows: BookingRow[] = (await allBookingViews(today))
    .filter((v) => canSeeBooking(user, v.booking))
    .map(({ booking: b, finance: f, commission: c }) => {
      const showProfit = canSeeProfit(user, b);
      // Ops không xem lợi nhuận (DESIGN.md mục 3): không gửi giá bán / tiền thu xuống bảng — có chi phí thì trừ ra được lợi nhuận
      const money = <T,>(v: T, none: T): T => (showProfit ? v : none);
      // Đợt thanh toán đã quá hạn mà chưa thu đủ (theo invoice)
      const late = b.status === "CANCELLED" ? [] : scheduleStatus(duesBy.get(b.id) ?? [], f.paid, today).filter((x) => x.state === "OVERDUE");
      return {
        id: b.id,
        href: bookingUrl(b),
        bookingNo: b.bookingNo,
        code: b.code,
        customerName: b.customerName,
        salesId: b.salesId,
        salesName: users.get(b.salesId)?.name ?? "",
        supportName: b.supportSalesId ? users.get(b.supportSalesId)?.name ?? "" : "",
        closedAt: b.closedAt,
        startDate: b.startDate,
        endDate: b.endDate,
        pax: b.adults + b.children,
        nationality: b.nationality ?? "",
        status: b.status,
        opsStatus: b.opsStatus,
        price: money(f.price, 0),
        // Các cột tiền quy VND (cộng tổng được); tiền tệ gốc + tỷ giá ở cột riêng
        landTourVN: money(bookingToVnd(b, b.landTourVN), 0),
        landTourIntl: money(bookingToVnd(b, b.landTourIntl), 0),
        airfare: money(bookingToVnd(b, b.airfare), 0),
        currency: b.currency ?? "VND",
        fxRate: b.currency === "USD" ? b.fxRate ?? 1 : 1,
        priceOrig: money(sellingPriceRaw(b), 0),
        opsOwnerId: b.opsOwnerId ?? "none",
        cutOffDate: b.cutOffDate ?? "",
        otherNotes: b.otherNotes ?? "",
        opsOwnerName: b.opsOwnerId ? users.get(b.opsOwnerId)?.name ?? "" : "",
        cost: f.cost,
        profit: showProfit ? f.profit : null,
        // Chưa có chi phí → chưa tính được margin (tránh hiện 100%)
        margin: showProfit && f.cost > 0 ? f.marginPct : null,
        marginFlag: showProfit && f.cost > 0 ? f.marginFlag : null,
        paid: money(f.paid, 0),
        receivable: money(f.receivable, 0),
        overdue: money(late.reduce((t, x) => t + x.remaining, 0), 0),
        overdueSince: late[0]?.dueDate ?? "",
        // Đợt sớm nhất của invoice = đợt cọc (orderedInstallments) — hạn cọc khi chưa cọc
        depositDue: [...(duesBy.get(b.id) ?? [])].sort((x, y) => x.dueDate.localeCompare(y.dueDate))[0]?.dueDate ?? "",
        servicesTotal: svcTotal.get(b.id) ?? 0,
        servicesPending: f.pendingServices,
        deposit: payPart(showProfit ? paysBy.get(b.id) ?? [] : [], "DEPOSIT"),
        balance: payPart(showProfit ? paysBy.get(b.id) ?? [] : [], "BALANCE"),
        // Hoa hồng = sales chính + sales hỗ trợ (ẩn khi không được xem lợi nhuận)
        commission: showProfit && c.state !== "NONE" ? c.main.amount + (c.support?.amount ?? 0) : null,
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

  return (
    <>
      <PageHeader
        title="Bookings"
        actions={
          can(user, "request.create") && user.role !== "MARKETING" ? (
            <NewBookingDialog
              usdRate={(await db()).settings.usdRate}
              sources={(await db()).settings.requestSources}
              sales={(await db()).users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }))}
              me={user.id}
              meTag={{ tag: user.codeTag, salesCode: user.salesCode }}
              canAssign={can(user, "request.assign")}
              today={today}
            />
          ) : undefined
        }
      />
      <PageBody>
        <BookingsTable
          rows={rows}
          meId={user.id}
          salesOptions={salesOptions}
          months={months}
          closedMonths={closedMonths}
          opsOwnerOptions={opsOwnerOptions}
          today={today}
          showSales={can(user, "booking.view_all")}
          showFinance={can(user, "finance.view_all") || user.role === "SALES"}
          assignOps={can(user, "ops.edit_all") ? (await db()).users.filter((u) => u.active && isOpsTeam(u)).map((u) => ({ value: u.id, label: u.name })) : undefined}
        />
      </PageBody>
    </>
  );
}
