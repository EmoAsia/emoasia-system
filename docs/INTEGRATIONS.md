# Tích hợp kênh chat — Pancake

Nhận tin nhắn / comment mới từ các trang đang chạy trên Pancake (pages.fm) qua **webhook**, gọi **API Pancake** bằng token trang.
Tài liệu Pancake: <https://developer.pancake.biz> (REST `openapi/openapi.yaml`, webhook `openapi/webhook.yaml`).

## Cấu hình (Quản trị) — Cài đặt › Tích hợp

1. **Khoá mã hoá (1 lần):** biến `APP_ENCRYPTION_KEY` trên Vercel, **chỉ môi trường Production** (32 byte ngẫu nhiên, base64 —
   tạo bằng `openssl rand -base64 32`). Bản preview / local dùng chung database nhưng **không có khoá** nên không giải mã được token.
   Mất / đổi khoá → token đã lưu không dùng được nữa, phải nhập lại.
2. **Thêm trang:** tên, `page_id`, kênh, **token trang** (Pancake › Cài đặt trang › Công cụ › *Public API access token*).
   Token được mã hoá AES-256-GCM trước khi lưu; giao diện chỉ hiện 4 ký tự cuối, không xem lại được; để trống khi sửa = giữ token cũ.
3. **Kiểm tra kết nối:** gọi thử `GET /public_api/v2/pages/{page_id}/conversations` (1 phút gần nhất).
4. **URL webhook:** bấm *Tạo URL webhook* → dán vào Pancake › Cài đặt trang › Công cụ › Webhook. URL chứa mã bí mật,
   **chỉ hiện 1 lần** (database chỉ lưu bản băm SHA-256); tạo lại thì URL cũ hết hiệu lực.
   Mỗi trang bật webhook tốn thêm **1 connection slot** của gói Pancake.

Mọi thao tác ghi `audit_log` (entity `integration`), không ghi token.

## Webhook — `POST /api/integrations/pancake/<mã bí mật>`

- Pancake **không ký** sự kiện → xác thực bằng mã bí mật trong URL + **IP nguồn** `203.171.22.6` (bỏ kiểm tra IP khi chạy local không có `DATABASE_URL`).
- Chỉ **lưu sự kiện thô** vào `app.chat_event` và trả 200 ngay (Pancake tự tắt webhook nếu > 80% lỗi và ≥ 300 lỗi trong 30 phút).
  Chống trùng theo `(channel_id, dedupe_key)` — `request_id` của Pancake hoặc id tin / hội thoại.
- Sự kiện của trang chưa nối / đang tắt: trả 200 và bỏ qua. Mã sai: 404. IP lạ: 403.
- Đường dẫn `/api/integrations/*` không qua middleware đăng nhập.

## Dữ liệu (`db/0108_integrations.sql`)

- `app.integration_channel`: trang, `token_enc` (mã hoá), `token_hint`, `webhook_secret_hash`, trạng thái kiểm tra, lần cuối nhận sự kiện.
- `app.chat_event`: sự kiện webhook thô (`payload` jsonb), `processed_at` cho bước xử lý sau.

## Tiếp theo (chưa làm)

GĐ1 tạo lead từ hội thoại mới (hộp thư lead cho Sales Manager), GĐ2 xem chat trong request / booking, GĐ3 trả lời từ app.
