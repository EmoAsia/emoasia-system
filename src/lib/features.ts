import type { Settings } from "./domain/types";

/**
 * Feature flags (lưu trong app.setting → Quản trị › Tính năng).
 * quotes: Báo giá & chương trình trong app (D2–D4). Mặc định TẮT — sales dùng link Google Docs/Sheets ở tab Tài liệu.
 */
export const quotesEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.quotes === true;


/** chatReply: gửi tin trả lời khách qua Pancake từ app (GĐ3). Mặc định TẮT — tắt thì chỉ xem chat, trả lời trên Pancake. */
export const chatReplyEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.chatReply === true;

/** mcp: kết nối AI (Claude Desktop / Claude Code) qua /api/mcp bằng token cá nhân, chỉ đọc (docs/MCP.md). Mặc định TẮT — tắt là /api/mcp ngừng trả dữ liệu. */
export const mcpEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.mcp === true;

/**
 * finance: module Tài chính (docs/ACCOUNTING-BASIC.md) — sổ thu chi, quỹ, công nợ, lãi tour, báo cáo tháng, chọn quỹ khi ghi tiền.
 * Mặc định TẮT — tắt thì Tài chính chỉ còn Tổng quan; ghi tiền khách / trả NCC / hoàn tất tour vẫn dùng bình thường.
 */
export const financeEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.finance === true;

/**
 * releaseMenu: menu gọn theo phạm vi release (D26) — người không phải Quản trị chỉ thấy
 * Hôm nay · Thông báo · Leads · Requests · Bookings · Thu chi (Kế toán / Quản lý) · Trả NCC (điều hành) · Nhân sự.
 * Màn khác vẫn mở được bằng địa chỉ. Mặc định TẮT.
 */
export const releaseMenuEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.releaseMenu === true;

/**
 * emailSend: gửi email từ app qua Gmail Workspace (docs/EMAIL.md) — tin khách, báo giá, invoice, yêu cầu NCC.
 * Mặc định TẮT — tắt thì nút Email mở ứng dụng email của người dùng (mailto) như trước.
 */
export const emailSendEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.emailSend === true;

/**
 * passportScan: nút Đọc hộ chiếu ở Danh sách khách (docs/PASSPORT.md) — gửi ảnh hộ chiếu sang Claude API để đọc, app không lưu ảnh.
 * Mặc định TẮT.
 */
export const passportScanEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.passportScan === true;

/** tasks: module Công việc (docs/TASKS.md) — REST /api/v1/tasks và tool MCP list_tasks… Mặc định TẮT. */
export const tasksEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.tasks === true;

/**
 * aiAssist: nút Dùng AI (Claude API, prompt cố định trong code, người dùng không gõ prompt) — form tạo request ở Pancake chat
 * (điền ô còn trống + chọn tour mẫu khớp rõ) và màn soạn báo giá, tab Chương trình / Tính giá (ghép chương trình từ tour mẫu).
 * Mặc định TẮT.
 */
export const aiAssistEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.aiAssist === true;

/**
 * aiQuote: nút báo giá trọn chuỗi bằng AI (Tạo và báo giá bằng AI ở Pancake Leads, Báo giá bằng AI ở request) — tốn nhiều hơn các nút AI khác
 * nên bật / tắt riêng. Cần bật cả aiAssist. Mặc định TẮT; kết quả các lần đã chạy vẫn xem được.
 */
export const aiQuoteEnabled = (s: Pick<Settings, "features"> | undefined) => aiAssistEnabled(s) && s?.features?.aiQuote === true;
