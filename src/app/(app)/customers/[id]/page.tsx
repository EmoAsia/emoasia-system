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
import { can, canSeeRequest, canViewCustomers, isSalesTeam, chatLeadScope } from "@/lib/rbac";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { canSeeCustomer, customerOption } from "@/lib/data/customers";
import { tourOptions } from "@/lib/data/tours";
import { hasChatChannels } from "@/lib/integrations/leads";
import { NewRequestDialog } from "../../requests/new-request-dialog";
import { NewBookingDialog } from "../../bookings/new-booking-dialog";
import { requireUser } from "@/lib/session";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  const c = d.customers.find((x) => x.id === id);
  if (!c) notFound();
  const trips = d.requests.filter((r) => r.customerId === c.id && canSeeRequest(user, r)).sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
  if (!canViewCustomers(user) || !canSeeCustomer(user, c.id, d.requests)) notFound();
  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const rows = trips.map((r) => {
    const b = r.bookingId ? d.bookings.find((x) => x.id === r.bookingId) : undefined;
    return { r, b, stage: tripStage(r, b, today), price: b && b.status !== "CANCELLED" ? computeView(d, b, today).finance.price : 0 };
  });
  const revenue = rows.reduce((t, x) => t + x.price, 0);
  const booked = rows.filter((x) => x.b && x.b.status !== "CANCELLED").length;
  const canCreate = can(user, "request.create");
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }));
  const option = customerOption(c, d);
  const kind = customerKindOf(c.id, d.requests, new Map(d.bookings.map((b) => [b.id, b])));

  return (
    <>
      <PageHeader
        title={c.name}
        crumbs={[{ href: "/customers", label: "Khách hàng" }]}
        actions={
          <>
            <CustomerKindBadge kind={kind} />
            {canCreate && (
              <NewRequestDialog
                hasChat={!!chatLeadScope(user) && (await hasChatChannels())}
                canAssign={can(user, "request.assign")}
                sales={salesList}
                me={{ id: user.id, tag: user.codeTag, salesCode: user.salesCode }}
                sources={d.settings.requestSources}
                today={today}
                tours={await tourOptions()}
                customer={option}
                trigger={<Button size="sm"><Plus /> Tạo request</Button>}
              />
            )}
            {canCreate && user.role !== "MARKETING" && (
              <NewBookingDialog
                usdRate={d.settings.usdRate}
                sources={d.settings.requestSources}
                sales={salesList}
                me={user.id}
                meTag={{ tag: user.codeTag, salesCode: user.salesCode }}
                canAssign={can(user, "request.assign")}
                today={today}
                customer={option}
                trigger={<Button size="sm" variant="outline"><Plus /> Tạo booking</Button>}
              />
            )}
          </>
        }
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Số chuyến (request)" value={trips.length} hint={trips.length > 1 ? "Khách quay lại" : "Khách mới"} />
          <StatCard label="Đã chốt" value={booked} hint={trips.length ? `Tỷ lệ chốt ${Math.round((booked / trips.length) * 100)}%` : undefined} />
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
                  <TableRow><TableHead className="px-6">Code</TableHead><TableHead>Nhận</TableHead><TableHead>Ngày đến</TableHead><TableHead>Sales</TableHead><TableHead>Giai đoạn</TableHead><TableHead className="pr-6 text-right">Giá bán</TableHead></TableRow>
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

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(), d = await db();
  const c = canViewCustomers(user) && canSeeCustomer(user, id, d.requests) ? d.customers.find((x) => x.id === id) : undefined;
  return { title: c?.name ?? "Khách hàng" };
}
