import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/data/repo";
import { REGION_LABEL, type Region } from "@/lib/domain/catalog";
import { addDays, todayISO } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { RESOURCE_KINDS, RESOURCE_KIND_LABEL, activeAssignments, conflictsFor, type Assignment } from "@/lib/domain/resources";
import { can, canEditOps, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ResourceDialog } from "../resources-client";

export const metadata = { title: "Guide & tài xế" };
export const dynamic = "force-dynamic";

/** Các ngày liền nhau của cùng một đoàn gộp thành một ô; `clash` = trùng lịch với đoàn khác */
function runs(mine: Assignment[], all: Assignment[], days: string[]) {
  const out: { day: string; n: number; bookingId?: string; ids: string[]; clash: boolean }[] = [];
  for (const day of days) {
    const here = mine.filter((a) => a.dateFrom <= day && day <= a.dateTo), ids = here.map((a) => a.bookingId);
    const clash = here.length > 1 || here.some((a) => conflictsFor(a, all).some((x) => x.bookingId !== a.bookingId && x.dateFrom <= day && day <= x.dateTo));
    const last = out.at(-1);
    if (last && ids[0] && last.clash === clash && last.ids.join() === ids.join()) last.n++;
    else out.push({ day, n: 1, bookingId: ids[0], ids, clash });
  }
  return out;
}

/** Danh bạ guide / tài xế + lịch 14 ngày (đỏ = trùng 2 đoàn) */
export default async function ResourcesPage() {
  const user = await requireUser();
  if (!can(user, "ops.view") || user.role === "SALES") notFound();
  const d = await db();
  const today = todayISO();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  // Booking không xem được (Ops: không phụ trách) chỉ hiện "bận", không lộ code / link
  const seen = new Map(d.bookings.filter((b) => canSeeBooking(user, b)).map((b) => [b.id, b]));
  const all = activeAssignments(d);
  const edit = canEditOps(user);
  return (
    <>
      <PageHeader title="Guide & tài xế" actions={edit ? <ResourceDialog /> : undefined} />
      <PageBody>
        {RESOURCE_KINDS.map((k) => {
          const list = d.resources.filter((r) => r.kind === k);
          return (
            <Card key={k} className="gap-3">
              <CardHeader>
                <CardTitle>{RESOURCE_KIND_LABEL[k]} ({list.filter((r) => r.active).length})<InfoTip>Lịch 14 ngày tới — tên khách của đoàn đang đi; đỏ là bị xếp trùng 2 đoàn</InfoTip></CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto px-0">
                <table className="w-full min-w-[56rem] text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th className="px-4 py-1 text-left font-normal">Họ tên</th>
                      {days.map((x) => <th key={x} className={cn("w-12 px-0.5 font-normal", x === today && "text-foreground")}>{x.slice(8)}/{x.slice(5, 7)}</th>)}
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const as = all.filter((a) => a.resourceId === r.id);
                      return (
                        <tr key={r.id} id={`r-${r.id}`} className={cn("scroll-mt-32 border-t", !r.active && "opacity-50")}>
                          <td className="px-4 py-1.5">
                            <div className="font-medium">{r.name}{!r.active && <ToneBadge t="gray" className="ml-1">Ngưng</ToneBadge>}</div>
                            <div className="text-xs text-muted-foreground">
                              {[r.phone, r.languages ?? r.vehicle, r.region && REGION_LABEL[r.region as Region], r.dailyRate ? `${money(r.dailyRate)}đ/ngày` : null].filter(Boolean).join(" · ")}
                            </div>
                          </td>
                          {runs(as, all, days).map((x) => {
                            const b = x.bookingId ? seen.get(x.bookingId) : undefined;
                            const cls = cn("block h-7 truncate rounded px-1.5 text-xs leading-7", x.clash ? "bg-rose-600 text-white" : b ? "bg-primary/15 text-primary hover:bg-primary/25" : "bg-muted text-muted-foreground");
                            return (
                              <td key={x.day} colSpan={x.n} className="px-0.5 py-1">
                                {x.bookingId && (b
                                  ? <Link href={`/bookings/${b.id}/ops`} title={x.ids.map((id) => { const o = seen.get(id); return o ? `${o.customerName} · ${o.code}` : "Đoàn khác"; }).join("\n")} className={cls}>{b.customerName.replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "")}</Link>
                                  : <div title="Đang đi đoàn khác" className={cls}>bận</div>)}
                              </td>
                            );
                          })}
                          <td className="pr-3">{edit && <ResourceDialog r={r} />}</td>
                        </tr>
                      );
                    })}
                    {list.length === 0 && <tr><td colSpan={16} className="px-4 py-6 text-center text-muted-foreground">Chưa có {RESOURCE_KIND_LABEL[k].toLowerCase()}.</td></tr>}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          );
        })}
      </PageBody>
    </>
  );
}
