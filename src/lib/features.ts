import type { Settings } from "./domain/types";

/**
 * Feature flags (lưu trong app.setting → Cài đặt › Thông số).
 * quotes: Báo giá & chương trình trong app (D2–D4). Mặc định TẮT — sales dùng link Google Docs/Sheets ở tab Tài liệu.
 */
export const quotesEnabled = (s: Pick<Settings, "features"> | undefined) => s?.features?.quotes === true;
