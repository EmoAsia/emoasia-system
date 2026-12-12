import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { TripBar } from "@/components/trip-bar";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge, OpsStatusBadge } from "@/components/status-badge";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { markTripRead } from "@/lib/data/notifications";
import { addMonths, PASSPORT_MIN_MONTHS, passportExpiring } from "@/lib/domain/ops";
import { fmtDate } from "@/lib/domain/dates";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import { VISA_STATUS_LABEL } from "@/lib/domain/types";
import { FlightsCard } from "./flights-card";
import { DeleteTravellerButton, GuestInfoDialog, TravellerDialog } from "./travellers-client";

import { HandoffBar } from "../handoff-bar";

export const dynamic = "force-dynamic";

/**
 * Danh sách khách + chuyến bay / visa / ăn uống: có ngay khi chốt booking.
 * Sales xin thông tin từ khách và nhập ở đây (trước hoặc sau khi gửi điều hành); điều hành dùng để đặt dịch vụ.
 * Sửa sau khi đã gửi điều hành → điều hành phụ trách được báo.
 */
export default async function TravellersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const users = await usersMap();
  await markTripRead(user.id, { requestId: b.requestId, bookingId: b.id });
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const pax = b.adults + b.children;
  const edit = canEditTravellers(user, b);
  const expiring = new Set(passportExpiring(travellers, b.startDate).map((t) => t.id));
  const noPassport = travellers.filter((t) => !t.passportNo?.trim()).length;
  const owner = b.opsOwnerId ? users.get(b.opsOwnerId)?.name : undefined;
  const flights = d.flights.filter((f) => f.bookingId === b.id);
  const noVisa = travellers.filter((t) => !t.visaStatus).length;

  return (
    <>
      <PageHeader info="Xin thông tin đoàn ngay khi khách cọc, nhập ở đây trước khi gửi điều hành. Phần còn thiếu bổ sung sau cũng được." title="Danh sách khách" crumbs={[{ href: "/bookings", label: "Bookings" }, { href: tripHomeHref(b), label: b.customerName }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "travellers")} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>}>
          <HandoffBar user={user} b={b} />
        </TripBar>
        {b.opsStatus !== "NOT_SENT" && (
          <p className="text-sm text-muted-foreground">Đã gửi điều hành — thay đổi ở đây được báo cho {owner ? `điều hành phụ trách (${owner})` : "team Ops"}.</p>
        )}

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Danh sách đoàn ({travellers.length}/{pax})<InfoTip>Họ tên đúng như hộ chiếu — dùng cho vé, tàu, du thuyền, khách sạn.</InfoTip></CardTitle>
            <CardDescription className="space-x-2 empty:hidden">
              {travellers.length < pax && <span className="text-amber-700 dark:text-amber-300">Còn thiếu {pax - travellers.length} khách.</span>}
              {travellers.length > pax && <span className="text-amber-700 dark:text-amber-300">Nhiều hơn số khách của booking ({pax}) — kiểm tra lại số người lớn / trẻ em.</span>}
              {noPassport > 0 && <span className="text-amber-700 dark:text-amber-300">{noPassport} khách chưa có số hộ chiếu.</span>}
              {noVisa > 0 && <span className="text-amber-700 dark:text-amber-300">{noVisa} khách chưa rõ visa.</span>}
              {expiring.size > 0 && <span className="text-rose-700 dark:text-rose-300">{expiring.size} hộ chiếu hết hạn trước {fmtDate(addMonths(b.startDate, PASSPORT_MIN_MONTHS))} (cần còn ≥ {PASSPORT_MIN_MONTHS} tháng từ ngày đến).</span>}
            </CardDescription>
            {edit && <CardAction><TravellerDialog bookingId={b.id} /></CardAction>}
          </CardHeader>
          <CardContent className="px-0">
            {travellers.length === 0 ? (
              <p className="px-6 text-sm text-muted-foreground">Chưa có khách nào.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-6">#</TableHead><TableHead>Họ tên</TableHead><TableHead>Giới tính</TableHead><TableHead>Ngày sinh</TableHead>
                    <TableHead>Hộ chiếu</TableHead><TableHead>Hết hạn</TableHead><TableHead>Quốc tịch</TableHead><TableHead>Visa</TableHead><TableHead>Phòng</TableHead><TableHead>Ghi chú</TableHead>
                    {edit && <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {travellers.map((t, i) => (
                    <TableRow key={t.id}>
                      <TableCell className="px-6">{i + 1}</TableCell>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell>{t.sex === "F" ? "Nữ" : t.sex === "M" ? "Nam" : t.sex}</TableCell>
                      <TableCell>{fmtDate(t.dob)}</TableCell>
                      <TableCell className="font-mono text-xs">{t.passportNo}</TableCell>
                      <TableCell className={expiring.has(t.id) ? "font-medium text-rose-700 dark:text-rose-300" : undefined}>{fmtDate(t.passportExpiry)}{expiring.has(t.id) && " ⚠"}</TableCell>
                      <TableCell>{t.nationality}</TableCell>
                      <TableCell className={t.visaStatus ? undefined : "text-amber-700 dark:text-amber-300"}>{t.visaStatus ? VISA_STATUS_LABEL[t.visaStatus] : "Chưa rõ"}</TableCell>
                      <TableCell>{t.room}</TableCell>
                      <TableCell>{t.note}</TableCell>
                      {edit && (
                        <TableCell className="pr-6 text-right whitespace-nowrap">
                          <TravellerDialog bookingId={b.id} t={t} />
                          <DeleteTravellerButton bookingId={b.id} travellerId={t.id} name={t.name} />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <FlightsCard b={b} flights={flights} travellers={travellers} edit={edit} />

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Ăn uống · Lưu ý · Ghi chú<InfoTip>Điều hành dùng để báo nhà hàng, khách sạn, guide</InfoTip></CardTitle>
            {edit && <CardAction><GuestInfoDialog b={b} /></CardAction>}
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
            {([
              ["Ăn uống, dị ứng, sức khoẻ", b.dietary],
              ["Lưu ý khác", b.otherNotes],
              ["Ghi chú chuyến bay", b.flightsInfo],
              ["Ghi chú visa", b.visaInfo],
            ] as const).map(([k, v]) => (
              <div key={k}>
                <div className="text-xs font-medium text-muted-foreground uppercase">{k}</div>
                <p className={v ? "whitespace-pre-line" : "text-muted-foreground"}>{v || "—"}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground">
          Xếp phòng cho cả đoàn ở mục <Link href={bookingUrl(b, "rooming")} className="underline">Rooming</Link>.
        </p>
      </PageBody>
    </>
  );
}
