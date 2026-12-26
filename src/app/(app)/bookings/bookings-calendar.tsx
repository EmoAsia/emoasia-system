import Link from "next/link";
import { MonthPicker } from "@/components/month-picker";
import { OpsStatusBadge } from "@/components/status-badge";
import { diffDays } from "@/lib/domain/dates";
import { parseMonth } from "@/lib/domain/period";
import { cn } from "@/lib/utils";
import { CutOffDate } from "./cut-off-date";
import type { BookingRow } from "./bookings-table";
import { TourBar } from "./tour-popover";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const BAR = {
  NOT_SENT: "bg-muted-foreground/25 text-foreground",
  IN_PROGRESS: "bg-amber-400/80 text-amber-950",
  COMPLETED: "bg-primary/85 text-primary-foreground",
} as const;

/** Bookings · view Calendar: lịch tháng, mỗi tour một thanh (trước là trang Lịch tour) */
export function BookingsCalendar({ rows, today, month: picked, filters }: { rows: BookingRow[]; today: string; month?: string; filters: React.ReactNode }) {
  const current = today.slice(0, 7);
  const month = parseMonth(picked, current);
  const [y, m] = month.split("-").map(Number);
  const nDays = new Date(y, m, 0).getDate();
  const first = `${month}-01`;
  const last = `${month}-${String(nDays).padStart(2, "0")}`;
  const views = rows
    .filter((r) => r.status !== "CANCELLED" && r.startDate <= last && r.endDate >= first)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const days = Array.from({ length: nDays }, (_, i) => i + 1);
  const todayCol = today.startsWith(month) ? Number(today.slice(8)) : null;
  const paxToday = views.filter((r) => r.startDate <= today && r.endDate >= today).reduce((t, r) => t + r.pax, 0);

  return (
    <>
        <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2"><MonthPicker value={month} current={current} />{filters}</div>
          <span><b className="text-foreground">{views.length}</b> tour trong tháng</span>
          {todayCol && <span><b className="text-foreground">{paxToday}</b> khách đang đi tour hôm nay</span>}
          <span className="flex items-center gap-1.5"><i className={cn("size-3 rounded-sm", BAR.COMPLETED)} /> Đã chốt</span>
          <span className="flex items-center gap-1.5"><i className={cn("size-3 rounded-sm", BAR.IN_PROGRESS)} /> Đang điều</span>
          <span className="flex items-center gap-1.5"><i className={cn("size-3 rounded-sm", BAR.NOT_SENT)} /> Chưa gửi điều hành</span>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <div className="grid min-w-[1100px] text-xs" style={{ gridTemplateColumns: `260px repeat(${nDays}, minmax(26px, 1fr))` }}>
            <div className="sticky left-0 z-10 border-b bg-muted/60 px-3 py-2 font-medium">Tour</div>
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
              return (
                <div key={b.id} className="contents">
                  <div className="sticky left-0 z-10 flex items-center justify-between gap-2 border-b bg-card px-3 py-1.5">
                    <div className="min-w-0">
                      <Link href={`/bookings/${b.id}/ops`} className="block truncate font-mono font-medium hover:underline">{b.code}</Link>
                      <div className="truncate text-muted-foreground">{b.customerName} · {b.salesName}</div>
                      {b.cutOffDate && (
                        <div className="text-muted-foreground">
                          Cut-off <CutOffDate date={b.cutOffDate} done={b.opsStatus === "COMPLETED"} today={today} />
                        </div>
                      )}
                      {b.otherNotes && (
                        <div className="truncate text-amber-800 dark:text-amber-300" title={b.otherNotes}>
                          Lưu ý: {b.otherNotes}
                        </div>
                      )}
                    </div>
                    <OpsStatusBadge s={b.opsStatus} />
                  </div>
                  <div className="relative border-b" style={{ gridColumn: `2 / span ${nDays}` }}>
                    <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${nDays}, 1fr)` }}>
                      {days.map((dd) => <div key={dd} className={cn("border-l", dd === todayCol && "bg-primary/10")} />)}
                    </div>
                    {(() => {
                      const bar = {
                        href: `/bookings/${b.id}/ops`,
                        className: cn("absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded px-2 whitespace-nowrap", BAR[b.opsStatus]),
                        style: { left: `calc(${((s - 1) / nDays) * 100}% + 2px)`, width: `calc(${((e - s + 1) / nDays) * 100}% - 4px)` },
                        title: [`${b.code} · ${b.pax} khách`, b.cutOffDate && `Cut-off: ${b.cutOffDate.split("-").reverse().join("/")}`, b.otherNotes && `Lưu ý khác: ${b.otherNotes}`].filter(Boolean).join("\n"),
                      };
                      const label = <>{b.holdUntil && "Giữ chỗ · "}{b.pax} khách{b.note && ` · ${b.note}`}</>;
                      return <TourBar bookingId={b.id} {...bar}>{label}</TourBar>;
                    })()}
                  </div>
                </div>
              );
            })}
            {views.length === 0 && <div className="col-span-full p-6 text-center text-muted-foreground">Không có tour nào trong tháng.</div>}
          </div>
        </div>
    </>
  );
}
