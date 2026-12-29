-- Kênh bán (B2C / B2B / OTA) của request, booking, tour mẫu + đối tác (hồ sơ khách là đại lý)
ALTER TABLE "app"."customer" ADD COLUMN IF NOT EXISTS "agency" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "channel" TEXT NOT NULL DEFAULT 'B2C';
ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "partner_id" UUID REFERENCES "app"."customer"("id");
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "channel" TEXT NOT NULL DEFAULT 'B2C';
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "partner_id" UUID REFERENCES "app"."customer"("id");
ALTER TABLE "app"."tour_product" ADD COLUMN IF NOT EXISTS "channels" TEXT[] NOT NULL DEFAULT ARRAY['B2C']::TEXT[];

ALTER TABLE "app"."request" DROP CONSTRAINT IF EXISTS "request_channel_check";
ALTER TABLE "app"."request" ADD CONSTRAINT "request_channel_check" CHECK ("channel" IN ('B2C', 'B2B', 'OTA'));
ALTER TABLE "app"."booking" DROP CONSTRAINT IF EXISTS "booking_channel_check";
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_channel_check" CHECK ("channel" IN ('B2C', 'B2B', 'OTA'));
ALTER TABLE "app"."tour_product" DROP CONSTRAINT IF EXISTS "tour_product_channels_check";
ALTER TABLE "app"."tour_product" ADD CONSTRAINT "tour_product_channels_check" CHECK ("channels" <@ ARRAY['B2C', 'B2B', 'OTA']::TEXT[] AND cardinality("channels") > 0);

CREATE INDEX IF NOT EXISTS "request_partner_idx" ON "app"."request"("partner_id") WHERE "partner_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "booking_partner_idx" ON "app"."booking"("partner_id") WHERE "partner_id" IS NOT NULL;

-- Đối tác chỉ có ở B2B: đổi sang kênh khác bằng đường nào (form, import, AI) cũng tự bỏ đối tác
CREATE OR REPLACE FUNCTION "app"."channel_partner"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."channel" <> 'B2B' THEN NEW."partner_id" := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "request_channel_partner" ON "app"."request";
CREATE TRIGGER "request_channel_partner" BEFORE INSERT OR UPDATE OF "channel", "partner_id" ON "app"."request" FOR EACH ROW EXECUTE FUNCTION "app"."channel_partner"();
DROP TRIGGER IF EXISTS "booking_channel_partner" ON "app"."booking";
CREATE TRIGGER "booking_channel_partner" BEFORE INSERT OR UPDATE OF "channel", "partner_id" ON "app"."booking" FOR EACH ROW EXECUTE FUNCTION "app"."channel_partner"();

-- Dữ liệu có sẵn: nguồn B2B → kênh B2B; tour mã OTA-… → OTA
UPDATE "app"."request" SET "channel" = 'B2B' WHERE "channel" = 'B2C' AND upper(trim("source")) = 'B2B';
UPDATE "app"."booking" b SET "channel" = 'B2B' FROM "app"."request" r WHERE r."id" = b."request_id" AND r."channel" = 'B2B' AND b."channel" = 'B2C';
UPDATE "app"."tour_product" SET "channels" = ARRAY['OTA']::TEXT[] WHERE "code" ILIKE 'OTA-%';
