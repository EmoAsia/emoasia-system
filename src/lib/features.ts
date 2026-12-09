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
 * finance: module Tài chính (docs/ACCOUNTING-BASIC.md) — sổ thu chi, quỹ, công nợ, lãi tour, báo cáo tháng, chờ chốt, chọn quỹ khi ghi tiền.
 * Mặc định TẮT — tắt thì Tài chính chỉ còn Tổng quan; ghi tiền khách / trả NCC / chốt tour vẫn dùng bình thường.
 */
export const financeEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.finance === true;
