-- Bảng tính giá: đón và tiễn sân bay là 2 dòng như sheet (6 tuyến hiện sẵn). Tuyến cũ thành "Đón", thêm tuyến "Tiễn" chép nguyên giá.
-- Giá và biểu giá nhà xe của 2 chiều từ đây sửa riêng. Chạy lại không nhân đôi.
CREATE TEMP TABLE _air ("code" TEXT, "out_code" TEXT, "old_name" TEXT, "in_name" TEXT, "out_name" TEXT, "in_en" TEXT, "out_en" TEXT);
INSERT INTO _air VALUES
  ('HN-APT', 'HN-APT-OUT', 'Đón/tiễn sân bay Nội Bài ↔ KS Hà Nội (có guide)', 'Đón sân bay Nội Bài → KS Hà Nội (có guide)', 'Tiễn KS Hà Nội → sân bay Nội Bài (có guide)', 'Hanoi airport pick-up (with guide)', 'Hanoi airport drop-off (with guide)'),
  ('DN-APT', 'DN-APT-OUT', 'Đón/tiễn sân bay Đà Nẵng ↔ KS Đà Nẵng', 'Đón sân bay Đà Nẵng → KS Đà Nẵng', 'Tiễn KS Đà Nẵng → sân bay Đà Nẵng', 'Da Nang airport → Da Nang hotel', 'Da Nang hotel → Da Nang airport'),
  ('DN-APT-HA', 'DN-APT-HA-OUT', 'Đón/tiễn sân bay Đà Nẵng ↔ KS Hội An', 'Đón sân bay Đà Nẵng → KS Hội An', 'Tiễn KS Hội An → sân bay Đà Nẵng', 'Da Nang airport → Hoi An hotel', 'Hoi An hotel → Da Nang airport'),
  ('HUE-APT', 'HUE-APT-OUT', 'Đón / tiễn sân bay Huế', 'Đón sân bay Huế → KS Huế', 'Tiễn KS Huế → sân bay Huế', 'Hue airport pick-up', 'Hue airport drop-off'),
  ('SG-APT', 'SG-APT-OUT', 'Đón/tiễn sân bay Tân Sơn Nhất ↔ KS Sài Gòn (có guide)', 'Đón sân bay Tân Sơn Nhất → KS Sài Gòn (có guide)', 'Tiễn KS Sài Gòn → sân bay Tân Sơn Nhất (có guide)', 'Saigon airport pick-up (with guide)', 'Saigon airport drop-off (with guide)'),
  ('PQ-APT-DUONGDONG', 'PQ-APT-DUONGDONG-OUT', 'Phú Quốc: Đón/tiễn sân bay (bến tàu) ↔ KS (khu trung tâm Dương Đông)', 'Phú Quốc: Đón sân bay (bến tàu) → KS (khu trung tâm Dương Đông)', 'Phú Quốc: Tiễn KS (khu trung tâm Dương Đông) → sân bay (bến tàu)', 'Phu Quoc airport/pier pick-up (Duong Dong centre)', 'Phu Quoc airport/pier drop-off (Duong Dong centre)');
-- Chỉ tách tuyến còn tên gộp (đã tách, hoặc database không có tuyến này → bỏ qua)
DELETE FROM _air a WHERE NOT EXISTS (SELECT 1 FROM "app"."transport_route" r WHERE r."code" = a."code" AND r."name" = a."old_name")
  OR EXISTS (SELECT 1 FROM "app"."transport_route" r WHERE upper(r."code") = a."out_code");

-- Tên khác chỉ nói chiều tiễn đi theo tuyến Tiễn, còn lại ở tuyến Đón
INSERT INTO "app"."transport_route" ("code", "name", "name_en", "region", "city_ids", "kind", "days", "km", "aliases", "note", "sort", "active", "mountain", "max_seats")
SELECT a."out_code", a."out_name", a."out_en", r."region", r."city_ids", r."kind", r."days", r."km",
  ARRAY(SELECT x FROM unnest(r."aliases") x WHERE x ~* 'tiễn' AND x !~* 'đón'), r."note", r."sort", r."active", r."mountain", r."max_seats"
