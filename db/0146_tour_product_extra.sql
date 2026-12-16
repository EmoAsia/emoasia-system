-- Tour mẫu (mockup Program Studio): ngày kiểm lại giá danh mục, gợi ý thời điểm đi, nhãn tìm kiếm.
ALTER TABLE "app"."tour_product" ADD COLUMN IF NOT EXISTS "price_checked_at" TIMESTAMPTZ;
ALTER TABLE "app"."tour_product" ADD COLUMN IF NOT EXISTS "season_note" TEXT;
ALTER TABLE "app"."tour_product" ADD COLUMN IF NOT EXISTS "tags" TEXT;
