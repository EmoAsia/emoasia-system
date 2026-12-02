import Link from "next/link";
import { notFound } from "next/navigation";
import { requestUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { RequestStatusBadge, ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db, usersMap } from "@/lib/data/repo";
import { fmtDate } from "@/lib/domain/dates";
import { matchScore, suggestLinks, type LinkMatch } from "@/lib/domain/link";
import { canLinkTrips } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { LinkButton } from "./link-button";

export const metadata = { title: "Nối request ↔ booking" };

export default async function LinkPage() {
  const user = await requireUser();
  if (!canLinkTrips(user)) notFound();
  const d = await db();
  const users = await usersMap();
  const freeRequests = d.requests.filter((r) => !r.bookingId);
  const freeBookings = d.bookings.filter((b) => !b.requestId && b.status !== "CANCELLED").sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  const sugg = suggestLinks(freeBookings, freeRequests);
  const reqById = new Map(d.requests.map((r) => [r.id, r]));
  const bkById = new Map(d.bookings.map((b) => [b.id, b]));
  // Request đã WON nhưng chưa có booking → ứng viên booking
  const wonNoBooking = d.requests.filter((r) => r.status === "WON" && !r.bookingId);
  const wonSugg = wonNoBooking.map((r) => ({
    r,
    m: freeBookings.map((b) => matchScore(b, r)).filter((x): x is LinkMatch => !!x).sort((a, b) => b.score - a.score).slice(0, 3),
  }));
  const withSugg = freeBookings.filter((b) => (sugg.get(b.id) ?? []).length > 0);
  const sales = (id?: string) => (id ? users.get(id)?.name ?? "" : "");

  return (
    <>
      <PageHeader title="Nối request ↔ booking" />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Dữ liệu cũ có booking chưa nối với request gốc (code đổi sau khi chốt, import thiếu…). App gợi ý theo cùng code / SĐT / email / tên khách,
          request nhận trước ngày chốt; bấm <b>Nối</b> sau khi kiểm tra. {freeBookings.length} booking chưa nối, {withSugg.length} có gợi ý; {wonNoBooking.length} request đã chốt chưa có booking.
        </p>

        <Card>
          <CardHeader>
            <CardTitle>Booking chưa nối ({withSugg.length} có gợi ý)</CardTitle>
            <CardDescription>Booking không có gợi ý nào không hiện ở đây (thường là booking trước khi có dữ liệu request).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {withSugg.length === 0 && <p className="text-sm text-muted-foreground">Không còn gợi ý.</p>}
            {withSugg.map((b) => (
              <div key={b.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <Link href={`/bookings/${b.id}`} className="font-mono text-sm font-medium hover:underline">{b.code}</Link>
                  <span className="font-medium">{b.customerName}</span>
                  <span className="text-xs text-muted-foreground">chốt {fmtDate(b.closedAt)} · {sales(b.salesId)}</span>
                </div>
                <ul className="mt-2 divide-y">
                  {(sugg.get(b.id) ?? []).map((m) => {
                    const r = reqById.get(m.requestId)!;
                    return (
                      <li key={m.requestId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                        <Link href={requestUrl(r)} className="min-w-0 font-medium hover:underline">{r.customerName}</Link>
                        <span className="font-mono text-xs text-muted-foreground">{r.code || "—"}</span>
                        <span className="text-xs text-muted-foreground">nhận {fmtDate(r.receivedAt)} · {sales(r.salesId)}{r.source ? ` · ${r.source}` : ""}</span>
                        <RequestStatusBadge s={r.status} />
                        <span className="flex flex-wrap gap-1">{m.reasons.map((x) => <ToneBadge key={x} t={x === "cùng code" || x === "cùng SĐT" || x === "cùng email" ? "green" : "gray"}>{x}</ToneBadge>)}</span>
                        <span className="ml-auto"><LinkButton requestId={r.id} bookingId={b.id} label={`${b.code} với request ${r.customerName}`} /></span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Request đã chốt chưa có booking ({wonNoBooking.length})</CardTitle>
            <CardDescription>Request trạng thái Đã chốt nhưng không có booking nối kèm.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {wonSugg.length === 0 && <p className="text-sm text-muted-foreground">Không có.</p>}
            {wonSugg.map(({ r, m }) => (
              <div key={r.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <Link href={requestUrl(r)} className="font-medium hover:underline">{r.customerName}</Link>
                  <span className="font-mono text-xs text-muted-foreground">{r.code || "—"}</span>
                  <span className="text-xs text-muted-foreground">nhận {fmtDate(r.receivedAt)} · {sales(r.salesId)}</span>
                </div>
                {m.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">Không tìm thấy booking phù hợp — mở request để tạo booking hoặc đổi trạng thái.</p>
                ) : (
                  <ul className="mt-2 divide-y">
                    {m.map((x) => {
                      const b = bkById.get(x.bookingId)!;
                      return (
                        <li key={x.bookingId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                          <Link href={`/bookings/${b.id}`} className="font-mono font-medium hover:underline">{b.code}</Link>
                          <span>{b.customerName}</span>
                          <span className="text-xs text-muted-foreground">chốt {fmtDate(b.closedAt)} · {sales(b.salesId)}</span>
                          <span className="flex flex-wrap gap-1">{x.reasons.map((y) => <ToneBadge key={y} t="gray">{y}</ToneBadge>)}</span>
                          <span className="ml-auto"><LinkButton requestId={r.id} bookingId={b.id} label={`request ${r.customerName} với ${b.code}`} /></span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
