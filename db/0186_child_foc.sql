-- Giá trẻ em, em bé, khách miễn phí trong báo giá (12/2026). Chính sách: từ 10 tuổi là người lớn, 4–9 tuổi trả child_pct % giá land người lớn,
-- dưới 4 tuổi miễn phí (đếm riêng, không vào số khách). Khách miễn phí (foc) nằm trong số người lớn: vẫn tính vốn, không trả tiền.
-- child_pct trống = bản có trước khi có giá trẻ em: trẻ em trả như người lớn.
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "infants" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "foc" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "child_pct" DECIMAL(5,2);
ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_guests_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_guests_chk" CHECK ("infants" >= 0 AND "foc" >= 0 AND ("child_pct" IS NULL OR "child_pct" BETWEEN 0 AND 100));

ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "infants" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "app"."booking" DROP CONSTRAINT IF EXISTS "booking_infants_chk";
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_infants_chk" CHECK ("infants" >= 0);

-- Đoạn chính sách trẻ em mẫu nói khác giá trong báo giá (mốc 2 và 11 tuổi, "hỏi sales"). Chỉ sửa chỗ còn nguyên văn bản mẫu, không đụng bản đã gửi khách.
DO $$
DECLARE
  was TEXT := 'Children under 2 travel free (no bed, no meals). Children 2–11 sharing a bed with parents receive a reduced rate; please ask your travel consultant.';
  now_ TEXT := 'Children under 4 travel free (no bed, no meals). Children aged 4–9 sharing a bed with their parents pay a reduced rate, listed in your price when you travel with children; an extra bed is charged separately. Children aged 10 and over are charged as adults.';
BEGIN
  UPDATE "app"."content_block" SET "body_en" = now_ WHERE "kind" = 'POLICY' AND "body_en" = was;
  UPDATE "app"."tour_product_block" SET "body_en" = now_ WHERE "kind" = 'POLICY' AND "body_en" = was;
  UPDATE "app"."quote_block" b SET "body_en" = now_ FROM "app"."quote" q WHERE q."id" = b."quote_id" AND q."status" = 'DRAFT' AND b."kind" = 'POLICY' AND b."body_en" = was;
END $$;
