# Gửi email từ app (Gmail Workspace)

Thay nút Email kiểu `mailto:` (mở ứng dụng email trên máy) bằng gửi thẳng từ server, đúng địa chỉ Gmail công ty của người gửi.

## Đã làm (GĐ1)

- **Cách gửi**: Gmail API, service account có **domain-wide delegation**, chỉ quyền `https://www.googleapis.com/auth/gmail.send`.
  Server ký JWT với `sub` = email người gửi → access token → `users.messages.send` (`src/lib/email/gmail.ts`, không dùng thư viện ngoài).
  Thư nằm trong Sent của người gửi; khách / NCC trả lời về thẳng Gmail của họ.
- **Không lưu hộp thư đến**: app không đọc Gmail. Chỉ lưu thư đã gửi đi (`app.email_log`, db/0152).
- **Chỗ dùng** (cùng 1 hộp soạn `MessageComposer` — `src/components/send-message-dialog.tsx`):
  - Tin nhắn mẫu ở request / booking, gửi báo giá (`quotes/[id]/quote-send.tsx`), gửi Invoice / Receipt — có ô *Gửi tới* (điền sẵn email khách / người thanh toán), *CC*, tiêu đề → nút **Gửi email**. Ghi vào `message_log` (Hoạt động hiện người nhận) như trước, request Mới → Đã liên hệ.
  - Yêu cầu đặt dịch vụ NCC ở phiếu điều tour (`ops/ops-workflow.tsx`): sau *Tạo yêu cầu & tin nhắn* có ô người nhận / CC / tiêu đề → **Gửi email**; ghi nhật ký điều hành (`ops_log`).
  - Thư nội bộ cho team qua MCP (`send_team_email`, `src/lib/mcp/team-email.ts`): chỉ tới người dùng trong app có email công ty; `email_log.kind = TEAM` (db/0199).
- **@nhắc tên trong Internal notes** (`src/lib/data/mention-email.ts`, cả giao diện lẫn MCP `add_internal_note`; `email_log.kind = NOTICE`, db/0202): gửi ngay sau khi lưu ghi chú, không cần cron.
  Gửi từ **hộp thư chung `admin@`** (tên miền đầu trong `GMAIL_DOMAINS`, phải là tài khoản Workspace thật), tên hiện "Người viết (EmoAsia App)", Reply-To = người viết. Chỉ tới email công ty.
  Trong 10 phút đã có thư về cùng chuyến mà người nhận còn tin nhắc chưa đọc → chỉ báo trong app. Không gửi khi đăng nhập thay; không tính vào giới hạn 200 thư / người. Thông báo tự động khác sau này dùng cùng địa chỉ; thư khách / NCC vẫn từ địa chỉ người phụ trách.
- **Chân thư**: tên người gửi, tên công ty, WhatsApp + email người gửi, website (`emailFooter` — Gmail API không tự thêm chữ ký Gmail).
- **Chế độ** (`src/lib/email/config.ts`):
  - `live` — chỉ khi `VERCEL_ENV=production` **và** có `GOOGLE_SERVICE_ACCOUNT_JSON` + `GMAIL_DOMAINS`, không đặt `EMAIL_MODE=log`.
  - `log` — mọi chỗ khác (preview dùng chung DB production, local, test): không gửi gì, vẫn ghi `email_log` (status `LOGGED`) và Hoạt động ghi "(chế độ thử — không gửi)". Nút hiện "Gửi email (thử)".
- **Ai gửi được**: cờ `emailSend` (Quản trị › Tính năng) bật + email người dùng thuộc `GMAIL_DOMAINS` (ở chế độ log ai cũng thử được). Không gửi khi đang *Đăng nhập thay*. Người không gửi được (vd. tài khoản @gmail.com) → nút Email mở `mailto:` như cũ.
- **Quyền**: thư khách — như ghi tin (`canSeeTrip`); thư NCC — `canOperateBooking`. Kiểm ở server (`src/app/actions/email.ts`).
- **Chặn**: tối đa 10 địa chỉ mỗi ô, kiểm định dạng; 200 thư / người / 24 giờ.
- **Quản trị › Tích hợp › Email**: trạng thái cờ, chế độ (kèm lý do đang ở log), khoá, tên miền, số thư 7 ngày (đã gửi / chỉ log / lỗi), nút *Gửi thử cho tôi* (`kind = TEST`).
- Hàm thuần + test: `src/lib/domain/email.ts` (tách địa chỉ, chữ → HTML, MIME UTF-8, chân thư) — `tests/email.test.ts`.

## Cài đặt trên Google (Quản trị Workspace làm 1 lần)

> Trạng thái: **đã cài xong trên Production (12/2026)**, gửi thử thành công. Cờ `emailSend` do Quản trị bật khi sẵn sàng cho sales.

1. Google Cloud Console: tạo project (hoặc dùng project có sẵn) → bật **Gmail API**.
2. Tạo **service account** → tab Keys → Add key → JSON (tải file về, giữ kín).
   Báo "Service account key creation is disabled" (tổ chức mới bị chặn mặc định): cấp cho mình vai trò **Organization Policy Administrator** ở cấp tổ chức (IAM) → chuyển sang **project** → Organization Policies → lọc `key creation` → mỗi dòng đang Enforced (`iam.disableServiceAccountKeyCreation`, `iam.managed.disableServiceAccountKeyCreation`): Manage policy → Override parent's policy → Enforcement Off → tạo khoá → **bật lại** (Inherit parent's policy). Khoá đã tạo vẫn dùng được.
3. Ghi lại **Client ID** (số) của service account.
4. Google Admin (admin.google.com) → Security → Access and data control → API controls → **Manage Domain Wide Delegation** → Add new:
   Client ID ở bước 3, OAuth scope đúng 1 dòng `https://www.googleapis.com/auth/gmail.send`.
5. Vercel → Project → Settings → Environment Variables, **chỉ Production**:
   - `GOOGLE_SERVICE_ACCOUNT_JSON` = nội dung file JSON (hoặc base64 của nó) — loại Sensitive.
   - `GMAIL_DOMAINS` = tên miền Workspace (nhiều tên miền cách nhau dấu phẩy).
6. Redeploy Production → Quản trị › Tích hợp › Email: Chế độ = *Gửi thật* → *Gửi thử cho tôi*.
7. Quản trị › Tính năng: bật *Gửi email từ app*.

Tạm dừng gửi thật mà không tắt cờ: đặt `EMAIL_MODE=log` ở Production.

> Lưu ý bảo mật: khoá service account gửi được thay **mọi** địa chỉ trong tên miền (chỉ gửi, không đọc). Server chỉ gửi bằng địa chỉ của người đang đăng nhập, hoặc `admin@` cho thông báo app tự gửi; không gửi khi đăng nhập thay. Lộ khoá → xoá key trong Google Cloud ngay.

## Để sau

- AI và email: AI soạn nháp qua MCP (`draft_email`, người bấm gửi) hoặc gửi thẳng (`send_email` trong `run_action`, cần `confirm` + chỉ địa chỉ trong hồ sơ); nút "Soạn bằng AI" trong hộp soạn (Claude API). MCP hiện vẫn chặn gửi ra ngoài công ty (`src/lib/mcp/action-specs.ts`).

- Email tóm tắt mỗi sáng (cron, dùng `src/lib/today.ts`).
- Email cho thông báo quan trọng chưa đọc; link đặt lại mật khẩu.
- Đính kèm PDF invoice / chương trình (hiện gửi link `/i`, `/p`).
