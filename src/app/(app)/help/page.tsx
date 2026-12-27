import Link from "next/link";
import { PageBody, PageHeader } from "@/components/page-header";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UrlTabs } from "@/components/url-tabs";
import type { Role } from "@/lib/domain/types";
import { requireUser } from "@/lib/session";
import { pickTab } from "@/lib/tabs";

export const metadata = { title: "Hướng dẫn nhanh" };

type Step = { title: string; body: React.ReactNode };
const A = ({ href, children }: { href: string; children: React.ReactNode }) => <Link href={href} className="font-medium text-primary underline-offset-4 hover:underline">{children}</Link>;

const SALES: Step[] = [
  { title: "Đầu ngày", body: <><A href="/">Dashboard</A> có số tháng của mình và danh sách <b>Khách cần liên hệ</b>. Bấm một con số để mở đúng danh sách đó. Chuông góc phải báo việc mới, số tự cập nhật.</> },
  { title: "Request", body: <>Khách nhắn Pancake: mở <A href="/leads">Pancake Leads</A>, tạo request hoặc gắn vào request đang có. Mở <A href="/requests">Requests</A> xem việc tiếp của từng khách. Liên hệ xong bấm <b>Đã follow-up</b> ngay trên dòng, app tự hẹn lần sau; khách có phản hồi thì bấm <b>Ghi</b>. Tick nhiều dòng để ghi cùng lúc, bấm sao để đưa vào tab Ưu tiên.</> },
  { title: "Báo giá", body: <>Trong request, mục <b>Itinerary &amp; Pricing</b>: tạo từ tour mẫu, bản cũ hoặc bản trống; soạn chương trình ở tab Itinerary, tick dịch vụ ở tab Pricing. Bấm <b>Gửi báo giá</b> để khoá bản đó và lấy link gửi khách. App báo khi khách mở link hoặc xác nhận.</> },
  { title: "Chốt booking", body: <>Khách đồng ý thì bấm <b>Tạo booking</b> trong request. Khách quen, đối tác không qua request: <A href="/bookings">Bookings</A> › <b>Tạo booking</b>.</> },
  { title: "Tiền khách", body: <>Booking › <b>Tài chính › Thu</b>: soạn invoice, gửi link cho khách, bấm <b>Ghi tiền về</b> khi khách trả. Khoản sales ghi chờ Kế toán xác nhận rồi mới tính vào đã thu.</> },
  { title: "Booking form · Danh sách khách · Rooming", body: <>Ba mục sales chuẩn bị trước khi giao: <b>Booking form</b> (dịch vụ), <b>Danh sách khách</b> (dán cả bảng từ Google Sheets; hộ chiếu, chuyến bay, ăn uống), <b>Rooming</b>. Bấm <b>Gửi điều hành</b> và chọn người phụ trách; hộp thoại cho biết còn thiếu gì.</> },
  { title: "Khách đổi yêu cầu", body: <>Sửa ở Booking form rồi bấm <b>Gửi cập nhật</b>: dịch vụ chưa đặt tự đổi theo, dịch vụ đã đặt được đánh dấu để điều hành xử lý với nhà cung cấp. Đổi ngày, số khách ở nút <b>Sửa</b> của booking; app báo trước những phần bị ảnh hưởng.</> },
  { title: "Khách huỷ", body: <>Booking › nút <b>⋯</b> › <b>Huỷ booking</b>: chọn lý do, nhập phí huỷ giữ lại. Điều hành nhận việc huỷ với nhà cung cấp, phần tiền phải trả lại hiện ở mục Tài chính. Huỷ nhầm thì <b>Khôi phục</b>.</> },
  { title: "Hoa hồng", body: <><A href="/reports/commission">Hoa hồng &amp; KPI</A>: tạm tính khi chốt, chốt số khi tour đã hoàn tất.</> },
];

