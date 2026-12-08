-- Báo giá khớp Bảng tính giá trên sheet:
-- rounding: cách làm tròn giá báo khách (UP = làm tròn lên 10.000đ / 1 USD như trước; SHEET = làm tròn thường như sheet); trống = UP
-- deposit_percent: % cọc trên land tour riêng của báo giá (sheet 20% / 30%); trống = theo Thông số kinh doanh
-- fx_rate: tỉ giá VND / 1 đơn vị tiền của bản giá tay khi không phải USD / VND (INR)
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "rounding" TEXT;
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "deposit_percent" DECIMAL(5,2);
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "fx_rate" DECIMAL(12,4);
ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_rounding_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_rounding_chk" CHECK ("rounding" IS NULL OR "rounding" IN ('UP', 'SHEET'));
ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_deposit_percent_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_deposit_percent_chk" CHECK ("deposit_percent" IS NULL OR ("deposit_percent" >= 0 AND "deposit_percent" <= 100));
ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_currency_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_currency_chk" CHECK ("currency" IN ('USD', 'VND', 'INR'));
