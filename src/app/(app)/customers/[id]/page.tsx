import { isSale } from "@/lib/domain/booking-state";
import { agesOf } from "@/lib/domain/guests";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { Contact } from "@/components/contact";
import { ListBox, Metric, MetricRow, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { CustomerKindBadge, ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { canSeeCustomer, customerOption, partnerOptions, tripsOfProfile } from "@/lib/data/customers";
import { computeView, db } from "@/lib/data/repo";
import { tourOptions } from "@/lib/data/tours";
import { customerHistory, duplicateContacts } from "@/lib/domain/customer";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, bookingStage, tripStage } from "@/lib/domain/trip";
import { money } from "@/lib/format";
import { hasChatChannels } from "@/lib/integrations/leads";
import { can, canEditCustomer, canMergeCustomers, canSeeBooking, canSeeTrip, canViewCustomers, chatLeadScope, isSalesTeam } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { bookingUrl, tripUrl } from "@/lib/trip-nav";
import { NewBookingDialog } from "../../bookings/new-booking-dialog";
import { NewRequestDialog } from "../../requests/new-request-dialog";
import { DeleteCustomerButton, EditCustomerDialog, MergeCustomerDialog } from "./customer-actions";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const d = await db();
  const c = d.customers.find((x) => x.id === id);
  if (!c || !canViewCustomers(user) || !canSeeCustomer(user, c.id, d)) notFound();
  const today = todayISO();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const all = tripsOfProfile(d, c);
  const rows = all
    .filter((t) => canSeeTrip(user, t.r, t.b))
    .sort((a, b) => (b.r?.receivedAt ?? b.b!.closedAt).localeCompare(a.r?.receivedAt ?? a.b!.closedAt))
    .map(({ r, b }) => ({
      r, b, stage: r ? tripStage(r, b, today) : bookingStage(b!, today),
      // Đã bàn giao booking cho sales khác: vẫn thấy request cũ của mình, không thấy tiền
      price: b && isSale(b) && canSeeBooking(user, b) ? computeView(d, b, today).finance.price : 0,
    }));
  const booked = rows.filter((x) => x.b && isSale(x.b)).length;
  const canCreate = can(user, "request.create");
  const manages = canMergeCustomers(user);
  const salesList = d.users.filter(isSalesTeam).map((u) => ({ id: u.id, name: u.name, tag: u.codeTag, salesCode: u.salesCode }));
  const option = customerOption(c, d);
  const profile = { id: c.id, name: c.name, phone: c.phone ?? "", email: c.email ?? "", nationality: c.nationality ?? "", note: c.note ?? "", agency: !!c.agency, sharePct: c.sharePct };
  const twins = manages ? (duplicateContacts(d.customers).get(c.id) ?? []).map((x) => d.customers.find((y) => y.id === x)!) : [];

  return (
    <>
      <PageHeader
        title={c.name}
        crumbs={[{ href: "/customers", label: "Khách hàng" }]}
        actions={
          <>
            {c.agency ? <ToneBadge t="violet">Đại lý</ToneBadge> : <CustomerKindBadge kind={option.kind} />}
            {canEditCustomer(user) && <EditCustomerDialog key={JSON.stringify(profile)} c={profile} />}
            {manages && <MergeCustomerDialog c={{ ...profile, history: customerHistory(option) }} />}
            {manages && all.length === 0 && <DeleteCustomerButton id={c.id} name={c.name} />}
            {canCreate && !c.agency && user.role !== "MARKETING" && (
              <NewBookingDialog
                usdRate={d.settings.usdRate}
                ages={agesOf(d.settings)}
                sources={d.settings.requestSources}
                partners={partnerOptions(d)}
                sales={salesList}
                me={user.id}
                meTag={{ tag: user.codeTag, salesCode: user.salesCode }}
                canAssign={can(user, "request.assign")}
                today={today}
                customer={option}
                trigger={<Button size="sm" variant="outline"><Plus /> Tạo booking</Button>}
              />
            )}
            {canCreate && !c.agency && (
              <NewRequestDialog
                hasChat={!!chatLeadScope(user) && (await hasChatChannels())}
                canAssign={can(user, "request.assign")}
                sales={salesList}
                me={{ id: user.id, tag: user.codeTag, salesCode: user.salesCode }}
                sources={d.settings.requestSources}
                partners={partnerOptions(d)}
                today={today}
                tours={await tourOptions()}
                customer={option}
                trigger={<Button size="sm"><Plus /> Tạo request</Button>}
              />
            )}
          </>
        }
      />
      <PageBody>
        {twins.map((t) => (
          <div key={t.id} role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <span>Trùng SĐT / email với hồ sơ <Link href={`/customers/${t.id}`} className="font-medium underline">{t.name}</Link> ({customerHistory(customerOption(t, d))})</span>
            <span className="ml-auto">
              <MergeCustomerDialog c={{ ...profile, history: customerHistory(option) }} suggest={customerOption(t, d)} trigger={<Button size="sm" variant="outline" className="bg-card">Gộp</Button>} />
            </span>
          </div>
        ))}
        <MetricRow>
          <Metric label="Request" value={rows.length} />
          <Metric label="Booking" value={booked} hint={booked > 1 && !c.agency ? "Khách quay lại" : undefined} info="Không tính booking huỷ" />
          <Metric label="Doanh thu" value={money(rows.reduce((t, x) => t + x.price, 0))} />
        </MetricRow>
        <div className="mt-4 grid items-start gap-x-4 gap-y-6 lg:grid-cols-3">
          <Section box title="Thông tin">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {([
                ["Phone", <Contact key="p" kind="phone" value={c.phone} />],
                ["Email", <Contact key="e" kind="email" value={c.email} />],
                ["Quốc tịch", c.nationality || "—"],
                ...(c.sharePct != null ? [["Phần công ty", `${c.sharePct}%`] as const] : []),
                ["Ghi chú", c.note ? <span className="whitespace-pre-wrap">{c.note}</span> : "—"],
              ] as const).map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
              ))}
            </dl>
          </Section>
          <Section box={rows.length === 0} title="Chuyến đi" count={rows.length || undefined} className="lg:col-span-2">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có chuyến nào.</p>
            ) : (
              <ListBox>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead className="px-4">Code</TableHead>{c.agency && <TableHead>Khách</TableHead>}<TableHead>Nhận</TableHead><TableHead>Ngày đến</TableHead><TableHead>Sales</TableHead><TableHead>Giai đoạn</TableHead><TableHead className="pr-4 text-right">Giá bán</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(({ r, b, stage, price }) => (
                      <TableRow key={b?.id ?? r!.id}>
                        <TableCell className="px-4"><Link href={r ? tripUrl(r, b, !!b && canSeeBooking(user, b)) : bookingUrl(b!)} className="font-mono text-[13px] hover:underline">{b?.code ?? r?.code ?? "Chưa có code"}</Link></TableCell>
                        {c.agency && <TableCell>{b?.customerName ?? r?.customerName}</TableCell>}
                        <TableCell>{r ? fmtDate(r.receivedAt) : "—"}</TableCell>
                        <TableCell>{b ? fmtDate(b.startDate) : r!.travelStart ? fmtDate(r!.travelStart) : r!.travelDateText ?? "—"}</TableCell>
                        <TableCell>{users.get(b?.salesId ?? r?.salesId ?? "")?.name ?? "—"}</TableCell>
                        <TableCell><ToneBadge t={stage === "DONE" ? "green" : stage === "LOST" || stage === "CANCELLED" ? "gray" : "blue"}>{TRIP_STAGE_LABEL[stage]}</ToneBadge></TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{price ? money(price) : "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ListBox>
            )}
          </Section>
        </div>
      </PageBody>
    </>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(), d = await db();
  const c = canViewCustomers(user) && canSeeCustomer(user, id, d) ? d.customers.find((x) => x.id === id) : undefined;
  return { title: c?.name ?? "Khách hàng" };
}
