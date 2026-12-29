-- Đại lý ăn chia: giá booking (phần công ty nhận) = chi phí phiếu điều tour + % công ty × (giá bán cho khách − chi phí)
ALTER TABLE "app"."customer" ADD COLUMN IF NOT EXISTS "share_pct" NUMERIC(5,2);
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "share_pct" NUMERIC(5,2);
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "partner_sell" NUMERIC(14,2);
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "partner_paid" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "app"."customer" DROP CONSTRAINT IF EXISTS "customer_share_pct_check";
ALTER TABLE "app"."customer" ADD CONSTRAINT "customer_share_pct_check" CHECK ("share_pct" IS NULL OR ("agency" AND "share_pct" > 0 AND "share_pct" <= 100));
ALTER TABLE "app"."booking" DROP CONSTRAINT IF EXISTS "booking_partner_sell_check";
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_partner_sell_check" CHECK ("partner_sell" IS NULL OR "partner_sell" > 0);

-- Mọi đường ghi (form, phiếu điều tour, import, AI) đều qua đây nên giá luôn khớp chi phí. % chụp theo đại lý lúc gắn, đổi % sau không đụng
-- booking cũ. Tour đã hoàn tất / huỷ thì giữ số. `partner_sell` trống = giá nhập tay (số đã chia) như trước.
CREATE OR REPLACE FUNCTION "app"."partner_price"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cost NUMERIC; fx NUMERIC;
BEGIN
  IF NEW."partner_id" IS NULL THEN
    NEW."share_pct" := NULL; NEW."partner_sell" := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."partner_id" IS DISTINCT FROM OLD."partner_id" THEN
    SELECT c."share_pct" INTO NEW."share_pct" FROM "app"."customer" c WHERE c."id" = NEW."partner_id";
  END IF;
  IF NEW."share_pct" IS NULL THEN NEW."partner_sell" := NULL; END IF;
  IF NEW."partner_sell" IS NULL OR NEW."ops_status" = 'COMPLETED' OR NEW."status" = 'CANCELLED' THEN RETURN NEW; END IF;
  SELECT COALESCE(sum(s."unit_price" * s."quantity"), 0) INTO cost FROM "app"."ops_service" s WHERE s."booking_id" = NEW."id" AND s."status" <> 'CANCELLED';
  fx := CASE WHEN NEW."currency" = 'USD' THEN COALESCE(NULLIF(NEW."fx_rate", 0), 1) ELSE 1 END;
  -- Lỗ quá phần chia thì giá về 0, không âm
  NEW."land_tour_vn" := GREATEST(0, round((cost + NEW."share_pct" / 100 * (NEW."partner_sell" * fx - cost)) / fx, CASE WHEN fx = 1 THEN 0 ELSE 2 END));
  NEW."land_tour_intl" := 0; NEW."airfare" := 0;
  RETURN NEW;
END $$;
-- Tên sau "booking_channel_partner" (chạy theo chữ cái): bỏ đối tác xong mới tính giá
DROP TRIGGER IF EXISTS "booking_partner_price" ON "app"."booking";
CREATE TRIGGER "booking_partner_price" BEFORE INSERT OR UPDATE ON "app"."booking" FOR EACH ROW EXECUTE FUNCTION "app"."partner_price"();

CREATE OR REPLACE FUNCTION "app"."partner_price_service"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "app"."booking" SET "partner_sell" = "partner_sell"
   WHERE "id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."booking_id" ELSE NEW."booking_id" END) AND "partner_sell" IS NOT NULL AND "ops_status" <> 'COMPLETED' AND "status" <> 'CANCELLED';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS "ops_service_partner_price" ON "app"."ops_service";
CREATE TRIGGER "ops_service_partner_price" AFTER INSERT OR DELETE OR UPDATE OF "unit_price", "quantity", "status" ON "app"."ops_service" FOR EACH ROW EXECUTE FUNCTION "app"."partner_price_service"();
