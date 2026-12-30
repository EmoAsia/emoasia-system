import Link from "next/link";
import { MonthPicker } from "@/components/month-picker";
import { BOOKING_COLUMN_LABEL, BOOKING_COLUMNS, bookingColumn, type BookingColumn } from "@/lib/domain/booking-list";
import { diffDays, fmtDate } from "@/lib/domain/dates";
import { parseMonth } from "@/lib/domain/period";
import { cn } from "@/lib/utils";
import { CalendarScroll } from "./calendar-scroll";
import { CutOffDate } from "./cut-off-date";
import { birthdayText } from "@/lib/domain/birthday";
import { Cake } from "lucide-react";
import type { BookingRow } from "./bookings-table";
import { TourBar } from "./tour-popover";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
/** Màu thanh = chặng của booking, cùng cách chia với view Board */
const BAR: Record<BookingColumn, string> = {
  HOLD: "border border-dashed border-amber-500 bg-amber-50 text-amber-950",
  UNPAID: "bg-amber-200 text-amber-950",
  NOT_SENT: "bg-muted-foreground/25 text-foreground",
  OPERATING: "bg-sky-200 text-sky-950",
  TRAVELING: "bg-violet-300 text-violet-950",
  ENDED: "bg-rose-200 text-rose-950",
  COMPLETED: "bg-emerald-200 text-emerald-950",
};

