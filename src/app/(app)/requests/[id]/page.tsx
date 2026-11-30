import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { FollowUpAlert, RequestStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db, getRequest, usersMap } from "@/lib/data/repo";
import { CODE_ISSUE_LABEL, checkTourCode } from "@/lib/domain/code";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABEL } from "@/lib/domain/labels";
import { can, canEditRequest, canSeeRequest } from "@/lib/rbac";
import { InternalNotes } from "@/components/internal-notes";
import { requireUser } from "@/lib/session";
import { AddDocumentForm, AddFollowUpForm, ConvertDialog, EditRequestDialog, StatusDialog } from "./request-actions";

export default async function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const r = await getRequest(id);
  if (!r || !canSeeRequest(user, r)) notFound();
  const d = await db();
  const users = await usersMap();
  const today = todayISO();
  const editable = canEditRequest(user, r);
  const fus = d.followUps.filter((f) => f.requestId === r.id).sort((a, b) => (a.date < b.date ? 1 : -1));
  const docs = d.documents.filter((x) => x.requestId === r.id);
  const issues = r.code ? checkTourCode(r.code, { start: r.travelStart, days: r.days, pax: r.pax }) : [];
  const closed = r.status === "WON" || r.status === "LOST";
  const salesList = d.users.filter((u) => u.role === "SALES" && u.active).map((u) => ({ id: u.id, name: u.name }));

  const info: [string, React.ReactNode][] = [
    ["Sales", users.get(r.salesId ?? "")?.name ?? "Chưa chia"],
    ["Ngày nhận", fmtDate(r.receivedAt)],
    ["Ngày đi", r.travelStart ? fmtDate(r.travelStart) : r.travelDateText ?? "—"],
    ["Số khách · số ngày", `${r.pax ?? "?"} khách · ${r.days ?? "?"} ngày`],
    ["Ref package", r.refPackage ?? "—"],
    ["Nguồn", r.source ?? "—"],
    ["Phone", r.phone ?? "—"],
    ["Email", r.email ?? "—"],
    ["Quốc tịch", r.nationality ?? "—"],
    ["Ngày gửi báo giá", fmtDate(r.quoteSentAt) || "—"],
  ];

  return (
    <>
      <PageHeader
        title={r.customerName}
        crumbs={[{ href: "/requests", label: "Requests" }]}
        actions={
          <>
            {editable && !closed && <StatusDialog id={r.id} status={r.status} nextFollowUpAt={r.nextFollowUpAt} />}
            {editable && <EditRequestDialog r={r} canAssign={can(user, "request.assign")} sales={salesList} sources={d.settings.requestSources} />}
            {r.bookingId ? (
              <Button asChild size="sm">
                <Link href={`/bookings/${r.bookingId}`}>Xem booking</Link>
              </Button>
            ) : (
              editable && user.role !== "MARKETING" && r.status !== "LOST" && (
                <ConvertDialog r={r} sales={salesList.filter((s) => s.id !== r.salesId)} today={today} />
              )
            )}
          </>
        }
      />
      <PageBody>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-sm">{r.code ?? "Chưa có code"}</span>
          <RequestStatusBadge s={r.status} />
          {!closed && <FollowUpAlert date={r.nextFollowUpAt} today={today} />}
          {r.nextFollowUpAt && !closed && <span className="text-sm text-muted-foreground">FL tiếp theo: {fmtDate(r.nextFollowUpAt)}</span>}
          {issues.length > 0 && <span className="text-xs text-amber-600">⚠ {issues.map((i) => CODE_ISSUE_LABEL[i]).join(" · ")}</span>}
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-1">
            <Card>
              <CardHeader>
                <CardTitle>Thông tin</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                  {info.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
                {(r.customerNotes || r.leadNotes || r.lostReason) && (
                  <div className="mt-4 space-y-2 border-t pt-4 text-sm">
                    {r.customerNotes && <p><span className="text-muted-foreground">Notes khách: </span>{r.customerNotes}</p>}
                    {r.leadNotes && <p><span className="text-muted-foreground">Notes lead: </span>{r.leadNotes}</p>}
                    {r.lostReason && <p className="text-rose-600">Lý do không chốt: {r.lostReason}</p>}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Báo giá & chương trình</CardTitle>
                <CardDescription>Link file trên Drive theo từng revision</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {docs.length === 0 && <p className="text-sm text-muted-foreground">Chưa có link nào.</p>}
                <ul className="space-y-1.5 text-sm">
                  {docs.map((doc) => (
                    <li key={doc.id} className="flex items-center justify-between gap-2">
                      <a href={doc.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline">
                        <ExternalLink className="size-3.5" />
                        {DOCUMENT_KIND_LABEL[doc.kind]} {doc.label && <b>{doc.label}</b>}
                      </a>
                      <span className="text-xs text-muted-foreground">{fmtDate(doc.createdAt)}</span>
                    </li>
                  ))}
                </ul>
                {editable && <AddDocumentForm requestId={r.id} />}
              </CardContent>
            </Card>
          </div>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Follow-up ({fus.length})</CardTitle>
              <CardDescription>Không giới hạn số lần, mỗi lần ghi feedback và hẹn lần tiếp theo</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {editable && !closed && <AddFollowUpForm requestId={r.id} today={today} />}
              <ol className="relative space-y-4 border-l pl-5">
                {fus.map((f, i) => (
                  <li key={f.id} className="relative">
                    <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-primary" />
                    <div className="flex flex-wrap items-baseline gap-2 text-sm">
                      <b>FL {fus.length - i}</b>
                      <span className="text-muted-foreground">{fmtDate(f.date)}</span>
                      <span className="text-xs text-muted-foreground">· {users.get(f.byId ?? "")?.name}</span>
                    </div>
                    <p className="text-sm">{f.feedback}</p>
                  </li>
                ))}
                {r.quoteSentAt && (
                  <li className="relative text-sm text-muted-foreground">
                    <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-muted-foreground" />
                    Gửi báo giá · {fmtDate(r.quoteSentAt)}
                  </li>
                )}
                <li className="relative text-sm text-muted-foreground">
                  <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-muted-foreground" />
                  Nhận request · {fmtDate(r.receivedAt)}
                </li>
              </ol>
            </CardContent>
          </Card>
        </div>
        <InternalNotes notes={d.internalNotes.filter((n) => n.requestId === r.id || (!!r.bookingId && n.bookingId === r.bookingId))} users={users} me={user} target={{ requestId: r.id }} />
      </PageBody>
    </>
  );
}
