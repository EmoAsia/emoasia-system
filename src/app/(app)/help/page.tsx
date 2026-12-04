import Link from "next/link";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Hướng dẫn" };

type Step = { title: string; body: React.ReactNode };

const SALES: Step[] = [
  { title: "Đăng nhập", body: <>Vào <b>tms.emoasiatravel.com</b>, bấm <b>Đăng nhập bằng Google</b> (email công ty) hoặc dùng email + mật khẩu quản trị cấp. Lần đầu dùng mật khẩu tạm sẽ phải đổi mật khẩu.</> },
  { title: "Mỗi sáng mở trang Hôm nay", body: <>Trang <Link href="/" className="underline">Hôm nay</Link> gom việc cần làm: request mới, follow-up đến hạn, khách cần thu cọc, booking chưa gửi điều hành. Làm từ trên xuống (Gấp → Trong hôm nay → Sắp tới).</> },
  { title: "Nhận và chăm sóc request", body: <>Request mới vào <Link href="/requests" className="underline">Requests</Link> / <Link href="/pipeline" className="underline">Pipeline</Link>. Mở request → tab <b>Follow-up</b>: ghi lại sau mỗi lần liên hệ (feedback của khách + ngày hẹn lần sau). Gửi báo giá xong, app tự hẹn follow-up sau 3 ngày.</> },
  { title: "Chương trình & báo giá", body: <>Trong chuyến đi, tab <b>Chương trình &amp; báo giá</b>: soạn giá theo danh mục hoặc giá tay, gửi link chương trình cho khách. App báo khi khách mở hoặc xác nhận.</> },
  { title: "Chốt booking", body: <>Khách đồng ý → bấm <b>Chuyển thành booking</b> (hoặc chốt từ báo giá). Khách quen / B2B không có request: vào <Link href="/bookings" className="underline">Bookings</Link> → <b>Tạo booking</b>, chọn nguồn.</> },
  { title: "Thu tiền & invoice", body: <>Tab <b>Thanh toán</b>: ghi cọc / thanh toán khi nhận tiền. Gửi invoice cho khách bằng <b>Invoice</b> → tạo link → gửi WhatsApp / email.</> },
  { title: "Gửi điều hành", body: <>Nhận cọc và đủ thông tin đoàn → bấm <b>Gửi điều hành</b>, chọn 1 người team Ops phụ trách. Sau khi gửi, code và giá bán bị khoá; sửa thông tin khác (ngày, số khách…) thì điều hành tự nhận thông báo.</> },
  { title: "Nhắn đồng nghiệp", body: <>Ở khung <b>Hoạt động</b> của chuyến đi, gõ <b>@tên</b> để nhắc đồng nghiệp — người đó nhận thông báo.</> },
  { title: "Hoa hồng", body: <>Xem tại <Link href="/reports/commission" className="underline">Hoa hồng &amp; KPI</Link>: tạm tính khi chốt, chốt khi khách hoàn tất tour và thu đủ tiền.</> },
];

const OPS: Step[] = [
  { title: "Nhận booking", body: <>Sales gửi điều hành và chọn bạn → bạn nhận thông báo. Danh sách ở <Link href="/operations" className="underline">Phiếu điều tour</Link>.</> },
  { title: "Phiếu điều tour", body: <>Thêm dịch vụ (khách sạn, xe, guide, vé…), gửi yêu cầu cho NCC, cập nhật trạng thái xác nhận, nhập <b>ngày cut-off</b> và <b>Lưu ý khác</b> (hiện ở Bookings và Lịch tour).</> },
  { title: "Theo dõi", body: <><Link href="/operations/board" className="underline">Điều hành hôm nay</Link> và <Link href="/operations/calendar" className="underline">Lịch tour</Link>; trang Hôm nay nhắc giữ chỗ / hạn cọc NCC, cut-off, dịch vụ chưa xác nhận.</> },
  { title: "Kết thúc tour", body: <>Nhập đủ chi phí thực tế → <b>Điều xong</b>; khi bật Kế toán thì lập quyết toán và gửi kế toán duyệt.</> },
];

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-4">
      {steps.map((s, i) => (
        <li key={s.title} className="flex gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{i + 1}</span>
          <div className="min-w-0">
            <div className="font-medium">{s.title}</div>
            <p className="text-sm text-muted-foreground">{s.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default async function HelpPage() {
  await requireUser();
  return (
    <>
      <PageHeader title="Hướng dẫn nhanh" />
      <PageBody>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Sales</CardTitle>
              <CardDescription>Từ request đến booking và gửi điều hành</CardDescription>
            </CardHeader>
            <CardContent><Steps steps={SALES} /></CardContent>
          </Card>
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>Điều hành (team Ops)</CardTitle>
              <CardDescription>Từ khi nhận booking đến khi tour kết thúc</CardDescription>
            </CardHeader>
            <CardContent><Steps steps={OPS} /></CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );
}
