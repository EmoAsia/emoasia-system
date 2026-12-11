import { notFound } from "next/navigation";
import { Download, FileDown } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { TRIP_TAB_LABEL, TRIP_TABS } from "@/lib/import/trip-template";
import { recentTripBatches } from "@/lib/import/trip-write";
import { isAdmin } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { LegacyConvertCard, TripImport } from "./trip-import-client";

export const metadata = { title: "Import dữ liệu" };
export const dynamic = "force-dynamic";
// Nhập vài nghìn dòng trong 1 transaction
export const maxDuration = 60;

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function ImportPage() {
  const user = await requireUser();
  if (!isAdmin(user)) notFound();
  const [batches, d] = await Promise.all([recentTripBatches(10), db()]);
  const users = new Map(d.users.map((u) => [u.id, u.name]));
  const demoSeed = process.env.DEMO_SEED === "1";
  return (
    <>
      <PageHeader title="Import dữ liệu" crumbs={[{ href: "/admin/users", label: "Quản trị" }]} />
      <PageBody>
        {demoSeed && (
          <Alert variant="destructive">
            <AlertTitle>Môi trường đang bật DEMO_SEED=1</AlertTitle>
            <AlertDescription>
              Khi dùng dữ liệu thật, hãy xoá biến DEMO_SEED trên Vercel (Production) rồi deploy lại — nếu không, nút &quot;Reset dữ liệu demo&quot; vẫn hiện và trang Nhân sự sẽ tự tạo hồ sơ mẫu.
            </AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader>
            <CardTitle>
              Mẫu chuẩn
              <InfoTip>
                Một file .xlsx gồm 5 tab: REQUESTS · FOLLOW_UPS · BOOKINGS · PAYMENTS · COSTS, kèm tab hướng dẫn và danh sách chọn (_REF). Mở bằng Google Sheets (Tệp › Nhập) để sửa,
                xong tải về .xlsx và nhập lại. Xuất dữ liệu có thông tin liên hệ khách — không chia sẻ ra ngoài.
              </InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><a href="/api/admin/import/template" download><FileDown /> Tải mẫu trống</a></Button>
            <Button asChild variant="outline"><a href="/api/admin/import/template?data=1" download><Download /> Xuất dữ liệu hiện có</a></Button>
          </CardContent>
        </Card>

        <TripImport />
        <LegacyConvertCard />

        <Card>
          <CardHeader><CardTitle>Lần nhập gần đây</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <Table className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Thời gian</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead>Người nhập</TableHead>
                  <TableHead className="pr-4">Tạo / sửa</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="pl-4 whitespace-nowrap">{timeFmt.format(new Date(b.createdAt))}</TableCell>
                    <TableCell className="max-w-56 truncate" title={b.fileName}>{b.fileName ?? "—"}</TableCell>
                    <TableCell>{users.get(b.createdById ?? "") ?? "—"}</TableCell>
                    <TableCell className="pr-4 text-sm">
                      {TRIP_TABS.filter((t) => b.summary[t] && (b.summary[t]!.create || b.summary[t]!.update)).map((t) => {
                        const x = b.summary[t]!;
                        return `${TRIP_TAB_LABEL[t]} ${x.create}/${x.update}`;
                      }).join(" · ") || "Không đổi"}
                    </TableCell>
                  </TableRow>
                ))}
                {batches.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Chưa có lần nhập nào</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
