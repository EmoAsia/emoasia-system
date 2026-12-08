import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/data/repo";
import { money } from "@/lib/format";
import { canManageBusinessSettings } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { SettingsForm } from "./settings-forms";
import { VehicleRulesForm } from "./vehicle-rules-form";

export const metadata = { title: "Thông số kinh doanh" };

/**
 * Quản lý › Thông số kinh doanh (Quản trị + Quản lý): giá & margin, thông tin công ty / invoice, nguồn request,
 * phương thức thanh toán, bậc KPI. Việc hệ thống (người dùng, tính năng, tích hợp, import) ở nhóm Quản trị (/admin/*).
 */
export default async function SettingsPage() {
  const user = await requireUser();
  if (!canManageBusinessSettings(user)) notFound();
  const d = await db();
  return (
    <>
      <PageHeader title="Thông số kinh doanh" />
      <PageBody>
        <Card>
          <CardHeader><CardTitle>Thông số</CardTitle></CardHeader>
          <CardContent><SettingsForm s={d.settings} /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              Quy tắc chọn xe theo số khách
              <InfoTip>Báo giá từ danh mục tự chọn loại xe và số xe theo bảng này (dòng xe theo xe/chuyến, tên có “N chỗ”). Danh mục không có loại xe gợi ý → dòng giữ xe đang chọn và báo “Thiếu chỗ”. Đổi quy tắc chỉ áp dụng khi soạn / đổi số khách, không sửa báo giá đã lưu.</InfoTip>
            </CardTitle>
          </CardHeader>
          <CardContent className="max-w-xl"><VehicleRulesForm rules={d.settings.vehicleRules} /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Bậc thưởng KPI theo doanh thu tháng<InfoTip>Doanh thu = tổng giá bán các booking chốt trong tháng. Điều kiện: khách completed tour, không major complaint, công nợ thu đủ, markup không âm.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead className="px-6">Mức</TableHead><TableHead className="text-right">Doanh thu từ</TableHead><TableHead className="pr-6 text-right">Thưởng</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {d.kpiTiers.map((t) => (
                  <TableRow key={t.name}>
                    <TableCell className="px-6">{t.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(t.minRevenue)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{t.bonusPercent ? `${t.bonusPercent}% doanh thu` : money(t.bonus)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
