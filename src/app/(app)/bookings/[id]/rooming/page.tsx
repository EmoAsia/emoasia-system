import Link from "next/link";
import { LINE_BOX } from "@/components/lean";
import { InfoTip } from "@/components/info-tip";
import { bookingUrl } from "@/lib/trip-nav";
import { notFound } from "next/navigation";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db, getBooking } from "@/lib/data/repo";
import { headCount } from "@/lib/domain/guests";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { hotelRooms } from "@/lib/domain/ops";
import { roomingCsv, roomingList } from "@/lib/domain/ops-docs";
import { canEditTravellers, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PrintButton } from "../ops/ops-actions";
import { PageActions } from "../booking-shell";
import { CsvButton, RoomEditor } from "../ops/docs-client";

export const metadata = { title: "Rooming" };

export const dynamic = "force-dynamic";

/** Rooming list theo từng khách sạn / tàu — in hoặc tải CSV gửi lễ tân */
export default async function RoomingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const hotels = d.services.filter((s) => s.bookingId === b.id && s.category === "HOTEL" && s.status !== "CANCELLED").sort((a, c) => (a.date ?? "").localeCompare(c.date ?? ""));
  const { rooms, unassigned } = roomingList(travellers);
  const edit = canEditTravellers(user, b);
  return (
    <>
        <PageActions><PrintButton /></PageActions>
        <Card className="gap-3 print:hidden">
          <CardHeader>
            <CardTitle>Xếp phòng ({rooms.length} phòng · {travellers.length}/{headCount(b)} khách)<InfoTip>Khách cùng phòng ghi giống nhau (vd. “R1 DBL”). Dùng chung cho mọi khách sạn của tour.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent>
            {travellers.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có danh sách đoàn — thêm khách ở tab <Link href={bookingUrl(b, "travellers")} className="underline">Danh sách khách</Link>.</p> : <RoomEditor bookingId={b.id} travellers={travellers} canEdit={edit} />}
          </CardContent>
        </Card>
        {hotels.length === 0 && <p className={cn(LINE_BOX, "text-sm text-muted-foreground")}>{b.opsStatus === "NOT_SENT" ? "Rooming list theo từng khách sạn có sau khi điều hành nhập dịch vụ khách sạn / tàu." : "Booking chưa có dịch vụ khách sạn / tàu."}</p>}
        {hotels.map((h) => {
          // Tàu bán theo khách thì không có số phòng để so
          const booked = hotelRooms(h)?.rooms;
          const off = booked !== undefined && (booked !== rooms.length || unassigned.length > 0);
          return (
          <Card key={h.id} className="gap-3 break-inside-avoid">
            <CardHeader className="print:block">
              <CardTitle>{h.description}{h.supplierName && <span className="font-normal text-muted-foreground"> · {h.supplierName}</span>}</CardTitle>
              <CardDescription>
                Đoàn {b.customerName} ({b.code}) · Check-in {fmtDate(h.date)} · Check-out {fmtDate(h.checkOut)}
                {h.date && h.checkOut && <> · {diffDays(h.date, h.checkOut)} đêm</>}{h.detail && <> · {h.detail}</>}{h.bookingRef && <> · Mã đặt: <b>{h.bookingRef}</b></>}
                {booked !== undefined && <span className={cn("block print:hidden", off && "font-medium text-amber-700")}>Đặt {booked} phòng · đã xếp {rooms.length}{unassigned.length > 0 && ` · ${unassigned.length} khách chưa có phòng`}</span>}
              </CardDescription>
              <CardAction className="print:hidden">
                <CsvButton filename={`Rooming list - ${b.code} - ${h.description}.csv`.replace(/[\\/:*?"<>|]/g, "-")} csv={roomingCsv(b, h, travellers)} />
              </CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b"><th className="px-6 py-1.5 text-left font-normal">Phòng</th><th className="text-left font-normal">#</th><th className="text-left font-normal">Họ tên</th><th className="text-left font-normal">Giới tính</th><th className="text-left font-normal">Quốc tịch</th><th className="text-left font-normal">Hộ chiếu</th><th className="pr-6 text-left font-normal">Ghi chú</th></tr>
                </thead>
                <tbody>
                  {rooms.map((r) => r.guests.map((g, i) => (
                    <tr key={g.id} className={i === 0 ? "border-t" : ""}>
                      <td className="px-6 py-1 font-medium">{i === 0 ? r.room : ""}</td>
                      <td>{i + 1}</td><td>{g.name}</td><td>{g.sex}</td><td>{g.nationality}</td><td className="font-mono text-xs">{g.passportNo}</td><td className="pr-6">{g.note}</td>
                    </tr>
                  )))}
                  {unassigned.map((g) => (
                    <tr key={g.id} className="border-t text-amber-700 dark:text-amber-300"><td className="px-6 py-1">(chưa xếp)</td><td /><td>{g.name}</td><td>{g.sex}</td><td>{g.nationality}</td><td className="font-mono text-xs">{g.passportNo}</td><td className="pr-6">{g.note}</td></tr>
                  ))}
                </tbody>
              </table>
              {b.dietary && <p className="px-6 pt-2 text-sm">Ăn uống: {b.dietary}</p>}
            </CardContent>
          </Card>
          );
        })}
    </>
  );
}
