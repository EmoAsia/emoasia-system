import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import { db } from "@/lib/data/repo";
import { canManageBusinessSettings } from "@/lib/rbac";
import { requireUser } from "@/lib/session";
import { pickTab } from "@/lib/tabs";
import { todayISO } from "@/lib/domain/dates";
import { CityList } from "./city-list";
import { ContractSettingsForm } from "./contract-settings";
import { HolidayList } from "./holiday-list";
import { HrRulesForm } from "./hr-settings";
import { CompanySettingsForm, ListSettingsForm, PricingSettingsForm } from "./settings-forms";
import { PaymentFeesForm } from "./payment-fees-form";
import { VehicleRulesForm } from "./vehicle-rules-form";

export const metadata = { title: "Thông số kinh doanh" };

const TABS = ["pricing", "company", "hr", "lists"] as const;

/**
 * Quản lý › Thông số kinh doanh (Quản trị + Quản lý), chia tab: Giá & báo giá (+ quy tắc chọn xe) · Công ty & invoice · Nhân sự (thứ 7, phép năm, trả lương, thử việc, hợp đồng, ngày lễ) · Danh mục chọn.
 * Bậc thưởng KPI ở Hoa hồng & KPI; việc hệ thống (người dùng, tính năng, tích hợp, import) ở nhóm Quản trị (/admin/*).
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  if (!canManageBusinessSettings(user)) notFound();
  const d = await db();
  const tab = pickTab((await searchParams).tab, TABS);
  return (
    <>
      <PageHeader title="Thông số kinh doanh" info={<>Bậc thưởng KPI sửa ở <Link href="/reports/commission" className="underline">Hoa hồng & KPI</Link>.</>} />
      <PageBody>
        <UrlTabs value={tab} first={TABS[0]}>
          <TabsList>
            <TabsTrigger value="pricing">Giá & báo giá</TabsTrigger>
            <TabsTrigger value="company">Công ty & invoice</TabsTrigger>
            <TabsTrigger value="hr">Nhân sự</TabsTrigger>
            <TabsTrigger value="lists">Danh mục chọn</TabsTrigger>
          </TabsList>
          <TabsContent value="pricing" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Giá & margin<InfoTip>Dùng khi báo giá, cảnh báo margin, gợi ý cọc</InfoTip></CardTitle></CardHeader>
              <CardContent><PricingSettingsForm s={d.settings} /></CardContent>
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
          </TabsContent>
          <TabsContent value="company" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Phí thanh toán<InfoTip>Khách trả thêm để bù phí cổng thanh toán, hiện thành dòng Payment fee trên invoice. Để trống = không thu. Khoản này không tính vào giá bán và KPI; phí ngân hàng vẫn ghi vào chi phí tour.</InfoTip></CardTitle></CardHeader>
              <CardContent className="max-w-xl"><PaymentFeesForm s={{ paymentMethods: d.settings.paymentMethods, paymentFees: d.settings.paymentFees, invoiceFeeMethod: d.settings.invoiceFeeMethod }} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Thông tin công ty & invoice<InfoTip>Hiện trên chương trình gửi khách và invoice</InfoTip></CardTitle></CardHeader>
              <CardContent><CompanySettingsForm s={d.settings} /></CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="hr" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Lịch làm việc, phép năm, trả lương</CardTitle></CardHeader>
              <CardContent><HrRulesForm s={d.settings.hr ?? {}} month={todayISO().slice(0, 7)} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Hợp đồng lao động<InfoTip>Tự điền vào hợp đồng nhân viên. Lời văn sửa ở Mẫu nội dung › Hợp đồng.</InfoTip></CardTitle></CardHeader>
              <CardContent><ContractSettingsForm s={d.settings.contract ?? {}} company={{ name: d.settings.companyName, address: d.settings.companyAddress, phone: d.settings.companyPhone }} /></CardContent>
            </Card>
            <HolidayList edit />
          </TabsContent>
          <TabsContent value="lists" className="space-y-4">
            <CityList />
            <Card>
              <CardHeader><CardTitle>Danh mục chọn<InfoTip>Các lựa chọn trong form request / thanh toán</InfoTip></CardTitle></CardHeader>
              <CardContent><ListSettingsForm s={d.settings} /></CardContent>
            </Card>
          </TabsContent>
        </UrlTabs>
      </PageBody>
    </>
  );
}
