-- % lãi của báo giá tính trên chi phí như Bảng tính giá trên sheet (trước là trên giá bán): giá bán = chi phí × (1 + %).
ALTER TABLE "app"."quote" DROP CONSTRAINT IF EXISTS "quote_margin_chk";
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_margin_chk" CHECK ("margin_land" BETWEEN 0 AND 300 AND "margin_flight" BETWEEN 0 AND 300 AND "margin_overseas" BETWEEN 0 AND 300);
-- Bản đã gửi khách / đã chốt giữ nguyên giá: đổi % sang cách tính mới. Bản nháp giữ con số %, giá tính lại.
UPDATE "app"."quote" SET
  "margin_land" = LEAST(300, round("margin_land" / (1 - "margin_land" / 100), 2)),
  "margin_flight" = LEAST(300, round("margin_flight" / (1 - "margin_flight" / 100), 2)),
  "margin_overseas" = LEAST(300, round("margin_overseas" / (1 - "margin_overseas" / 100), 2))
 WHERE "status" <> 'DRAFT' AND "pricing_mode" = 'CATALOG';
-- Mức B2B / OTA đặt theo cách cũ → quy đổi để giá không đổi; mức B2C và đoàn đông giữ con số như sheet
UPDATE "app"."setting" SET "value" = "value"
  || CASE WHEN "value" ? 'minMarginB2B' AND ("value"->>'minMarginB2B')::numeric < 75 THEN jsonb_build_object('minMarginB2B', round(("value"->>'minMarginB2B')::numeric / (1 - ("value"->>'minMarginB2B')::numeric / 100), 2)) ELSE '{}'::jsonb END
  || CASE WHEN "value" ? 'minMarginOTA' AND ("value"->>'minMarginOTA')::numeric < 75 THEN jsonb_build_object('minMarginOTA', round(("value"->>'minMarginOTA')::numeric / (1 - ("value"->>'minMarginOTA')::numeric / 100), 2)) ELSE '{}'::jsonb END;

-- Xe 18 chỗ: sales chọn tay (quy tắc chọn xe không đổi); giá theo định mức ở Dịch vụ & giá › Xe
INSERT INTO "app"."vehicle_type" ("code", "name", "seats", "auto_pick", "sort", "toll_class")
SELECT 'V18', '18 chỗ', 18, false, 38, 2 WHERE NOT EXISTS (SELECT 1 FROM "app"."vehicle_type" WHERE upper("code") = 'V18');
