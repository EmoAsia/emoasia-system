import { notFound } from "next/navigation";
import { Download, FileDown } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { SIMPLE_NAMES, SIMPLE_TABS } from "@/lib/import/catalog-simple";
import { TEMPLATE_TAB_LABEL, TEMPLATE_TABS } from "@/lib/import/catalog-template";
import { recentBatches } from "@/lib/import/catalog-template-write";
import { canExportCatalog, canImportCatalog } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { GuideCsvImport, TemplateImport } from "./template-client";

const TAB_LABEL = { ...TEMPLATE_TAB_LABEL, ...SIMPLE_NAMES };
export const metadata = { title: "Import / xuất danh mục" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function CatalogImportPage() {
  const user = await requireUser();
  const canImport = canImportCatalog(user);
  if (!canImport && !canExportCatalog(user)) notFound();
  const [batches, d] = canImport ? await Promise.all([recentBatches(10), db()]) : [[], null];
  const users = new Map((d?.users ?? []).map((u) => [u.id, u.name]));
  return (
    <>
      <PageHeader title="Import / xuất danh mục" crumbs={[{ href: "/catalog", label: "Dịch vụ & giá" }]} />
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>
              Mẫu chuẩn
              <InfoTip>Ba sheet dịch vụ không cần mã: Phòng &amp; cabin (loại phòng × mùa) · Dịch vụ khác · Xe (tuyến, km, giá trọn), kèm SUPPLIERS · CONTACTS · CONTRACTS cho hồ sơ NCC. Mở bằng Google Sheets (Tệp › Nhập) để sửa, xong tải về .xlsx và nhập lại. Không gồm tài khoản ngân hàng NCC.</InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><a href="/api/catalog/template" download><FileDown /> Tải mẫu trống</a></Button>
            {canExportCatalog(user) && <Button asChild variant="outline"><a href="/api/catalog/template?data=1" download><Download /> Xuất dữ liệu hiện có</a></Button>}
          </CardContent>
        </Card>

        {canImport && (
          <>
            <TemplateImport />
            <Card>
              <CardHeader><CardTitle>Lần nhập gần đây</CardTitle></CardHeader>
              <CardContent className="overflow-x-auto p-0">
                <Table className="min-w-[40rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Thời gian</TableHead>
                      <TableHead>File</TableHead>
                      <TableHead>Người nhập</TableHead>
                      <TableHead className="pr-4">Tạo / sửa / ngưng</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {batches.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="pl-4 whitespace-nowrap">{timeFmt.format(new Date(b.createdAt))}</TableCell>
                        <TableCell className="max-w-56 truncate" title={b.fileName}>{b.fileName ?? "—"}</TableCell>
                        <TableCell>{users.get(b.createdById ?? "") ?? "—"}</TableCell>
                        <TableCell className="pr-4 text-sm">
                          {[...SIMPLE_TABS, ...TEMPLATE_TABS].filter((t) => b.summary[t] && (b.summary[t]!.create || b.summary[t]!.update || b.summary[t]!.deactivate)).map((t) => {
                            const x = b.summary[t]!;
                            return `${TAB_LABEL[t]} ${x.create}/${x.update}/${x.deactivate}`;
                          }).join(" · ") || "Không đổi"}
                        </TableCell>
                      </TableRow>
                    ))}
                    {batches.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Chưa có lần nhập nào</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <GuideCsvImport />
          </>
        )}
      </PageBody>
    </>
  );
}
