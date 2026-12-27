-- Ngày cấp hộ chiếu của khách (danh sách đoàn gửi hãng bay / khách sạn cần), dạng YYYY-MM-DD như passport_expiry
ALTER TABLE "app"."traveller" ADD COLUMN IF NOT EXISTS "passport_issued" TEXT;
