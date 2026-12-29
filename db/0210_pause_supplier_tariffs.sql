-- Release gọn như sheet: ngưng biểu giá nhà xe (không xoá, bật lại ở hồ sơ nhà xe › Biểu giá xe). Báo giá chỉ dùng định mức.
-- 1. Phụ thu chạy đêm miền Trung như sheet: 600.000đ / xe mọi loại (trước lấy phụ phí 50.000đ của nhà xe)
INSERT INTO "app"."transport_route" ("code", "name", "region", "kind", "sort")
SELECT 'DN-NIGHT', 'Phụ thu xe chạy đêm miền Trung', r."region", 'LOCAL', r."sort" FROM "app"."transport_route" r
 WHERE r."code" = 'DN-APT' AND NOT EXISTS (SELECT 1 FROM "app"."transport_route" x WHERE upper(x."code") = 'DN-NIGHT');
INSERT INTO "app"."transport_std_price" ("route_id", "vehicle_type_id", "price")
SELECT r."id", s."vehicle_type_id", 600000 FROM "app"."transport_route" r JOIN "app"."transport_std_rate" s ON s."region" = r."region" WHERE r."code" = 'DN-NIGHT'
ON CONFLICT ("route_id", "vehicle_type_id") DO NOTHING;

-- 2. Dịch vụ xe tour mẫu đang dùng mà chỉ có giá nhà xe: giữ giá đang áp dụng thành định mức (tuyến tính km → đơn giá / km riêng, để loại xe khác vẫn tính km)
INSERT INTO "app"."transport_std_price" ("route_id", "vehicle_type_id", "price", "per_km")
SELECT r."id", p."vehicle_type_id", CASE WHEN km."ok" THEN NULL ELSE x."cost" END, CASE WHEN km."ok" THEN round(x."cost" / r."km") END
FROM "app"."product" p JOIN "app"."transport_route" r ON r."id" = p."transport_route_id"
JOIN LATERAL (SELECT y."cost" FROM "app"."product_price" y WHERE y."product_id" = p."id" AND y."supplier_id" IS NULL AND y."season" = 'NORMAL' ORDER BY y."valid_to" DESC, y."valid_from" DESC LIMIT 1) x ON true
CROSS JOIN LATERAL (SELECT coalesce(r."km", 0) > 0 AND NOT EXISTS (SELECT 1 FROM "app"."transport_std_price" z WHERE z."route_id" = r."id" AND z."price" IS NOT NULL) AS "ok") km
WHERE p."active" AND p."id" IN (SELECT "product_id" FROM "app"."tour_product_line")
  AND NOT EXISTS (SELECT 1 FROM "app"."product_price" y WHERE y."product_id" = p."id" AND y."std_auto")
ON CONFLICT ("route_id", "vehicle_type_id") DO NOTHING;

-- 3. Ngưng biểu giá đang bật, ghi lại để bật lại được
INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'transport_tariff', 'pause_all', jsonb_build_object('ids', jsonb_agg("id")) FROM "app"."transport_tariff" WHERE "active" HAVING count(*) > 0;
UPDATE "app"."transport_tariff" SET "active" = false, "updated_at" = CURRENT_TIMESTAMP WHERE "active";
SELECT "app"."sync_transport_catalog"();
UPDATE "app"."product" n SET "quote_sort" = coalesce((SELECT min(f."quote_sort") FROM "app"."product" f WHERE f."transport_fee" = 'NIGHT' AND f."region" = 'CENTRAL'), 600)
 FROM "app"."transport_route" r WHERE r."id" = n."transport_route_id" AND r."code" = 'DN-NIGHT' AND n."quote_sort" IS NULL;
UPDATE "app"."product" SET "quote_sort" = NULL WHERE "transport_fee" = 'NIGHT' AND "region" = 'CENTRAL';
