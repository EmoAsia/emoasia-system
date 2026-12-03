import Link from "next/link";
import { notFound } from "next/navigation";
import { requestUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { FollowUpAlert, RequestStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { can, canSeeRequest, canViewRequests } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { AddFollowUpForm } from "../requests/[id]/request-actions";

export const metadata = { title: "Follow-up hôm nay" };
/** Danh sách "chưa đặt lịch" chỉ hiện các request mới nhất — đủ dùng, không làm nặng trang khi dữ liệu lớn */
const UNSCHEDULED_LIMIT = 50;

export default async function FollowUpsPage() {
  const user = await requireUser();
  if (!canViewRequests(user) || user.role === "MARKETING") notFound();
  const today = todayISO();
  const d = await db();
  const users = await usersMap();
  const lastFu = new Map<string, { date: string; feedback: string }>();
  for (const f of d.followUps) {
    const cur = lastFu.get(f.requestId);
    if (!cur || cur.date < f.date) lastFu.set(f.requestId, f);
  }
  const open = d.requests.filter((r) => canSeeRequest(user, r) && !["WON", "LOST"].includes(r.status));
  const due = open.filter((r) => r.nextFollowUpAt && r.nextFollowUpAt <= today).sort((a, b) => (a.nextFollowUpAt! < b.nextFollowUpAt! ? -1 : 1));
  const unscheduled = open.filter((r) => !r.nextFollowUpAt && r.status !== "NEW");

  return (
    <>
      <PageHeader title="Follow-up hôm nay" />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          <b className="text-foreground">{due.length}</b> request cần follow-up (quá hạn + hôm nay) ·{" "}
          <b className="text-foreground">{unscheduled.length}</b> request đã báo giá nhưng chưa đặt lịch follow-up.
        </p>
        <div className="grid gap-4 xl:grid-cols-2">
          {due.map((r) => {
            const last = lastFu.get(r.id);
            return (
              <Card key={r.id}>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <Link href={requestUrl(r)} className="hover:underline">{r.customerName}</Link>
                    <RequestStatusBadge s={r.status} />
                    <FollowUpAlert date={r.nextFollowUpAt} today={today} />
                  </CardTitle>
                  <CardDescription>
                    <span className="font-mono">{r.code}</span> · hẹn {fmtDate(r.nextFollowUpAt)}
                    {can(user, "request.view_all") && <> · {users.get(r.salesId ?? "")?.name}</>}
                    {r.phone && <> · {r.phone}</>}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {last && (
                    <p className="rounded-md bg-muted px-3 py-2 text-sm">
                      <span className="text-muted-foreground">Lần trước ({fmtDate(last.date)}): </span>
                      {last.feedback}
                    </p>
                  )}
                  <AddFollowUpForm requestId={r.id} today={today} />
                </CardContent>
              </Card>
            );
          })}
          {due.length === 0 && <p className="text-muted-foreground">Không có follow-up nào cần làm hôm nay 🎉</p>}
        </div>
        {unscheduled.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Chưa đặt lịch follow-up</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {[...unscheduled].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, UNSCHEDULED_LIMIT).map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-2">
                    <Link href={requestUrl(r)} className="hover:underline">{r.customerName} <span className="font-mono text-xs text-muted-foreground">{r.code}</span></Link>
                    <RequestStatusBadge s={r.status} />
                  </li>
                ))}
              </ul>
              {unscheduled.length > UNSCHEDULED_LIMIT && (
                <p className="pt-2 text-xs text-muted-foreground">
                  Hiện {UNSCHEDULED_LIMIT} request mới nhất / {unscheduled.length}. Xem đủ tại <Link href="/requests" className="underline">Requests</Link> (lọc theo trạng thái).
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </PageBody>
    </>
  );
}
