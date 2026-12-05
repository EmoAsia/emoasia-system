-- Tour đi nhiều miền: regions (mảng) thay cho region (1 miền). Cột region cũ giữ nguyên, không dùng nữa.
ALTER TABLE "app"."tour_product" ADD COLUMN "regions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "app"."tour_product" SET "regions" = ARRAY["region"] WHERE "region" IS NOT NULL AND "regions" = ARRAY[]::TEXT[];
