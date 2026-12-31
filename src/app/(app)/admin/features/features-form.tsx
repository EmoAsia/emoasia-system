"use client";

import { saveFeatures } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import type { Settings } from "@/lib/domain/types";

/** Bật / tắt tính năng (feature flag) — chỉ Quản trị */
export function FeaturesForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveFeatures} submitLabel="Lưu tính năng" successMessage="Đã lưu tính năng" className="max-w-3xl">
      {() => (
        <>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureQuotes" className="mt-1" defaultChecked={s.features?.quotes === true} />
            <span>
              <b>Báo giá & chương trình trong app</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Tắt: ẩn soạn báo giá, link chương trình cho khách, khách xác nhận online — sales dùng link Google Docs/Sheets ở tab Tài liệu. Dữ liệu báo giá cũ (nếu có) vẫn giữ.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureFinance" className="mt-1" defaultChecked={s.features?.finance === true} />
            <span>
              <b>Tài chính: thu chi, quỹ, báo cáo</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: Quản lý › Tài chính có Thu chi, Công nợ, Lãi tour, Báo cáo tháng, Quỹ & danh mục; chọn quỹ khi ghi tiền. Tắt: chỉ còn Tổng quan — ghi tiền khách, trả NCC, chốt tour vẫn dùng được, dữ liệu giữ nguyên.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureReleaseMenu" className="mt-1" defaultChecked={s.features?.releaseMenu === true} />
            <span>
              <b>Menu gọn theo phạm vi release</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: người không phải Quản trị chỉ thấy Dashboard · Pancake Leads · Requests · Bookings, thêm Thu chi (Kế toán / Quản lý), Trả nhà cung cấp (điều hành) và Nhân sự. Màn khác vẫn mở được bằng địa chỉ. Quản trị luôn thấy đủ menu.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureChatReply" className="mt-1" defaultChecked={s.features?.chatReply === true} />
            <span>
              <b>Gửi tin trả lời khách qua Pancake từ app</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: sales / quản lý trả lời khách ngay trong app (Pancake Leads, mục Chat của chuyến đi). Tắt: nút gửi bị khoá — trả lời trên Pancake; xem chat, tạo request, gắn, bỏ qua vẫn dùng được.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureEmailSend" className="mt-1" defaultChecked={s.features?.emailSend === true} />
            <span>
              <b>Gửi email từ app (Gmail Workspace)</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: tin khách, báo giá, invoice và yêu cầu đặt dịch vụ NCC gửi thẳng từ app bằng địa chỉ Gmail công ty của người gửi; khách trả lời về Gmail của họ. Người được @nhắc tên trong Internal notes nhận email từ admin@. Preview / local chỉ ghi lại, không gửi. Cấu hình ở Quản trị › Tích hợp. Tắt: nút Email mở ứng dụng email trên máy như trước.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featurePassportScan" className="mt-1" defaultChecked={s.features?.passportScan === true} />
            <span>
              <b>Đọc hộ chiếu, vé máy bay bằng AI</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: Danh sách khách của booking có nút Đọc hộ chiếu và Đọc vé (chuyến bay). Ảnh / PDF (tải lên hoặc từ thư mục Drive theo code tour) được gửi sang Claude API (Anthropic) để đọc; app không lưu ảnh. Cấu hình ở Quản trị › Tích hợp.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureTasks" className="mt-1" defaultChecked={s.features?.tasks === true} />
            <span>
              <b>Công việc</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: menu Công việc để Điều hành và Sales thêm, giao, tick việc; việc của booking hiện ở panel phải. Mở cả API (/api/v1/tasks) và kết nối AI: API dùng token ở trang Kết nối AI, cần bật cả Kết nối AI qua MCP.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureAiAssist" className="mt-1" defaultChecked={s.features?.aiAssist === true} />
            <span>
              <b>Dùng AI ở Pancake chat và báo giá</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: nút AI tạo request ở form tạo request của Pancake chat (điền ô còn trống, chọn tour mẫu khi khớp rõ; đoạn chat đã che email, số điện thoại, số hộ chiếu); AI soạn tin ở ô trả lời khách (viết nháp, sales tự gửi) và ở màn soạn báo giá: AI lên chương trình (tab Chương trình, ghép từ tour mẫu theo yêu cầu khách) · AI tính giá (tab Tính giá, gợi ý dịch vụ trong danh mục; giá vẫn tính từ danh mục). Dữ liệu gửi sang Claude API (Anthropic); người dùng xem lại, có Hoàn tác. Cấu hình ở Quản trị › Tích hợp.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureAiQuote" className="mt-1" defaultChecked={s.features?.aiQuote === true} />
            <span>
              <b>Báo giá trọn chuỗi bằng AI</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: nút Tạo và báo giá bằng AI ở Pancake Leads (đọc chat, tạo request, lên chương trình, tính giá, soạn tin nháp) và nút Báo giá bằng AI ở request chưa có báo giá. Cần bật cả Dùng AI ở Pancake chat và báo giá, và Báo giá &amp; chương trình. Khoảng 0,25 USD mỗi lần, tối đa 40 lần / người / 24 giờ. Không gửi gì cho khách. Tắt: ẩn nút, báo giá đã làm vẫn giữ.
              </span>
            </span>
          </label>
          <label className="col-span-full flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" name="featureMcp" className="mt-1" defaultChecked={s.features?.mcp === true} />
            <span>
              <b>Kết nối AI qua MCP (Claude / ChatGPT)</b> (feature flag)
              <span className="block text-xs text-muted-foreground">
                Bật: người dùng có vai trò được Đọc tự kết nối Claude / ChatGPT (connector tùy chỉnh, đăng nhập app rồi bấm Cho phép), hoặc dùng token Quản trị cấp (trang Kết nối AI); AI làm việc thay người đó, theo đúng quyền của người đó trong app và ô Đọc / Ghi của vai trò (bảng bên dưới). Dữ liệu được hỏi sẽ gửi sang nhà cung cấp AI. Tắt: /api/mcp ngừng trả dữ liệu, token / kết nối giữ nguyên.
              </span>
            </span>
          </label>
        </>
      )}
    </InlineActionForm>
  );
}
