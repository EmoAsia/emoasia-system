import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/**
 * React 19 xoá trắng form sau mỗi lần gửi kiểu `<form action={…}>`: server báo lỗi là mất hết ô đã nhập, bấm lưu lại thì ghi thiếu.
 * Form nhập liệu dùng `onSubmit={keepValues(action)}` (action-dialog.tsx).
 */
it("form nhập liệu không dùng action= (giữ ô đã nhập khi báo lỗi)", () => {
  // Đăng nhập / đổi mật khẩu: chạy được khi trang chưa nạp xong JS, xoá ô mật khẩu là đúng. Còn lại chỉ có nút bấm, không ô nhập
  const allowed = ["login/password-form.tsx", "login/page.tsx", "change-password/form.tsx", "impersonation-banner.tsx", "oauth/authorize/page.tsx"];
  const src = path.join(__dirname, "../src");
  const hits = (fs.readdirSync(src, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".tsx") && !allowed.some((a) => f.replace(/\\/g, "/").endsWith(a)))
    .filter((f) => /<form[^>]*\saction=\{/.test(fs.readFileSync(path.join(src, f), "utf8")));
  expect(hits).toEqual([]);
});
