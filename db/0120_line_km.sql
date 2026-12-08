-- Xe tính theo km: số km của dòng báo giá / tour mẫu (sản phẩm có km định mức, giá = km × đơn giá/km).
-- Sales sửa km (đi thêm ngày "+200 km", chạy đêm +30 km…) → giá vốn đổi theo tỉ lệ. NULL = không theo km / theo km định mức.
ALTER TABLE "app"."quote_line" ADD COLUMN IF NOT EXISTS "km" DECIMAL(8,1);
ALTER TABLE "app"."tour_product_line" ADD COLUMN IF NOT EXISTS "km" DECIMAL(8,1);
ALTER TABLE "app"."quote_line" DROP CONSTRAINT IF EXISTS "quote_line_km_chk";
ALTER TABLE "app"."quote_line" ADD CONSTRAINT "quote_line_km_chk" CHECK ("km" IS NULL OR "km" > 0);
ALTER TABLE "app"."tour_product_line" DROP CONSTRAINT IF EXISTS "tour_product_line_km_chk";
ALTER TABLE "app"."tour_product_line" ADD CONSTRAINT "tour_product_line_km_chk" CHECK ("km" IS NULL OR "km" > 0);
