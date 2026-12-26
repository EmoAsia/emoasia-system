-- Tên gửi khách (nick name): dùng ở mọi chỗ khách thấy; trống = dùng họ tên
ALTER TABLE "app"."app_user" ADD COLUMN IF NOT EXISTS "nickname" text;