const OPS: Step[] = [
  { title: "Nhận booking", body: <>Sales gửi điều hành thì chuông báo. <A href="/">Dashboard</A> có khối Điều hành và <b>Việc cần làm</b>; <A href="/bookings">Bookings</A> lọc sẵn bằng nút <b>Cần xử lý</b>, xem dạng <A href="/bookings?view=calendar">Calendar</A> hoặc <A href="/bookings?view=board">Board</A>.</> },
  { title: "Phiếu điều tour", body: <>Dịch vụ chia theo loại như sheet cũ. Sửa số lượng, đơn giá, tình trạng, hạn ngay trên bảng; tick nhiều dòng để đổi cùng lúc. Gửi yêu cầu cho nhà cung cấp bằng link, họ trả lời là app cập nhật.</> },
  { title: "Sales đổi sau khi gửi", body: <>Dòng ghi <b>Cần đổi</b> hoặc <b>Cần huỷ</b>: làm việc với nhà cung cấp xong bấm Đã đổi / Đã huỷ. Còn dòng này thì chưa hoàn tất tour được.</> },
  { title: "Thanh toán nhà cung cấp", body: <>Tick dịch vụ ở phiếu điều tour rồi bấm <b>Đề nghị TT</b>, hoặc mở <A href="/operations/payables">Trả nhà cung cấp</A>, bấm vào một nhà cung cấp để gộp nhiều booking rồi <b>Gửi kế toán</b>. Kế toán chi xong app tự ghi vào sổ.</> },
  { title: "Tiền guide", body: <>Booking › <b>Tài chính › Chi</b> › <b>Tạm ứng guide</b>: app điền sẵn vé và ăn. Tour về thì mở <b>Quyết toán guide</b>, nhập thực chi từng dòng, app tính số hoàn ứng hoặc trả thêm.</> },
  { title: "Hỏi khách", body: <>Sales là người liên hệ khách. Ghi ở <b>Internal notes</b>, gõ <b>@tên</b> để người đó nhận thông báo.</> },
  { title: "Kết thúc tour", body: <>Nhập đủ chi phí thực tế rồi bấm <b>Hoàn tất tour</b> ở phiếu điều tour. Sau đó ngày, số khách, giá bị khoá; muốn sửa thì mở lại và ghi lý do.</> },
];

const ACC: Step[] = [
  { title: "Tiền khách về", body: <><A href="/cash">Thu chi</A>: bấm <b>Đối chiếu</b> từng khoản sales báo, so với sao kê, chọn quỹ rồi <b>Xác nhận</b>; <b>Xử lý lần lượt</b> đi hết danh sách bằng phím Y, N. Không thấy tiền thì bấm <b>Chưa thấy tiền</b>, sales được báo. Chỉ khoản đã xác nhận mới tính vào đã thu và số dư quỹ.</> },
  { title: "Đề nghị thanh toán", body: <>Cũng ở <A href="/cash">Thu chi</A>: tick đề nghị của điều hành, lập lệnh trên ngân hàng rồi bấm <b>Đã lập lệnh</b>; ngân hàng duyệt xong bấm <b>Đã chi</b>. Từ chối phải ghi lý do.</> },
  { title: "Công nợ nhà cung cấp", body: <><A href="/operations/payables">Trả nhà cung cấp</A>: mỗi nhà cung cấp một dòng kèm tuổi nợ, quá hạn lên trước. Bấm vào dòng, tick khoản cần trả rồi <b>Ghi đã trả</b>. Thiếu hoá đơn có danh sách riêng.</> },
  { title: "Sổ và báo cáo", body: <><A href="/finance">Tài chính</A>: sổ thu chi, công nợ khách, lãi từng tour, báo cáo tháng, quỹ và danh mục thu chi.</> },
];

const KEYS: [string, string][] = [
  ["Ctrl K", "Tìm khách, booking, invoice, nhà cung cấp, trang"],
  ["T", "Ghi tiền khách về"],
  ["N", "Ghi chú nội bộ"],
  ["[", "Mở / thu menu"],
  ["]", "Mở / đóng panel phải của booking, request"],
  ["G rồi D · R · B · T", "Dashboard · Requests · Bookings · Thu chi"],
  ["G rồi P · C · L", "Requests dạng Board · Bookings dạng Calendar · Pancake Leads"],
];

const TABS = [
  { id: "sales", label: "Sales", steps: SALES },
  { id: "ops", label: "Điều hành", steps: OPS },
  { id: "acc", label: "Kế toán", steps: ACC },
] as const;
const IDS = TABS.map((t) => t.id);
const MINE: Partial<Record<Role, (typeof IDS)[number]>> = { OPERATOR: "ops", OPS_MANAGER: "ops", ACCOUNTANT: "acc" };

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab } = await searchParams;
  return (
    <>
      <PageHeader title="Hướng dẫn nhanh" />
      <PageBody>
        <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,44rem)_22rem]">
          <UrlTabs value={tab ? pickTab(tab, IDS) : MINE[user.role] ?? "sales"} first="">
            <TabsList>{TABS.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>)}</TabsList>
            {TABS.map((t) => (
              <TabsContent key={t.id} value={t.id}>
                <ol className="mt-3 divide-y rounded-lg border bg-card">
                  {t.steps.map((s) => (
                    <li key={s.title} className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[10rem_1fr]">
                      <h2 className="font-semibold">{s.title}</h2>
                      <p className="leading-relaxed">{s.body}</p>
                    </li>
                  ))}
                </ol>
              </TabsContent>
            ))}
          </UrlTabs>
          <section className="max-md:hidden">
            <h2 className="flex h-8 items-center text-sm font-semibold">Phím tắt</h2>
            <dl className="mt-3 divide-y rounded-lg border bg-card text-sm">
              {KEYS.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[8.5rem_1fr] gap-3 px-4 py-2.5">
                  <dt><kbd className="font-mono text-xs whitespace-nowrap">{k}</kbd></dt>
                  <dd className="text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </PageBody>
    </>
  );
}
