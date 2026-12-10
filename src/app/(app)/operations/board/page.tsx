import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, BedDouble, PlaneLanding, PlaneTakeoff, Phone } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { ServiceStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/lib/data/repo";
import { boardForDay, serviceTime } from "@/lib/domain/board";
import { isOpenService } from "@/lib/domain/ops";
import { addDays, fmtDate, todayISO } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { RESOURCE_KIND_LABEL } from "@/lib/domain/resources";
import { can, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Điều hành hôm nay" };
export const dynamic = "force-dynamic";

const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "UTC" });

/** Bảng chung cho cả phòng điều hành: các đoàn đang trong tour hôm nay và ngày mai */
export default async function OpsBoardPage({ searchParams }: { searchParams: Promise<{ d?: string; mine?: string; n?: string }> }) {
  const user = await requireUser();
  if (!can(user, "ops.view") || user.role === "SALES") notFound();
  const sp = await searchParams;
  const today = todayISO();
  const base = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const mine = sp.mine === "1";
  const d = await db();
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const bookings = d.bookings.filter((b) => b.opsStatus !== "NOT_SENT" && canSeeBooking(user, b) && (!mine || b.opsOwnerId === user.id));
  const span = sp.n === "3" ? 3 : 2;
  const days = Array.from({ length: span }, (_, i) => addDays(base, i));
  const q = (p: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ d: sp.d, mine: sp.mine, n: sp.n, ...p }).filter(([, v]) => v) as [string, string][])}`;
  const board = days.map((day) => ({ day, entries: boardForDay(day, bookings, d.services, d.assignments, d.resources, d.flights) }));
  // Tổng quan các ngày đang xem: việc cần để ý trước
  const allEntries = board.flatMap((x) => x.entries);
  const groups = new Set(allEntries.map((e) => e.booking.id)).size;
  const moves = allEntries.reduce((t, e) => t + e.pickups.length + e.dropoffs.length, 0);
  const openSv = allEntries.reduce((t, e) => t + e.services.filter(isOpenService).length, 0);
  const noOwner = new Set(allEntries.filter((e) => !e.booking.opsOwnerId).map((e) => e.booking.id)).size;
  const alertCount = allEntries.reduce((t, e) => t + e.alerts.length, 0);
  return (
    <>
      <PageHeader title="Điều hành hôm nay" />
      <PageBody>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={q({ d: addDays(base, -1) })} className="rounded-md border px-2 py-1 hover:bg-muted">← Hôm trước</Link>
          {base !== today && <Link href={q({ d: undefined })} className="rounded-md border px-2 py-1 hover:bg-muted">Hôm nay</Link>}
          <Link href={q({ d: addDays(base, 1) })} className="rounded-md border px-2 py-1 hover:bg-muted">Hôm sau →</Link>
          <form className="flex items-center gap-1" action="/operations/board">
            {sp.mine && <input type="hidden" name="mine" value={sp.mine} />}
            {sp.n && <input type="hidden" name="n" value={sp.n} />}
            <Input type="date" name="d" defaultValue={base} aria-label="Chọn ngày" className="h-8 w-40" />
            <Button type="submit" size="sm" variant="outline">Xem</Button>
          </form>
          <div className="ml-auto flex items-center gap-2">
            <Link href={q({ n: span === 3 ? undefined : "3" })} className={cn("rounded-md border px-2 py-1", span === 3 ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {span === 3 ? "✓ Xem 3 ngày" : "Xem 3 ngày"}
            </Link>
            <Link href={q({ mine: mine ? undefined : "1" })} className={cn("rounded-md border px-2 py-1", mine ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {mine ? "✓ Chỉ đoàn của tôi" : "Chỉ đoàn của tôi"}
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {([
            ["Đoàn", groups, undefined],
            ["Đón / tiễn bay", moves, undefined],
            ["Dịch vụ chưa XN", openSv, openSv ? "text-amber-600" : undefined],
            ["Chưa phân công ĐH", noOwner, noOwner ? "text-amber-600" : undefined],
            ["Cảnh báo", alertCount, alertCount ? "text-rose-600" : undefined],
          ] as const).map(([label, n, tone]) => (
            <div key={label} className="rounded-lg border bg-card px-3 py-2">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className={cn("text-lg font-semibold tabular-nums", tone)}>{n}</div>
            </div>
          ))}
        </div>
        <div className={cn("grid gap-4", span === 3 ? "xl:grid-cols-3" : "xl:grid-cols-2")}>
          {board.map(({ day, entries }) => {
            const alerts = entries.reduce((t, e) => t + e.alerts.length, 0);
            return (
              <section key={day} className="space-y-3" aria-label={day}>
                <h2 className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
                  {(() => {
                    const wd = weekday.format(new Date(`${day}T00:00:00Z`));
                    const rel = day === today ? "Hôm nay" : day === addDays(today, 1) ? "Ngày mai" : day === addDays(today, -1) ? "Hôm qua" : undefined;
                    return (
                      <>
                        <span className="first-letter:uppercase">{rel ?? wd}</span>
                        <span className="text-sm font-normal text-muted-foreground first-letter:uppercase">{rel ? `${wd}, ` : ""}{fmtDate(day)}</span>
                      </>
                    );
                  })()}
                  <span className="text-sm font-normal text-muted-foreground">· {entries.length} đoàn · {entries.filter((e) => e.arriving).length} đến · {entries.filter((e) => e.departing).length} về</span>
                  {alerts > 0 && <ToneBadge t="red">{alerts} cảnh báo</ToneBadge>}
                </h2>
                {entries.length === 0 && <p className="text-sm text-muted-foreground">Không có đoàn nào.</p>}
                {entries.map((e) => (
                  <Card key={e.booking.id} className={cn("gap-2 py-3", e.alerts.length && "border-rose-300")}>
                    <CardContent className="space-y-2 px-4 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/bookings/${e.booking.id}/ops`} className="font-medium hover:underline">{e.booking.customerName}</Link>
                        <span className="font-mono text-xs text-muted-foreground">{e.booking.code}</span>
                        <span className="text-xs text-muted-foreground">· {e.booking.adults + e.booking.children} khách · ngày {e.dayNo}</span>
                        {e.arriving && <ToneBadge t="blue"><PlaneLanding className="mr-1 inline size-3" />Đến</ToneBadge>}
                        {e.departing && <ToneBadge t="violet"><PlaneTakeoff className="mr-1 inline size-3" />Về</ToneBadge>}
                        <span className="ml-auto text-xs text-muted-foreground">{e.booking.opsOwnerId ? `ĐH: ${users.get(e.booking.opsOwnerId)}` : <span className="text-amber-600">chưa phân công ĐH</span>}</span>
                      </div>
                      {e.pickups.map((f) => <p key={`p${f.id}`} className="text-xs"><PlaneLanding className="mr-1 inline size-3" />Đón <b className="font-mono">{f.flightNo}</b> · hạ cánh {f.arrAirport} {f.arrTime}{f.travellerIds.length > 0 && ` · ${f.travellerIds.length} khách`}</p>)}
                      {e.dropoffs.map((f) => <p key={`d${f.id}`} className="text-xs"><PlaneTakeoff className="mr-1 inline size-3" />Tiễn <b className="font-mono">{f.flightNo}</b> · cất cánh {f.depAirport} {f.depTime}{f.travellerIds.length > 0 && ` · ${f.travellerIds.length} khách`}</p>)}
                      {e.services.length > 0 && (
                        <ul className="space-y-1">
                          {e.services.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center gap-2">
                              {serviceTime(s) && <span className="font-mono text-xs font-medium tabular-nums">{serviceTime(s)}</span>}
                              <span className="rounded bg-muted px-1.5 text-[11px]">{SERVICE_CATEGORY_LABEL[s.category]}</span>
                              <span>{s.description}</span>
                              {s.supplierName && <span className="text-xs text-muted-foreground">· {s.supplierName}</span>}
                              {s.bookingRef && <span className="font-mono text-xs">#{s.bookingRef}</span>}
                              <ServiceStatusBadge s={s.status} />
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {e.staff.map(({ resource: r }) => (
                          <span key={r.id} className="inline-flex items-center gap-1">
                            <b>{RESOURCE_KIND_LABEL[r.kind]}:</b> {r.name}
                            {r.phone && <a href={`tel:${r.phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-0.5 text-primary hover:underline"><Phone className="size-3" />{r.phone}</a>}
                          </span>
                        ))}
                        {e.stay && <span className="inline-flex items-center gap-1 text-muted-foreground"><BedDouble className="size-3" />{e.stay.supplierName ? `${e.stay.supplierName} (${e.stay.description})` : e.stay.description}</span>}
                        {e.checkOuts.length > 0 && <span className="text-muted-foreground">Trả phòng: {e.checkOuts.map((x) => x.description).join(", ")}</span>}
                      </div>
                      {e.alerts.length > 0 && (
                        <ul className="space-y-0.5 text-xs text-rose-700 dark:text-rose-300">
                          {e.alerts.map((a) => <li key={a} className="flex items-center gap-1"><AlertTriangle className="size-3" />{a}</li>)}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </section>
            );
          })}
        </div>
      </PageBody>
    </>
  );
}
