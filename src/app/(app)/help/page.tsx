import Link from "next/link";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Hướng dẫn" };

type Step = { title: string; body: React.ReactNode };

const SALES: Step[] = [
  { title: "Đăng nhập", body: <>Vào <b>tms.emoasiatravel.com</b>, bấm <b>Đăng nhập bằng Google</b> (email công ty) hoặc dùng email + mật khẩu quản trị cấp. Lần đầu dùng mật khẩu tạm sẽ phải đổi mật khẩu.</> },
  { title: "Mỗi sáng mở trang Hôm nay", body: <>Trang <Link href="/" className="underline">Hôm nay</Link> gom việc cần làm: request mới, follow-up đến hạn, khách cần thu cọc, booking chưa gửi điều hành. Làm từ trên xuống (Gấp → Trong hôm nay → Sắp tới).</> },
  { title: "Nhận và chăm sóc request", body: <>Request mới vào <Link href="/requests" className="underline">Requests</Link> (xem dạng List hoặc <Link href="/requests?view=board" className="underline">Board</Link>). Liên hệ khách xong bấm <b>Đã follow-up</b> ngay trên dòng (hoặc tick nhiều dòng), app tự hẹn lần sau theo ngày đến; có phản hồi thì bấm <b>Ghi</b>. Bấm vào ngày hẹn để dời. Gửi báo giá xong, app tự hẹn follow-up sau 3 ngày.</> },
  { title: "Itinerary & Pricing", body: <>Trong chuyến đi, tab <b>Itinerary &amp; Pricing</b> có 2 phần: Itinerary (lịch trình, nội dung gửi khách) và Pricing (tính giá). Soạn giá theo danh mục hoặc giá tay, gửi link chương trình cho khách. App báo khi khách mở hoặc xác nhận.</> },
  { title: "Chốt booking", body: <>Khách đồng ý → bấm <b>Chuyển thành booking</b> (hoặc chốt từ báo giá). Khách quen / B2B không có request: vào <Link href="/bookings" className="underline">Bookings</Link> → <b>Tạo booking</b>, chọn nguồn.</> },
  { title: "Thu tiền & invoice", body: <>Tab <b>Thanh toán</b>: ghi cọc / thanh toán khi nhận tiền. Gửi invoice cho khách bằng <b>Invoice</b> → tạo link → gửi WhatsApp / email.</> },
  { title: "Danh sách khách", body: <>Khách cọc xong → xin thông tin đoàn, nhập ở tab <b>Danh sách khách</b>: họ tên như hộ chiếu, ngày sinh, số + hạn hộ chiếu (còn ≥ 6 tháng từ ngày đến), visa từng khách, ăn uống / dị ứng, lưu ý khác. <b>Chuyến bay</b> nhập từng chuyến đúng như vé (mã chuyến, sân bay, ngày giờ địa phương; mặc định cả đoàn) — app kiểm tra mã / giờ và cảnh báo khi lệch ngày tour. Xếp phòng ở tab <b>Rooming</b>. Thiếu gì trang Hôm nay sẽ nhắc khi còn ≤ 30 ngày.</> },
  { title: "Booking form", body: <>Mục <b>Booking form</b> của booking là việc của sales trước khi bàn giao: <b>Dịch vụ</b> · <b>Danh sách khách</b> · <b>Rooming</b>, kèm nút <b>Gửi điều hành</b> (hiện các mục còn thiếu). Tab Dịch vụ: ghi điều hành cần đặt gì — khách sạn + số phòng / hạng phòng, xe / tour riêng (loại xe, có guide), tour ghép (điểm đón / trả), vé cần lưu ý. Điều hành điền nhà cung cấp, giá, tình trạng. Dòng điều hành đã gửi NCC thì nhắn ở Operation notes để đổi.</> },
  { title: "Gửi điều hành", body: <>Bấm <b>Gửi điều hành</b>, chọn 1 người team Ops phụ trách; hộp thoại hiện thông tin bàn giao còn thiếu (vẫn gửi được). Sau khi gửi, <b>code và giá bán bị khoá</b> (nhờ Quản lý sửa); ngày, số khách, liên hệ, danh sách khách vẫn sửa được và điều hành tự nhận thông báo. Huỷ booking cũng báo điều hành để huỷ dịch vụ với NCC.</> },
  { title: "Phối hợp với điều hành", body: <>Điều hành không liên hệ khách: khách đổi gì thì sales ghi vào <b>Operation notes</b> ở Phiếu điều tour (điều hành được báo). App báo sales khi NCC hết chỗ / chờ chỗ và khi đã đặt xong toàn bộ dịch vụ → sales gửi <b>xác nhận cuối</b> cho khách rồi đánh dấu ở checklist.</> },
  { title: "Nhắn đồng nghiệp", body: <>Ở <b>Internal notes</b> cuối mỗi tab của request / booking, gõ <b>@tên</b> để nhắc đồng nghiệp — người đó nhận thông báo.</> },
  { title: "Hoa hồng", body: <>Xem tại <Link href="/reports/commission" className="underline">Hoa hồng &amp; KPI</Link>: tạm tính khi chốt, chốt khi khách hoàn tất tour và thu đủ tiền.</> },
];

const OPS: Step[] = [
  { title: "Nhận booking", body: <>Sales gửi điều hành và chọn bạn → bạn nhận thông báo. Danh sách ở <Link href="/bookings" className="underline">Bookings</Link>, lọc Của tôi; mở booking → <b>Phiếu điều tour</b>.</> },
  { title: "Phiếu điều tour", body: <>Thêm dịch vụ (khách sạn, xe, guide, vé…) theo <b>Chương trình đã chốt</b>, gửi yêu cầu cho NCC, cập nhật trạng thái xác nhận, nhập <b>ngày cut-off</b>. Danh sách khách, chuyến bay, visa do sales nhập ở tab <b>Danh sách khách</b>; dịch vụ cần đặt sales ghi ở <b>Booking form › Dịch vụ</b> (hiện luôn trong phiếu) — bạn cũng sửa được, sales được báo. Trang Hôm nay nhắc <b>đón / tiễn bay</b> hôm nay và ngày mai.</> },
  { title: "Khi có thay đổi", body: <>Sales sửa ngày / số khách / danh sách khách, gửi chương trình mới, huỷ booking → bạn nhận thông báo và dòng trong Operation notes. Cần hỏi khách thì nhờ sales (gõ <b>@tên</b> ở Activity log) — điều hành không liên hệ khách trực tiếp.</> },
  { title: "Theo dõi", body: <><Link href="/bookings" className="underline">Bookings</Link> (Cần xử lý: chưa giao điều hành, quá cut-off…), dạng <Link href="/bookings?view=calendar" className="underline">Calendar</Link> và <Link href="/bookings?view=board" className="underline">Board</Link>.</> },
  { title: "Kết thúc tour", body: <>Nhập đủ chi phí thực tế, trả NCC → điều hành phụ trách (hoặc Ops Manager / Quản lý) bấm <b>Hoàn tất tour</b> ở Phiếu điều tour; mở lại: cùng những người đó, ghi lý do.</> },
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
