-- Sinh nhật trong ngày tour (docs/BOOKING.md): ngày sinh nhật (YYYY-MM-DD) điều hành đã chuẩn bị xong.
-- Lưu ngày chứ không lưu có / không: đổi ngày tour hoặc sửa ngày sinh làm sinh nhật rơi ngày khác thì tự nhắc lại.
ALTER TABLE "app"."traveller" ADD COLUMN IF NOT EXISTS "birthday_done" TEXT;