/** Bookings · view Calendar: lịch tháng, mỗi tour một thanh (trước là trang Lịch tour) */
export function BookingsCalendar({ rows, today, month: picked, filters, viewSwitch }: { viewSwitch: React.ReactNode; rows: BookingRow[]; today: string; month?: string; filters: React.ReactNode }) {
  const current = today.slice(0, 7);
  const month = parseMonth(picked, current);
  const [y, m] = month.split("-").map(Number);
  const nDays = new Date(y, m, 0).getDate();
  const first = `${month}-01`;
  const last = `${month}-${String(nDays).padStart(2, "0")}`;
  const live = rows.filter((r) => r.status !== "CANCELLED");
  const views = live
    .filter((r) => r.startDate <= last && r.endDate >= first)
    .map((r) => ({ ...r, col: bookingColumn(r, today)! }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const days = Array.from({ length: nDays }, (_, i) => i + 1);
  const todayCol = today.startsWith(month) ? Number(today.slice(8)) : null;
  const paxToday = views.filter((r) => r.startDate <= today && r.endDate >= today).reduce((t, r) => t + r.pax, 0);
  const months = live.flatMap((r) => [r.startDate.slice(0, 7), r.endDate.slice(0, 7)]).sort();

  return (
    <>
        <div className="flex flex-wrap items-center gap-2"><MonthPicker value={month} current={current} from={months[0]} to={months.at(-1)} />{filters}</div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          {viewSwitch}
          <span><b className="text-foreground">{views.length}</b> tour trong tháng</span>
          {todayCol && <span><b className="text-foreground">{paxToday}</b> khách đang đi hôm nay</span>}
          {BOOKING_COLUMNS.filter((c) => views.some((v) => v.col === c)).map((c) => (
            <span key={c} className="flex items-center gap-1.5"><i className={cn("size-3 rounded-sm", BAR[c])} /> {BOOKING_COLUMN_LABEL[c]}</span>
          ))}
        </div>
        <CalendarScroll key={month} day={todayCol ?? undefined} days={nDays} className="overflow-x-auto rounded-lg border bg-card [--tour:7.5rem] md:[--tour:14rem]">
          <div className="grid min-w-[980px] text-xs md:min-w-[1100px]" style={{ gridTemplateColumns: `var(--tour) repeat(${nDays}, minmax(26px, 1fr))` }}>
            <div className="sticky left-0 z-10 border-r border-b bg-muted px-2 py-2 font-medium md:px-3">Khách hàng</div>
            {days.map((dd) => {
              const dow = new Date(y, m - 1, dd).getDay();
              return (
                <div key={dd} className={cn("border-b border-l py-1 text-center", (dow === 0 || dow === 6) && "bg-muted/40", dd === todayCol && "bg-primary/15 font-semibold text-primary")}>
                  <div className="text-[10px] text-muted-foreground">{DOW[dow]}</div>
                  {dd}
                </div>
              );
            })}
            {views.map((b) => {
              const s = Math.max(1, diffDays(first, b.startDate) + 1);
              const e = Math.min(nDays, diffDays(first, b.endDate) + 1);
              // Phiếu điều tour chỉ có khi đã gửi điều hành
              const href = b.opsStatus === "NOT_SENT" ? b.href : `/bookings/${b.id}/ops`;
              return (
                <div key={b.id} className="contents">
                  <div className="sticky left-0 z-10 min-w-0 border-r border-b bg-card px-2 py-1.5 md:px-3">
                    <Link href={href} className="block truncate text-sm font-medium hover:underline" title={b.customerName}>{b.customerName}</Link>
                    <div className="truncate font-mono text-[11px] text-muted-foreground" title={b.code}>{b.code}</div>
                    {b.cutOffDate && b.opsStatus !== "COMPLETED" && (
                      <div className="text-muted-foreground max-md:hidden">
                        Cut-off <CutOffDate date={b.cutOffDate} today={today} />
                      </div>
                    )}
                    {b.otherNotes && (
                      <div className="truncate text-amber-800 max-md:hidden dark:text-amber-300" title={b.otherNotes}>
                        Lưu ý: {b.otherNotes}
                      </div>
                    )}
                  </div>
                  <div className="relative border-b" style={{ gridColumn: `2 / span ${nDays}` }}>
                    <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${nDays}, 1fr)` }}>
                      {days.map((dd) => <div key={dd} className={cn("border-l", dd === todayCol && "bg-primary/10")} />)}
                    </div>
                    <TourBar
                      bookingId={b.id}
                      birthdays={b.birthdays.map(birthdayText)}
                      href={href}
                      className={cn("absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded px-2 whitespace-nowrap", b.birthdays.length > 0 && "items-start pt-0.5", BAR[b.col])}
                      style={{ left: `calc(${((s - 1) / nDays) * 100}% + 2px)`, width: `calc(${((e - s + 1) / nDays) * 100}% - 4px)` }}
                      title={[`${b.customerName} · ${b.pax} khách · ${BOOKING_COLUMN_LABEL[b.col]}`, `${fmtDate(b.startDate)} → ${fmtDate(b.endDate)}`, ...b.birthdays.map((x) => `Sinh nhật ${birthdayText(x)}`), b.cutOffDate && `Cut-off: ${fmtDate(b.cutOffDate)}`, b.otherNotes && `Lưu ý: ${b.otherNotes}`, b.note && `Ghi chú: ${b.note}`].filter(Boolean).join("\n")}
                    >
                      <span className="truncate">{b.customerName} · {b.pax} khách</span>
                      {/* Bánh sinh nhật đặt đúng ô ngày, ở mép dưới để không che tên khách; nhiều khách cùng ngày → 1 biểu tượng */}
                      {[...new Set(b.birthdays.map((x) => x.date))].filter((d) => d >= first && d <= last).map((d) => (
                        <span key={d} className={cn("absolute bottom-0.5 grid size-4 -translate-x-1/2 place-items-center rounded-full bg-card text-rose-600 shadow-sm", b.birthdays.every((x) => x.date !== d || x.done) && "text-muted-foreground")} style={{ left: `${((diffDays(first, d) + 1 - s + 0.5) / (e - s + 1)) * 100}%` }}>
                          <Cake className="size-3" aria-label={`Sinh nhật ${fmtDate(d).slice(0, 5)}`} />
                        </span>
                      ))}
                    </TourBar>
                  </div>
                </div>
              );
            })}
            {views.length === 0 && <div className="col-span-full p-6 text-center text-muted-foreground">Không có tour nào trong tháng.</div>}
          </div>
        </CalendarScroll>
    </>
  );
}
