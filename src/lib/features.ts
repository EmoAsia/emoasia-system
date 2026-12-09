import type { Settings } from "./domain/types";

/**
 * Feature flags (lưu trong app.setting → Quản trị › Tính năng).
 * quotes: Báo giá & chương trình trong app (D2–D4). Mặc định TẮT — sales dùng link Google Docs/Sheets ở tab Tài liệu.
 */
export const quotesEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.quotes === true;

/** settlement: Kế toán & quyết toán tour (F1–F3). Mặc định TẮT — bật khi team sẵn sàng (docs/SETTLEMENT.md). */
export const settlementEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.settlement === true;

/** chatReply: gửi tin trả lời khách qua Pancake từ app (GĐ3). Mặc định TẮT — tắt thì chỉ xem chat, trả lời trên Pancake. */
export const chatReplyEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.chatReply === true;

/** mcp: kết nối AI (Claude Desktop / Claude Code) qua /api/mcp bằng token cá nhân, chỉ đọc (docs/MCP.md). Mặc định TẮT — tắt là /api/mcp ngừng trả dữ liệu. */
export const mcpEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.mcp === true;
