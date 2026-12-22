-- Hạng sao của khách sạn / du thuyền (1–6, du thuyền Hạ Long có hạng 6*). Khác `rating` (đánh giá nội bộ 1–5).
-- Dùng để chọn khách sạn theo hạng khi tính giá tour mẫu / báo giá.
ALTER TABLE "app"."supplier" ADD COLUMN IF NOT EXISTS "star" SMALLINT;
DO $$ BEGIN
  ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_star_chk" CHECK ("star" IS NULL OR "star" BETWEEN 1 AND 6);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
