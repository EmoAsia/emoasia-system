-- Tiền tệ của booking (12/2026): giá bán (land tour VN / tour nước ngoài / vé máy bay) nhập theo tiền tệ booking.
-- USD (mặc định khi tạo mới trên giao diện) hoặc VND (bán cho khách Việt); tỷ giá = số VND / 1 USD, lưu cố định theo booking,
-- dùng quy VND cho lợi nhuận / hoa hồng / báo cáo. Booking có sẵn giữ VND (số đã nhập là VND), tỷ giá 1.
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'VND';
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "fx_rate" DECIMAL(14,2) NOT NULL DEFAULT 1;
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_currency_chk" CHECK ("currency" IN ('VND', 'USD'));
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_fx_rate_chk" CHECK ("fx_rate" > 0);
