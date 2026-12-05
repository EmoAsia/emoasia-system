import Link from "next/link";
import { notFound } from "next/navigation";
import { TripBar } from "@/components/trip-bar";
import { tripBarProps, tripHomeHref } from "@/lib/trip-bar-data";
import { BookingStatusBadge, OpsStatusBadge, ServiceStatusBadge } from "@/components/status-badge";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, getBooking, usersMap } from "@/lib/data/repo";
import { markTripRead } from "@/lib/data/notifications";
import { addDays, fmtDate } from "@/lib/domain/dates";
import { SERVICE_CATEGORY_LABEL } from "@/lib/domain/labels";
import { requestQuantityText, serviceRequestLock } from "@/lib/domain/ops";
import { SERVICE_CATEGORIES } from "@/lib/domain/types";
import { canRequestServices, canSeeBooking } from "@/lib/rbac";
import { bookingUrl } from "@/lib/trip-nav";
import { requireUser } from "@/lib/session";
import { DeleteServiceRequestButton, ServiceRequestDialog } from "./services-client";

export const dynamic = "force-dynamic";

const REGIONS = ["Hà Nội", "Sapa", "Hạ Long", "Ninh Bình", "Hà Giang", "Đà Nẵng", "Hội An", "Huế", "HCM", "Mekong", "Phú Quốc"];

/**
 * Yêu cầu dịch vụ (thay phần dưới Booking Form trên sheet): sales ghi cần đặt gì — khách sạn + hạng phòng, xe / tour riêng,
 * tour ghép, vé… Điều hành điền nhà cung cấp, giá, tình trạng ở Phiếu điều tour. Sales chỉ sửa / bỏ dòng chưa gửi NCC.
 */
