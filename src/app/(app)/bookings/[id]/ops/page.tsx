import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { OpsStatusBadge, ServiceStatusBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { bookingView, db, getBooking, usersMap } from "@/lib/data/repo";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { canCompleteOps, serviceAmount } from "@/lib/domain/finance";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { SERVICE_CATEGORIES } from "@/lib/domain/types";
import { money } from "@/lib/format";
import { canEditOps, canEditTravellers, canSeeBooking, canSeeTrip } from "@/lib/rbac";
import { markTripRead } from "@/lib/data/notifications";
import { InternalNotes } from "@/components/internal-notes";
import { CostComparisonCard } from "@/components/cost-comparison";
import { compareCosts } from "@/lib/domain/quote-ops";
import { requireUser } from "@/lib/session";
import {
  CompleteOpsButton, DeleteServiceButton, DeleteTravellerButton, OpsInfoDialog, OpsLogForm, PaySupplierDialog, PrintButton,
  ReopenDialog, ServiceDialog, TravellerDialog,
} from "./ops-actions";

const REGIONS = ["Hà Nội", "Sapa", "Hạ Long", "Ninh Bình", "Hà Giang", "Đà Nẵng", "Hội An", "Huế", "HCM", "Mekong", "Phú Quốc"];

export default async function OpsSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const today = todayISO();
  const d = await db();
  const users = await usersMap();
  const req = b.requestId ? d.requests.find((x) => x.id === b.requestId) : undefined;
  await markTripRead(user.id, { requestId: req?.id, bookingId: b.id });
  const mentionables = d.users.filter((u) => canSeeTrip(u, req, b));
  const catalog = {
    products: d.products,
    prices: d.productPrices,
    suppliers: d.suppliers.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name })),
    pax: b.adults + b.children,
    defaultDate: b.startDate,
  };
  const { finance: f } = await bookingView(b, today);
  const services = d.services.filter((s) => s.bookingId === b.id);
  const acceptedQuote = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  const travellers = d.travellers.filter((t) => t.bookingId === b.id);
  const logs = d.opsLogs.filter((l) => l.bookingId === b.id).sort((a, x) => (a.date < x.date ? 1 : -1));
  const paidBySvc = new Map<string, number>();
  for (const p of d.supplierPayments) paidBySvc.set(p.opsServiceId, (paidBySvc.get(p.opsServiceId) ?? 0) + p.amount);
  const program = d.documents.filter((x) => x.bookingId === b.id && x.kind === "PROGRAM").at(-1);
  const ops = canEditOps(user);
  const editable = ops && b.opsStatus === "IN_PROGRESS";
  const check = canCompleteOps(services);

  return (
    <>
      <PageHeader
        title="Phiếu điều tour"
        crumbs={[{ href: "/bookings", label: "Bookings" }, { href: `/bookings/${b.id}`, label: b.code }]}
        actions={
          <>
            <PrintButton />
            {ops && b.opsStatus === "IN_PROGRESS" && <CompleteOpsButton bookingId={b.id} blocker={check.ok ? undefined : check.reason} />}
            {ops && b.opsStatus === "COMPLETED" && <ReopenDialog bookingId={b.id} />}
          </>
        }
      />
      <PageBody>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-lg font-semibold">{b.code}</h1>
          <OpsStatusBadge s={b.opsStatus} />
          <span className="text-sm text-muted-foreground">
            {b.customerName} · {fmtDate(b.startDate)} → {fmtDate(b.endDate)} · {b.adults} NL{b.children ? ` + ${b.children} TE` : ""} · Sales: {users.get(b.salesId)?.name}
          </span>
        </div>
        {b.opsStatus === "NOT_SENT" && <p className="text-sm text-amber-600">Sales chưa gửi booking cho điều hành.</p>}
        {b.opsStatus === "COMPLETED" && <p className="text-sm text-emerald-700">Đã điều xong ngày {fmtDate(b.opsCompletedAt)} bởi {users.get(b.opsCompletedById ?? "")?.name}. Bấm “Mở lại” nếu cần sửa chi phí.</p>}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Tổng chi phí" value={money(f.cost)} hint="Không tính dịch vụ huỷ" />
          <StatCard label="Đã trả NCC" value={money(f.supplierPaid)} />
          <StatCard label="Còn phải trả NCC" value={money(f.supplierDue)} tone={f.supplierDue > 0 ? "warn" : undefined} />
          <StatCard label="Dịch vụ Pending" value={f.pendingServices} tone={f.pendingServices ? "warn" : "good"} hint={check.ok ? "Có thể xác nhận Điều xong" : check.reason} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Thông tin khách</CardTitle>
              {ops && <CardAction className="print:hidden"><OpsInfoDialog b={b} /></CardAction>}
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p><span className="text-muted-foreground">Phone: </span>{b.phone ?? "—"}</p>
              <p><span className="text-muted-foreground">Email: </span>{b.email ?? "—"}</p>
              <p><span className="text-muted-foreground">Khách đã trả: </span>{money(f.paid)} · <span className="text-muted-foreground">còn lại </span>{money(f.receivable)}</p>
              {program && (
                <a href={program.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline"><ExternalLink className="size-3.5" /> Chương trình {program.label}</a>
              )}
              <p><span className="text-muted-foreground">BKK: </span>{b.bkkStatus ?? "—"} · <span className="text-muted-foreground">Cut-off: </span>{fmtDate(b.cutOffDate) || "—"}</p>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Chuyến bay · Visa · Ăn uống · Lưu ý</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
              {([
                ["Chuyến bay", b.flightsInfo],
                ["Visa", b.visaInfo],
                ["Chế độ ăn uống", b.dietary],
                ["Lưu ý khác", b.otherNotes],
                ["VAT", b.vatNote],
              ] as const).map(([k, v]) => (
                <div key={k}>
                  <div className="text-xs font-medium text-muted-foreground uppercase">{k}</div>
                  <p className="whitespace-pre-line">{v || "—"}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        {acceptedQuote && (
          <CostComparisonCard
            c={compareCosts(d.quoteLines.filter((l) => l.quoteId === acceptedQuote.id), services)}
            revision={acceptedQuote.revision}
            quoteId={acceptedQuote.id}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle>Danh sách đoàn ({travellers.length}/{b.adults + b.children})</CardTitle>
            {canEditTravellers(user, b) && <CardAction className="print:hidden"><TravellerDialog bookingId={b.id} /></CardAction>}
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-6">#</TableHead><TableHead>Họ tên</TableHead><TableHead>Giới tính</TableHead><TableHead>Ngày sinh</TableHead>
                  <TableHead>Hộ chiếu</TableHead><TableHead>Quốc tịch</TableHead><TableHead>Ghi chú</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {travellers.map((t, i) => (
                  <TableRow key={t.id}>
                    <TableCell className="px-6">{i + 1}</TableCell>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell>{t.sex}</TableCell>
                    <TableCell>{fmtDate(t.dob)}</TableCell>
                    <TableCell>{t.passportNo}</TableCell>
                    <TableCell>{t.nationality}</TableCell>
                    <TableCell>{t.note}</TableCell>
                    <TableCell className="text-right">{canEditTravellers(user, b) && <DeleteTravellerButton bookingId={b.id} travellerId={t.id} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {SERVICE_CATEGORIES.map((cat) => {
          const rows = services.filter((s) => s.category === cat);
          if (rows.length === 0 && !editable) return null;
          const total = rows.filter((s) => s.status !== "CANCELLED").reduce((t, s) => t + serviceAmount(s), 0);
          return (
            <Card key={cat}>
              <CardHeader>
                <CardTitle>{SERVICE_CATEGORY_LABEL[cat]}</CardTitle>
                {cat === "FLIGHT" && <CardDescription>Nhập giá vốn vé — được tính vào chi phí booking</CardDescription>}
                {editable && <CardAction className="print:hidden"><ServiceDialog bookingId={b.id} category={cat} regions={REGIONS} catalog={catalog} /></CardAction>}
              </CardHeader>
              <CardContent className="px-0">
                {rows.length === 0 ? (
                  <p className="px-6 text-sm text-muted-foreground">Chưa có dịch vụ.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="px-6">{cat === "HOTEL" ? "Check-in → out" : "Ngày"}</TableHead>
                        <TableHead>Vùng</TableHead>
                        <TableHead>Nội dung / NCC</TableHead>
                        <TableHead>Chi tiết</TableHead>
                        <TableHead>Tình trạng</TableHead>
                        <TableHead>Code / liên hệ</TableHead>
                        <TableHead className="text-right">Đơn giá</TableHead>
                        <TableHead className="text-right">SL</TableHead>
                        <TableHead className="text-right">Thành tiền</TableHead>
                        <TableHead className="text-right">Đã trả</TableHead>
                        <TableHead className="print:hidden" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((s) => {
                        const amt = serviceAmount(s);
                        const paid = paidBySvc.get(s.id) ?? 0;
                        return (
                          <TableRow key={s.id} className={s.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                            <TableCell className="px-6 whitespace-nowrap">{fmtDate(s.date)}{s.checkOut && <> → {fmtDate(s.checkOut)}</>}</TableCell>
                            <TableCell>{s.region}</TableCell>
                            <TableCell>
                              <div className="font-medium">{s.description}</div>
                              {s.supplierName && <div className="text-xs text-muted-foreground">{s.supplierName}</div>}
                            </TableCell>
                            <TableCell className="max-w-48 whitespace-pre-line">{s.detail}</TableCell>
                            <TableCell><ServiceStatusBadge s={s.status} /></TableCell>
                            <TableCell className="text-xs">{s.bookingRef}{s.contactInfo && <div className="text-muted-foreground">{s.contactInfo}</div>}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(s.unitPrice)}</TableCell>
                            <TableCell className="text-right tabular-nums">{s.quantity}</TableCell>
                            <TableCell className="text-right font-medium tabular-nums">{money(amt)}</TableCell>
                            <TableCell className={paid >= amt ? "text-right text-emerald-700 tabular-nums" : "text-right tabular-nums"}>{money(paid)}</TableCell>
                            <TableCell className="whitespace-nowrap text-right print:hidden">
                              {ops && s.status !== "CANCELLED" && paid < amt && <PaySupplierDialog bookingId={b.id} serviceId={s.id} due={amt - paid} today={today} />}
                              {editable && <ServiceDialog bookingId={b.id} category={cat} s={s} regions={REGIONS} catalog={catalog} />}
                              {editable && <DeleteServiceButton bookingId={b.id} serviceId={s.id} />}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={8} className="px-6">Cộng {SERVICE_CATEGORY_LABEL[cat].toLowerCase()}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{money(total)}</TableCell>
                        <TableCell colSpan={2} />
                      </TableRow>
                    </TableFooter>
                  </Table>
                )}
              </CardContent>
            </Card>
          );
        })}

        <InternalNotes notes={d.internalNotes.filter((n) => n.bookingId === b.id || (!!b.requestId && n.requestId === b.requestId))} users={users} me={user} target={{ bookingId: b.id }} mentionables={mentionables} className="print:hidden" />

        <Card>
          <CardHeader><CardTitle>Operation notes</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {ops && <OpsLogForm bookingId={b.id} />}
            <ul className="space-y-2 text-sm">
              {logs.map((l) => (
                <li key={l.id} className="flex gap-3">
                  <span className="w-24 shrink-0 text-muted-foreground">{fmtDate(l.date)}</span>
                  <span>{l.content} <span className="text-xs text-muted-foreground">· {users.get(l.byId ?? "")?.name}</span></span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Link href={b.requestId ? `/trips/${b.requestId}` : `/bookings/${b.id}`} className="text-sm text-muted-foreground hover:underline print:hidden">← Về chuyến đi</Link>
      </PageBody>
    </>
  );
}
