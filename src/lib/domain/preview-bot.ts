/**
 * Bot đọc link để tạo xem trước (WhatsApp, Facebook, Slack… tự mở link ngay khi sales dán vào chat) hoặc bot tìm kiếm —
 * không phải khách mở. Trình duyệt trong app chat (FBAN / Instagram / Zalo) của người thật không khớp mẫu này; "CUBOT" là hãng điện thoại.
 */
const PREVIEW_BOT = /(?<!cu)bot\b|crawler|spider|facebookexternalhit|facebookcatalog|meta-external|^whatsapp\/|skypeuripreview|googleimageproxy|google-inspectiontool|bingpreview|embedly/i;
export const isLinkPreviewBot = (userAgent: string | null | undefined) => PREVIEW_BOT.test(userAgent ?? "");
