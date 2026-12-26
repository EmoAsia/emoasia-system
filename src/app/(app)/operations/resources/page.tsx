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
import { RESOURCE_KINDS, RESOURCE_KIND_LABEL, activeAssignments, conflictsFor } from "@/lib/domain/resources";
import { can, canEditOps, canSeeBooking } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ResourceDialog } from "../resources-client";

export const metadata = { title: "Guide & tài xế" };
export const dynamic = "force-dynamic";

/** Danh bạ guide / tài xế + lịch 14 ngày (ô đỏ = trùng 2 đoàn) */
export default async function ResourcesPage() {
  const user = await requireUser();
  if (!can(user, "ops.view") || user.role === "SALES") notFound();
  const d = await db();
  const today = todayISO();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  // Booking không xem được (Ops: không phụ trách) chỉ hiện "bận", không lộ code / link
  const code = new Map(d.bookings.filter((b) => canSeeBooking(user, b)).map((b) => [b.id, b.code]));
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
                <CardTitle>{RESOURCE_KIND_LABEL[k]} ({list.filter((r) => r.active).length})<InfoTip>Lịch 14 ngày tới — ô có code là đang đi đoàn; đỏ = bị xếp trùng 2 đoàn</InfoTip></CardTitle>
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
                      const as = activeAssignments(d).filter((a) => a.resourceId === r.id);
                      return (
                        <tr key={r.id} id={`r-${r.id}`} className={cn("scroll-mt-32 border-t", !r.active && "opacity-50")}>
                          <td className="px-4 py-1.5">
                            <div className="font-medium">{r.name}{!r.active && <ToneBadge t="gray" className="ml-1">Ngưng</ToneBadge>}</div>
                            <div className="text-xs text-muted-foreground">
                              {[r.phone, r.languages ?? r.vehicle, r.region && REGION_LABEL[r.region as Region], r.dailyRate ? `${money(r.dailyRate)}đ/ngày` : null].filter(Boolean).join(" · ")}
                            </div>
                          </td>
                          {days.map((day) => {
                            const here = as.filter((a) => a.dateFrom <= day && day <= a.dateTo);
                            const clash = here.length > 1 || here.some((a) => conflictsFor(a, activeAssignments(d)).some((x) => x.bookingId !== a.bookingId && x.dateFrom <= day && day <= x.dateTo));
                            return (
                              <td key={day} className="px-0.5 py-1">
                                {here.length > 0 && !code.has(here[0].bookingId) && (
                                  <div title="Đang đi đoàn khác" className={cn("block h-7 truncate rounded px-0.5 text-center text-[10px] leading-7", clash ? "bg-rose-500 text-white" : "bg-muted text-muted-foreground")}>bận</div>
                                )}
                                {here.length > 0 && code.has(here[0].bookingId) && (
                                  <Link
                                    href={`/bookings/${here[0].bookingId}/ops`}
                                    title={here.map((a) => code.get(a.bookingId) ?? "đoàn khác").join(" + ")}
                                    className={cn("block h-7 truncate rounded px-0.5 text-center font-mono text-[10px] leading-7", clash ? "bg-rose-500 text-white" : "bg-primary/15 text-primary")}
                                  >
                                    {(code.get(here[0].bookingId) ?? "").slice(0, 6)}
                                  </Link>
                                )}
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
