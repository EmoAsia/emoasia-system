/** Đang gõ trong ô nhập (không chạy phím tắt 1 chữ) */
export const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);

/**
 * Esc ở màn toàn màn hình có nghĩa là thu nhỏ không: hộp thoại / menu đang mở đã nhận phím này (Radix gọi preventDefault) thì không;
 * đang gõ thì lần đầu chỉ rời ô nhập, bấm lần nữa mới thu nhỏ.
 */
export function escExitsFull(e: KeyboardEvent): boolean {
  if (e.key !== "Escape" || e.defaultPrevented) return false;
  if (isTyping(e.target)) { (e.target as HTMLElement).blur(); return false; }
  return true;
}
