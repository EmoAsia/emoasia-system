import { quotesEnabled } from "@/lib/features";
import { requestUrl } from "@/lib/trip-nav";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { allBookingViews, db } from "@/lib/data/repo";
import { diffDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { quoteBadge } from "@/lib/domain/quote";
import { scheduleStatus } from "@/lib/domain/schedule";
import { TRIP_STAGES, tripStage, type TripStage } from "@/lib/domain/trip";
import { canSeeBooking, can, canEditRequest, canSeeTrip, canViewQuotes, canViewRequests, isSalesTeam } from "@/lib/rbac";
import type { Lead } from "@/lib/domain/types";
import { requireUser } from "@/lib/session";
import { SalesFilter } from "./sales-filter";
import { PipelineBoard, type CardData } from "./board";

export const metadata = { title: "Pipeline" };
export const dynamic = "force-dynamic";
/** Số thẻ tối đa mỗi cột (đã sắp theo độ ưu tiên) — cột dài xem đủ ở Requests / Bookings */
const COL_LIMIT = 60;

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const user = await requireUser();
  if (!canViewRequests(user)) notFound();
  const { s = "" } = await searchParams;
  const today = todayISO();
  const d = await db();
  const quotesOn = quotesEnabled(d.settings);
  const views = new Map((await allBookingViews(today)).map((v) => [v.booking.id, v]));
  const users = new Map(d.users.map((u) => [u.id, u]));
  const showSales = can(user, "request.view_all");

  const cols = new Map<TripStage, CardData[]>(TRIP_STAGES.map((st) => [st, []]));
  let lost = 0;
  // Chuyến đi = request (+ booking); booking cũ không có request gốc cũng tính là 1 chuyến
  const orphan = d.bookings
    .filter((b) => !b.requestId || !d.requests.some((r) => r.id === b.requestId))
    .map((b) => ({ r: { id: b.id, customerName: b.customerName, receivedAt: b.closedAt, status: "WON", bookingId: b.id, code: b.code } as Lead, b, href: `/bookings/${b.id}`, orphan: true }));
  const trips = [
    ...d.requests.map((r) => ({ r, b: r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined, href: requestUrl(r), orphan: false })),
    ...orphan,
  ];
  for (const { r, b, href, orphan } of trips) {
    // Booking cũ không có request: `r` chỉ là bản giả từ booking → xét quyền theo booking
    if (!canSeeTrip(user, orphan ? undefined : r, b)) continue;
    const salesId = b?.salesId ?? r.salesId;
    if (showSales && s && (s === "none" ? !!salesId : salesId !== s && b?.supportSalesId !== s)) continue;
    const stage = tripStage(r, b, today);
    if (stage === "LOST" || stage === "CANCELLED") {
      lost++;
      continue;
    }
    if (stage === "DONE" && b && diffDays(b.endDate, today) > 30) continue;
    const v = b ? views.get(b.id) : undefined;
    const flags: CardData["flags"] = [];
    if (!b && r.nextFollowUpAt && r.nextFollowUpAt <= today) flags.push({ icon: "fu", text: r.nextFollowUpAt < today ? "FU quá hạn" : "FU hôm nay", tone: r.nextFollowUpAt < today ? "red" : "amber" });
    if (b && v && canSeeBooking(user, b)) {
      const dues = scheduleStatus(d.paymentDues.filter((x) => x.bookingId === b.id), v.finance.paid, today, 3);
      if (dues.some((x) => x.state === "OVERDUE")) flags.push({ icon: "pay", text: "Quá hạn thu", tone: "red" });
      else if (dues.some((x) => x.state === "DUE_SOON")) flags.push({ icon: "pay", text: "Sắp thu", tone: "amber" });
      if (v.finance.marginFlag && can(user, "finance.view_all")) flags.push({ icon: "margin", text: v.finance.marginFlag === "HIGH" ? "Margin cao" : "Margin thấp", tone: "amber" });
    }
    const start = b?.startDate ?? r.travelStart;
    // Nhãn báo giá cho chuyến chưa chốt (và chuyến vừa chốt từ báo giá)
    const quote = (stage === "LEAD" || stage === "QUOTE" || stage === "WON") && !orphan && quotesOn && canViewQuotes(user, r, b)
      ? quoteBadge(d.quotes.filter((x) => x.requestId === r.id))
      : null;
    cols.get(stage as (typeof TRIP_STAGES)[number])!.push({
      id: r.id,
      // Chuyến đang báo giá: mở thẳng tab Báo giá
      href: quote && stage !== "WON" ? `${href}/quotes` : href,
      name: b?.customerName ?? r.customerName,
      code: b?.code ?? r.code,
      sales: salesId ? users.get(salesId)?.name : undefined,
      when: start ? fmtDate(start) : r.travelDateText,
      pax: b ? b.adults + b.children : r.pax,
      value: b && canSeeBooking(user, b) ? v?.finance.price : undefined,
      flags,
      quote,
      drag: !b && !orphan && canEditRequest(user, r) && user.role !== "MARKETING" ? { status: r.status, fu: r.nextFollowUpAt ?? undefined } : undefined,
      sortKey: stage === "LEAD" || stage === "QUOTE" ? `${flags.length ? 0 : 1}${r.nextFollowUpAt ?? "9"}${r.receivedAt}` : (start ?? "9"),
    });
  }
  for (const list of cols.values()) list.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  // Chỉ gửi số thẻ sẽ hiện + số đếm / tổng tiền của cả cột (cột Lead có thể vài nghìn thẻ)
  const totals = Object.fromEntries([...cols].map(([st, xs]) => [st, { n: xs.length, value: xs.reduce((t, c) => t + (c.value ?? 0), 0) }]));
  const shown = Object.fromEntries([...cols].map(([st, xs]) => [st, xs.slice(0, COL_LIMIT)]));
  const salesOpts = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name }));

  return (
    <>
      <PageHeader info={<>Mỗi thẻ là một chuyến đi, tự chuyển cột theo trạng thái (báo giá, chốt, gửi điều hành, ngày đi). Cột Hoàn tất hiện tour kết thúc trong 30 ngày. {lost > 0 && <>{lost} chuyến không chốt / đã huỷ được ẩn.</>}</>} title="Pipeline" actions={showSales ? <SalesFilter options={salesOpts} value={s} /> : undefined} />
      <PageBody>
        <PipelineBoard stages={TRIP_STAGES} cols={shown} totals={totals} showSales={showSales} dnd />
      </PageBody>
    </>
  );
}
