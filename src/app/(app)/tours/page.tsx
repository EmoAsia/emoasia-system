import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/page-header";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { toursData } from "@/lib/data/tours";
import { REGION_LABEL } from "@/lib/domain/catalog";
import { durationLabel, isDayTour, type TourProduct } from "@/lib/domain/tour";
import { quotesEnabled } from "@/lib/features";
import { canManageTours, canViewTours } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { CreateTourButton } from "./create-tour-button";

export const metadata = { title: "Tour mẫu" };
export const dynamic = "force-dynamic";

export default async function ToursPage() {
  const user = await requireUser();
  const d = await db();
  if (!quotesEnabled(d.settings) || !canViewTours(user)) notFound();
  const t = await toursData();
  const count = (id: string, xs: { tourProductId?: string }[]) => xs.filter((x) => x.tourProductId === id).length;
  const requestsBy = new Map<string, number>();
  for (const r of d.requests) if (r.tourProductId) requestsBy.set(r.tourProductId, (requestsBy.get(r.tourProductId) ?? 0) + 1);
  const quotesBy = new Map<string, number>();
  for (const q of d.quotes) if (q.sourceTourProductId) quotesBy.set(q.sourceTourProductId, (quotesBy.get(q.sourceTourProductId) ?? 0) + 1);

  const table = (list: TourProduct[], empty: string) =>
    list.length === 0 ? (
      <p className="px-6 text-sm text-muted-foreground">{empty}</p>
    ) : (
      <div className="overflow-x-auto">
        <Table className="min-w-[44rem]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Tour</TableHead>
              <TableHead>Số ngày</TableHead>
              <TableHead>Miền</TableHead>
              <TableHead className="text-right">Dịch vụ</TableHead>
              <TableHead className="text-right" title="Số request chọn tour này ở ô Ref package">Request</TableHead>
              <TableHead className="pr-6 text-right" title="Số báo giá soạn từ tour này">Báo giá</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((x) => (
              <TableRow key={x.id} className={x.active ? "" : "opacity-60"}>
                <TableCell className="pl-6">
                  <Link href={`/tours/${x.id}`} className="font-medium text-primary hover:underline">{x.name}</Link>
                  {x.code && <span className="ml-2 font-mono text-xs text-muted-foreground">{x.code}</span>}
                  {!x.active && <span className="ml-2"><ToneBadge t="gray">Ngưng dùng</ToneBadge></span>}
                </TableCell>
                <TableCell>{durationLabel(x.durationDays)}</TableCell>
                <TableCell>{x.region ? REGION_LABEL[x.region] : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{count(x.id, t.lines) || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{requestsBy.get(x.id) ?? 0}</TableCell>
                <TableCell className="pr-6 text-right tabular-nums">{quotesBy.get(x.id) ?? 0}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );

  const multi = t.tours.filter((x) => !isDayTour(x));
  const single = t.tours.filter((x) => isDayTour(x));
  return (
    <>
      <PageHeader title="Tour mẫu" actions={canManageTours(user) ? <CreateTourButton /> : undefined} />
      <PageBody>
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Tour / chương trình nhiều ngày</CardTitle>
            <CardDescription>Request chọn ở ô Ref package → báo giá đầu tiên chép sẵn lịch trình, nội dung và dịch vụ. Tạo nhanh: mở 1 báo giá đã soạn → “Lưu thành tour mẫu”.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">{table(multi, "Chưa có tour nhiều ngày.")}</CardContent>
        </Card>
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Tour ½ ngày / 1 ngày</CardTitle>
            <CardDescription>Dùng làm khối “Chèn tour ngày” vào 1 ngày của báo giá (lịch trình + dịch vụ của ngày đó).</CardDescription>
          </CardHeader>
          <CardContent className="px-0">{table(single, "Chưa có tour ½ ngày / 1 ngày.")}</CardContent>
        </Card>
      </PageBody>
    </>
  );
}