FROM _air a JOIN "app"."transport_route" r ON r."code" = a."code";
UPDATE "app"."transport_route" r SET "name" = a."in_name", "name_en" = a."in_en",
  "aliases" = ARRAY(SELECT x FROM unnest(r."aliases") x WHERE NOT (x ~* 'tiễn' AND x !~* 'đón')), "updated_at" = CURRENT_TIMESTAMP
FROM _air a WHERE r."code" = a."code";

CREATE TEMP TABLE _pair AS SELECT i."id" AS in_id, o."id" AS out_id, a.* FROM _air a
  JOIN "app"."transport_route" i ON i."code" = a."code" JOIN "app"."transport_route" o ON o."code" = a."out_code";
INSERT INTO "app"."transport_std_price" ("route_id", "vehicle_type_id", "price", "per_km") SELECT p.out_id, x."vehicle_type_id", x."price", x."per_km" FROM _pair p JOIN "app"."transport_std_price" x ON x."route_id" = p.in_id;
INSERT INTO "app"."transport_tariff_price" ("tariff_id", "route_id", "vehicle_type_id", "price") SELECT x."tariff_id", p.out_id, x."vehicle_type_id", x."price" FROM _pair p JOIN "app"."transport_tariff_price" x ON x."route_id" = p.in_id;
INSERT INTO "app"."transport_tariff_km" ("tariff_id", "route_id", "km") SELECT x."tariff_id", p.out_id, x."km" FROM _pair p JOIN "app"."transport_tariff_km" x ON x."route_id" = p.in_id;
INSERT INTO "app"."transport_route_toll" ("route_id", "segment_id", "passes") SELECT p.out_id, x."segment_id", x."passes" FROM _pair p JOIN "app"."transport_route_toll" x ON x."route_id" = p.in_id;

-- Sinh dịch vụ + giá cho tuyến mới; dòng Tiễn đứng ngay sau dòng Đón
SELECT "app"."sync_transport_catalog"();
UPDATE "app"."product" o SET "quote_sort" = s."sort" + 5 FROM _pair p
  JOIN LATERAL (SELECT min(x."quote_sort") AS "sort" FROM "app"."product" x WHERE x."transport_route_id" = p.in_id) s ON true
 WHERE o."transport_route_id" = p.out_id AND s."sort" IS NOT NULL;

-- Tour mẫu: đêm hôm đó nghỉ trong miền của sân bay (tuyến Hội An: nghỉ Hội An) = đón; còn lại (ngày bay đi, ngày cuối) = tiễn
CREATE TEMP TABLE _out AS
SELECT l."id", p."code", p."old_name", p."out_name", p.out_id, i."vehicle_type_id" FROM "app"."tour_product_line" l
  JOIN "app"."product" i ON i."id" = l."product_id" JOIN _pair p ON p.in_id = i."transport_route_id"
  JOIN "app"."transport_route" r ON r."id" = p.in_id
  LEFT JOIN "app"."tour_product_day" d ON d."tour_product_id" = l."tour_product_id" AND d."day_no" = l."day_no"
  LEFT JOIN "app"."city" c ON c."id" = d."city_id"
 WHERE l."day_no" > 1 AND NOT coalesce(c."region" = r."region" AND (p."code" <> 'DN-APT-HA' OR c."name_en" = 'Hoi An'), false);
INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'tour_product_line', 'airport_split', jsonb_build_object('to_out', (SELECT jsonb_agg("id") FROM _out)) WHERE EXISTS (SELECT 1 FROM _out);
UPDATE "app"."tour_product_line" l SET "product_id" = n."id", "name" = replace(l."name", x."old_name", x."out_name")
FROM _out x JOIN "app"."product" n ON n."transport_route_id" = x.out_id AND n."vehicle_type_id" = x."vehicle_type_id" WHERE l."id" = x."id";
UPDATE "app"."tour_product_line" l SET "name" = replace(l."name", p."old_name", p."in_name")
FROM _pair p JOIN "app"."product" i ON i."transport_route_id" = p.in_id WHERE i."id" = l."product_id";
DROP TABLE _out; DROP TABLE _pair; DROP TABLE _air;
