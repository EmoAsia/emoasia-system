/** Dấu hiệu "hết phiên" gửi về trình duyệt khi bấm Lưu: middleware trả làm nội dung lỗi, `requireUser` gắn vào `digest` */
export const SESSION_EXPIRED = "EMO_SESSION_EXPIRED";

/** Action gọi lúc phiên đã hết: báo tại form (`actionErrorText`) thay vì chuyển sang /login làm mất chữ đang nhập */
export class SessionExpiredError extends Error {
  digest = SESSION_EXPIRED;
  constructor() {
    super(SESSION_EXPIRED);
  }
}
