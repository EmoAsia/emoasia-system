import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate } from "@/lib/domain/dates";
import { FLIGHT_BOOKED_BY_LABEL, FLIGHT_DIRECTION_LABEL, flightTravellers, flightWarnings, sortFlights, type Flight } from "@/lib/domain/flights";
import type { Booking, Traveller } from "@/lib/domain/types";
import { TicketScanDialog } from "./ticket-scan";
import { DeleteFlightButton, FlightDialog } from "./travellers-client";

/** Bảng chuyến bay của đoàn (tab Danh sách khách + phiếu điều tour) — cảnh báo lệch lịch tour, chỉ cảnh báo */
/** `manageHref`: chỉ xem ở đây, sửa ở trang khác (phiếu điều tour → mục Danh sách khách) */
export function FlightsCard({ b, flights, travellers, edit, manageHref, scanPax }: { b: Pick<Booking, "id" | "startDate" | "endDate">; flights: Flight[]; travellers: Traveller[]; edit: boolean; manageHref?: string; /** Số khách của booking: có thì hiện nút Đọc vé */ scanPax?: number }) {
  const warnings = flightWarnings(flights, b, travellers);
  const list = sortFlights(flights);
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Chuyến bay ({flights.length})<InfoTip>Giờ địa phương tại từng sân bay, đúng như trên vé — điều hành dùng để sắp đón tiễn, đặt vé nội địa.</InfoTip></CardTitle>
        {edit && <CardAction className="flex flex-wrap justify-end gap-2">{scanPax !== undefined && <TicketScanDialog bookingId={b.id} flights={flights} travellers={travellers.map(({ id, name }) => ({ id, name }))} pax={scanPax} startDate={b.startDate} endDate={b.endDate} />}<FlightDialog bookingId={b.id} travellers={travellers} /></CardAction>}
        {!edit && manageHref && <CardAction className="print:hidden"><Button asChild size="sm" variant="outline"><Link href={manageHref}>Sửa</Link></Button></CardAction>}
      </CardHeader>
      <CardContent className="space-y-3 px-0">
        {warnings.length > 0 && (
          <ul className="mx-6 space-y-0.5 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            {warnings.map((w) => <li key={w}>⚠ {w}</li>)}
          </ul>
        )}
        {list.length === 0 ? (
          <p className="px-6 text-sm text-muted-foreground">Chưa có chuyến bay nào.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-6">Loại</TableHead><TableHead>Chuyến</TableHead><TableHead>Cất cánh</TableHead><TableHead>Hạ cánh</TableHead>
                <TableHead>Khách</TableHead><TableHead>Vé</TableHead><TableHead>Ghi chú</TableHead>
                {edit && <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((f) => {
                const on = flightTravellers(f, travellers);
                return (
                  <TableRow key={f.id}>
                    <TableCell className="px-6 whitespace-nowrap">{FLIGHT_DIRECTION_LABEL[f.direction]}</TableCell>
                    <TableCell className="font-mono font-medium">{f.flightNo}</TableCell>
                    <TableCell className="whitespace-nowrap"><span className="font-mono">{f.depAirport}</span> {f.depTime} · {fmtDate(f.depDate)}</TableCell>
                    <TableCell className="whitespace-nowrap"><span className="font-mono">{f.arrAirport}</span> {f.arrTime} · {fmtDate(f.arrDate)}</TableCell>
                    <TableCell title={on.map((t) => t.name).join(", ")}>{f.travellerIds.length === 0 ? `Cả đoàn${travellers.length ? ` (${travellers.length})` : ""}` : `${on.length} khách`}</TableCell>
                    <TableCell className="whitespace-nowrap">{FLIGHT_BOOKED_BY_LABEL[f.bookedBy]}{f.pnr && <span className="ml-1 font-mono text-xs text-muted-foreground">{f.pnr}</span>}</TableCell>
                    <TableCell>{f.note}</TableCell>
                    {edit && (
                      <TableCell className="pr-6 text-right whitespace-nowrap">
                        <FlightDialog bookingId={b.id} travellers={travellers} f={f} />
                        <DeleteFlightButton bookingId={b.id} flightId={f.id} flightNo={f.flightNo} />
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
