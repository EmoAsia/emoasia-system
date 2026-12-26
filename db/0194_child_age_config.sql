-- Mốc tuổi trẻ em / em bé và % vé máy bay trẻ em là cấu hình ở Thông số kinh doanh (12/2026). 4 / 10 / 100% chỉ là giá trị ban đầu.
-- Báo giá và booking giữ mốc lúc tạo: đổi cấu hình không đổi giá hay chữ trên bản đã có.
UPDATE "app"."setting" SET "value" = jsonb_build_object('childFrom', 4, 'adultFrom', 10, 'childAirPct', 100) || "value" WHERE "id" = 1;

ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "child_from" INTEGER;
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "adult_from" INTEGER;
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "child_air_pct" DECIMAL(5,2);
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "child_from" INTEGER;
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "adult_from" INTEGER;

-- Bản có trước khi có cấu hình: đúng mốc đã dùng lúc đó
UPDATE "app"."quote" SET "child_from" = 4, "adult_from" = 10, "child_air_pct" = 100 WHERE "child_from" IS NULL;
UPDATE "app"."booking" SET "child_from" = 4, "adult_from" = 10 WHERE "child_from" IS NULL;

ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_ages_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_ages_chk" CHECK ("child_from" > 0 AND "adult_from" > "child_from" AND "child_air_pct" BETWEEN 0 AND 100);
ALTER TABLE "app"."booking" DROP CONSTRAINT IF EXISTS "booking_ages_chk";
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_ages_chk" CHECK ("child_from" > 0 AND "adult_from" > "child_from");

-- Mọi đường tạo (form, import, MCP, bản app cũ) đi qua đây: không gửi mốc thì lấy cấu hình hiện tại;
-- báo giá tạo trong booking lấy mốc của booking.
CREATE OR REPLACE FUNCTION "app"."stamp_child_ages"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cfg JSONB := coalesce((SELECT "value" FROM "app"."setting" WHERE "id" = 1), '{}'::jsonb);
  b_child INTEGER;
  b_adult INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'quote' THEN
    IF NEW."booking_id" IS NOT NULL THEN
      SELECT "child_from", "adult_from" INTO b_child, b_adult FROM "app"."booking" WHERE "id" = NEW."booking_id";
    END IF;
    NEW."child_air_pct" := coalesce(NEW."child_air_pct", (cfg->>'childAirPct')::numeric, 100);
  END IF;
  NEW."child_from" := coalesce(NEW."child_from", b_child, (cfg->>'childFrom')::int, 4);
  NEW."adult_from" := coalesce(NEW."adult_from", b_adult, (cfg->>'adultFrom')::int, 10);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "quote_child_ages" ON "app"."quote";
CREATE TRIGGER "quote_child_ages" BEFORE INSERT ON "app"."quote" FOR EACH ROW EXECUTE FUNCTION "app"."stamp_child_ages"();
DROP TRIGGER IF EXISTS "booking_child_ages" ON "app"."booking";
CREATE TRIGGER "booking_child_ages" BEFORE INSERT ON "app"."booking" FOR EACH ROW EXECUTE FUNCTION "app"."stamp_child_ages"();

-- Đoạn chính sách trẻ em mẫu dùng biến mốc tuổi (điền theo mốc của từng báo giá). Chỉ sửa chỗ còn nguyên văn bản mẫu, không đụng bản đã gửi khách.
DO $$
DECLARE
  was TEXT := 'Children under 4 travel free (no bed, no meals). Children aged 4–9 sharing a bed with their parents pay a reduced rate, listed in your price when you travel with children; an extra bed is charged separately. Children aged 10 and over are charged as adults.';
  now_ TEXT := 'Children under {{child_from}} travel free (no bed, no meals). Children aged {{child_from}}–{{child_to}} sharing a bed with their parents pay a reduced rate, listed in your price when you travel with children; an extra bed is charged separately. Children aged {{adult_from}} and over are charged as adults.';
BEGIN
  UPDATE "app"."content_block" SET "body_en" = now_ WHERE "kind" = 'POLICY' AND "body_en" = was;
  UPDATE "app"."tour_product_block" SET "body_en" = now_ WHERE "kind" = 'POLICY' AND "body_en" = was;
  UPDATE "app"."quote_block" b SET "body_en" = now_ FROM "app"."quote" q WHERE q."id" = b."quote_id" AND q."status" = 'DRAFT' AND b."kind" = 'POLICY' AND b."body_en" = was;
END $$;