export default async function ServicesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const b = await getBooking(id);
  if (!b || !canSeeBooking(user, b)) notFound();
  const d = await db();
  const users = await usersMap();
  await markTripRead(user.id, { requestId: b.requestId, bookingId: b.id });
  const services = d.services.filter((s) => s.bookingId === b.id && s.category !== "CANCELLATION");
  const edit = canRequestServices(user, b) && b.status !== "CANCELLED" && b.opsStatus !== "COMPLETED";
  const owner = b.opsOwnerId ? users.get(b.opsOwnerId)?.name : undefined;
  const acceptedQuote = b.acceptedQuoteId ? d.quotes.find((q) => q.id === b.acceptedQuoteId) : undefined;
  const programDays = acceptedQuote ? d.quoteDays.filter((x) => x.quoteId === acceptedQuote.id).sort((a, c) => a.dayNo - c.dayNo) : [];
  const dialog = { bookingId: b.id, start: b.startDate, end: b.endDate, regions: REGIONS, pax: b.adults + b.children };

  return (
    <>
      <PageHeader title="Yêu cầu dịch vụ" crumbs={[{ href: "/bookings", label: "Bookings" }, { href: tripHomeHref(b), label: b.customerName }]} />
      <PageBody>
        <TripBar {...await tripBarProps(user, b, "services")} badges={<><BookingStatusBadge s={b.status} /><OpsStatusBadge s={b.opsStatus} /></>} />
        <p className="text-sm text-muted-foreground">
          Ghi điều hành cần đặt gì: khách sạn + hạng phòng, xe / tour riêng, tour ghép, vé cần lưu ý…
          {acceptedQuote?.pricingMode !== "MANUAL" && acceptedQuote && " Dòng sinh từ báo giá đã chốt cũng nằm ở đây — kiểm tra, sửa hoặc bổ sung."}
          {" "}Nhà cung cấp, giá và tình trạng do điều hành điền.{" "}
          {b.opsStatus === "NOT_SENT"
            ? "Chưa gửi điều hành — sửa thoải mái."
            : `Đã gửi điều hành — thêm / sửa được báo cho ${owner ? `điều hành phụ trách (${owner})` : "team Ops"}; dòng điều hành đã gửi NCC thì nhắn ở Operation notes để đổi.`}
        </p>

        {SERVICE_CATEGORIES.filter((c) => c !== "CANCELLATION").map((cat) => {
          const rows = services.filter((s) => s.category === cat).sort((a, c) => (a.date ?? "9").localeCompare(c.date ?? "9"));
          if (rows.length === 0) return null;
          return (
            <Card key={cat} className="gap-3">
              <CardHeader><CardTitle>{SERVICE_CATEGORY_LABEL[cat]} ({rows.length})</CardTitle></CardHeader>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-6">Ngày</TableHead><TableHead>Vùng</TableHead><TableHead>Nội dung</TableHead><TableHead>Số lượng</TableHead><TableHead>Chi tiết</TableHead>
                      <TableHead>Ghi chú</TableHead><TableHead>Tình trạng</TableHead>
                      {edit && <TableHead className="pr-6"><span className="sr-only">Thao tác</span></TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((s) => {
                      const lock = serviceRequestLock(s, d.supplierPayments);
                      return (
                        <TableRow key={s.id} className={s.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                          <TableCell className="px-6 whitespace-nowrap">{fmtDate(s.date) || "—"}{s.checkOut && ` → ${fmtDate(s.checkOut)}`}</TableCell>
                          <TableCell>{s.region}</TableCell>
                          <TableCell className="font-medium">{s.description}</TableCell>
                          <TableCell className="whitespace-nowrap">{requestQuantityText(s.category, s.quantity, s.date, s.checkOut)}</TableCell>
                          <TableCell>{s.detail}</TableCell>
                          <TableCell className="max-w-64 whitespace-pre-line">{s.note}</TableCell>
                          <TableCell className="whitespace-nowrap"><ServiceStatusBadge s={s.status} />{s.supplierName && <div className="text-xs text-muted-foreground">{s.supplierName}</div>}</TableCell>
                          {edit && (
                            <TableCell className="pr-6 text-right whitespace-nowrap">
                              {lock ? (
                                <span className="text-xs text-muted-foreground" title={lock}>Điều hành đang xử lý</span>
                              ) : (
                                <>
                                  <ServiceRequestDialog {...dialog} s={s} />
                                  <DeleteServiceRequestButton bookingId={b.id} serviceId={s.id} description={s.description} />
                                </>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          );
        })}

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>{services.length === 0 ? "Chưa có yêu cầu dịch vụ" : "Thêm yêu cầu"}</CardTitle>
            <CardDescription>
              Mỗi dòng là một thứ cần đặt. Khách sạn: 1 dòng / khách sạn (check-in, check-out, số phòng, hạng phòng) — điều hành nhận sẵn số lượng phòng × đêm. Xe / tour: 1 dòng / ngày hoặc chặng.
            </CardDescription>
            {edit && <CardAction><ServiceRequestDialog {...dialog} /></CardAction>}
          </CardHeader>
          {programDays.length > 0 && (
            <CardContent className="space-y-1 text-sm">
              <div className="text-xs font-medium text-muted-foreground uppercase">Chương trình đã chốt · RV{acceptedQuote!.revision}</div>
              <ul className="space-y-0.5">
                {programDays.map((x) => (
                  <li key={x.dayNo}>
                    <span className="text-muted-foreground">N{x.dayNo} · {fmtDate(addDays(b.startDate, x.dayNo - 1))}:</span> {x.title}
                    {x.overnight && <span className="text-muted-foreground"> · nghỉ {x.overnight}</span>}
                  </li>
                ))}
              </ul>
            </CardContent>
          )}
        </Card>
        {b.opsStatus !== "NOT_SENT" && (
          <p className="text-sm text-muted-foreground">
            Giá và nhà cung cấp xem ở <Link href={bookingUrl(b, "ops")} className="underline">Phiếu điều tour</Link>.
          </p>
        )}
      </PageBody>
    </>
  );
}
