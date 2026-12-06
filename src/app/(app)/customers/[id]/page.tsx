import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { notFound } from "next/navigation";
import { requestUrl } from "@/lib/trip-nav";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { CustomerKindBadge, ToneBadge } from "@/components/status-badge";
import { customerKindOf } from "@/lib/domain/customer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { computeView, db } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, tripStage } from "@/lib/domain/trip";
import { money } from "@/lib/format";
import { canSeeRequest } from "@/lib/rbac";
import { requireUser } from "@/lib/session";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  const c = d.customers.find((x) => x.id === id);
  if (!c) notFound();
  const trips = d.requests.filter((r) => r.customerId === c.id && canSeeRequest(user, r)).sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
  if (trips.length === 0) notFound();
  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const rows = trips.map((r) => {
    const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
    return { r, b, stage: tripStage(r, b, today), price: b && b.status !== "CANCELLED" ? computeView(d, b, today).finance.price : 0 };
  });
  const revenue = rows.reduce((t, x) => t + x.price, 0);
  const booked = rows.filter((x) => x.b && x.b.status !== "CANCELLED").length;
  const kind = customerKindOf(c.id, d.requests, new Map(d.bookings.map((b) => [b.id, b])));

  return (
    <>
      <PageHeader title={c.name} crumbs={[{ href: "/customers", label: "Khách hàng" }]} actions={<CustomerKindBadge kind={kind} />} />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Số chuyến (request)" value={trips.length} hint={trips.length > 1 ? "Khách quay lại" : "Khách mới"} />
          <StatCard label="Đã chốt" value={booked} hint={`Tỷ lệ chốt ${Math.round((booked / trips.length) * 100)}%`} />
          <StatCard label="Tổng doanh thu" value={money(revenue)} />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader><CardTitle>Thông tin<InfoTip>Gộp từ các request theo SĐT / email</InfoTip></CardTitle></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {([["Phone", c.phone], ["Email", c.email], ["Quốc tịch", c.nationality], ["Ghi chú", c.note]] as const).map(([k, v]) => (
                  <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v || "—"}</dd></div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Các chuyến đi</CardTitle></CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow><TableHead className="px-6">Code</TableHead><TableHead>Nhận</TableHead><TableHead>Ngày đi</TableHead><TableHead>Sales</TableHead><TableHead>Giai đoạn</TableHead><TableHead className="pr-6 text-right">Giá bán</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(({ r, b, stage, price }) => (
                    <TableRow key={r.id}>
                      <TableCell className="px-6"><Link href={requestUrl(r)} className="font-mono text-[13px] hover:underline">{b?.code ?? r.code ?? "—"}</Link></TableCell>
                      <TableCell>{fmtDate(r.receivedAt)}</TableCell>
                      <TableCell>{b ? fmtDate(b.startDate) : r.travelStart ? fmtDate(r.travelStart) : r.travelDateText ?? "—"}</TableCell>
                      <TableCell>{users.get(r.salesId ?? "")?.name}</TableCell>
                      <TableCell><ToneBadge t={stage === "DONE" ? "green" : stage === "LOST" || stage === "CANCELLED" ? "gray" : "blue"}>{TRIP_STAGE_LABEL[stage]}</ToneBadge></TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{price ? money(price) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );
}
