import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { markTripRead } from "@/lib/data/notifications";
import { headCount } from "@/lib/domain/guests";
import { addMonths, PASSPORT_MIN_MONTHS, passportExpiring } from "@/lib/domain/ops";
import { fmtDate } from "@/lib/domain/dates";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import { VISA_STATUS_LABEL } from "@/lib/domain/types";
import { passportScanEnabled } from "@/lib/features";
import { GROUP_LIST_COLS, groupListFile, sexText } from "@/lib/domain/ops-docs";
import { partyShort } from "@/lib/domain/guests";
import { Button } from "@/components/ui/button";
import { FileSpreadsheet } from "lucide-react";
import { PageActions } from "../booking-shell";
import { PrintButton } from "../ops/ops-actions";
import { PassportScanDialog } from "./passport-scan";
import { FlightsCard } from "./flights-card";
import { DeleteTravellerButton, GuestInfoDialog, PasteTravellersDialog, TravellerDialog } from "./travellers-client";

export const metadata = { title: "Danh sách khách" };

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
  const pax = headCount(b);
  const edit = canEditTravellers(user, b);
  const expiring = new Set(passportExpiring(travellers, b.startDate).map((t) => t.id));
  const noPassport = travellers.filter((t) => !t.passportNo?.trim()).length;
  const owner = b.opsOwnerId ? users.get(b.opsOwnerId)?.name : undefined;
  const flights = d.flights.filter((f) => f.bookingId === b.id);
  const noVisa = travellers.filter((t) => !t.visaStatus).length;

  return (
    <>
      {travellers.length > 0 && (
        <PageActions>
          <Button asChild variant="outline" size="sm"><a href={`/api/bookings/${b.id}/travellers`} download><FileSpreadsheet /> Xuất Excel</a></Button>
          <PrintButton label="In / PDF" file={groupListFile(b.code)} />
        </PageActions>
      )}
      {/* Bản in riêng: chỉ danh sách đoàn, không có visa, chuyến bay, lưu ý nội bộ */}
      <section className="hidden print:block">
        <style>{"@page { size: A4 landscape; margin: 12mm; }"}</style>
        <h1 className="text-lg font-semibold">DANH SÁCH ĐOÀN</h1>
        <p className="mb-3 text-sm">CODE: {b.code} · {b.customerName} · {fmtDate(b.startDate)} – {fmtDate(b.endDate)} · {partyShort(b)}</p>
        <table className="w-full border-collapse text-xs [&_td]:border [&_td]:px-1.5 [&_td]:py-1 [&_th]:border [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-left [&_tr]:break-inside-avoid">
          <thead><tr>{GROUP_LIST_COLS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {travellers.map((t, i) => (
              <tr key={t.id}>
                <td>{i + 1}</td><td className="font-medium">{t.name}</td><td>{sexText(t.sex)}</td><td className="whitespace-nowrap">{fmtDate(t.dob)}</td><td>{t.nationality}</td>
                <td className="font-mono">{t.passportNo}</td><td className="whitespace-nowrap">{fmtDate(t.passportExpiry)}</td><td>{t.room}</td><td>{t.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="contents print:hidden">
        {b.opsStatus !== "NOT_SENT" && (
          <p className="text-sm text-muted-foreground">Đã gửi điều hành — thay đổi ở đây được báo cho {owner ? `điều hành phụ trách (${owner})` : "team Ops"}.</p>
        )}

        <Card className="gap-3">
          <CardHeader className="max-sm:flex max-sm:flex-col">
            <CardTitle>Danh sách đoàn ({travellers.length}/{pax})<InfoTip>Xin thông tin đoàn ngay khi khách cọc, nhập ở đây trước khi gửi điều hành (thiếu thì bổ sung sau). Họ tên đúng như hộ chiếu — dùng cho vé, tàu, du thuyền, khách sạn.</InfoTip></CardTitle>
            <CardDescription className="space-x-2 empty:hidden">
              {travellers.length < pax && <span className="text-amber-700 dark:text-amber-300">Còn thiếu {pax - travellers.length} khách.</span>}
              {travellers.length > pax && <span className="text-amber-700 dark:text-amber-300">Nhiều hơn số khách của booking ({pax}) — kiểm tra lại số người lớn / trẻ em.</span>}
              {noPassport > 0 && <span className="text-amber-700 dark:text-amber-300">{noPassport} khách chưa có số hộ chiếu.</span>}
              {noVisa > 0 && <span className="text-amber-700 dark:text-amber-300">{noVisa} khách chưa rõ visa.</span>}
              {expiring.size > 0 && <span className="text-rose-700 dark:text-rose-300">{expiring.size} hộ chiếu hết hạn trước {fmtDate(addMonths(b.startDate, PASSPORT_MIN_MONTHS))} (cần còn ≥ {PASSPORT_MIN_MONTHS} tháng từ ngày đến).</span>}
            </CardDescription>
            {edit && <CardAction className="flex flex-wrap justify-end gap-2">{passportScanEnabled(d.settings) && <PassportScanDialog bookingId={b.id} pax={pax} startDate={b.startDate} existing={travellers.map(({ id, name, dob, passportNo }) => ({ id, name, dob, passportNo }))} />}<PasteTravellersDialog bookingId={b.id} existing={travellers.map(({ name, passportNo }) => ({ name, passportNo }))} /><TravellerDialog bookingId={b.id} /></CardAction>}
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
                      <TableCell>{sexText(t.sex)}</TableCell>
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
      </div>
    </>
  );
}
