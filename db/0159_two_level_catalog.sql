-- Danh mục 2 cấp: nhà cung cấp và dịch vụ (12/2026) — bỏ cấp "lựa chọn".
-- CHẠY LÊN SUPABASE CÙNG LÚC MERGE: đổi giá chuẩn của dịch vụ xe sang định mức (transport_std_rate / transport_std_price).
-- 1. Đồng bộ xe: giá chuẩn = định mức, loại xe chưa có định mức mới lấy theo nhà xe; tôn trọng max_seats; phụ phí thành từng dịch vụ.
CREATE OR REPLACE FUNCTION "app"."sync_transport_catalog"() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n_products int; n_prices int; n_off int;
BEGIN
  DROP TABLE IF EXISTS pg_temp.tq;
  CREATE TEMP TABLE tq AS
  SELECT q.*, t.valid_from, t.valid_to, t.vat_included, t.holiday_pct, s.name AS supplier_name,
    (t.preferred AND t.region IS NOT DISTINCT FROM r.region) AS std,
    CASE WHEN q.source = 'KM' THEN round(q.km)::text || ' km × ' || round(q.per_km)::text || 'đ/km' ELSE 'Giá trọn' END
      || coalesce(' + miền núi ' || round(q.mountain_fee)::text, '')
      || coalesce(' + cao tốc ' || round(q.toll)::text, '')
      || coalesce(' + lưu đêm ' || q.nights::text || ' đêm ' || round(q.overnight)::text, '') AS how
  FROM "app"."transport_quote" q
  JOIN "app"."transport_tariff" t ON t.id = q.tariff_id
  JOIN "app"."supplier" s ON s.id = t.supplier_id
  JOIN "app"."transport_route" r ON r.id = q.route_id;

  -- Định mức: giá trọn của tuyến, không có thì km × đơn giá (riêng của tuyến → của miền)
  DROP TABLE IF EXISTS pg_temp.sd;
  CREATE TEMP TABLE sd AS
  SELECT r.id AS route_id, v.id AS vehicle_type_id, coalesce(sp.price, round(r.km * coalesce(sp.per_km, sr.per_km))) AS price,
    CASE WHEN sp.price IS NOT NULL THEN 'Định mức: giá trọn' ELSE 'Định mức: ' || round(r.km)::text || ' km × ' || round(coalesce(sp.per_km, sr.per_km))::text || 'đ/km' END AS how
  FROM "app"."transport_route" r
  CROSS JOIN "app"."vehicle_type" v
  LEFT JOIN "app"."transport_std_price" sp ON sp.route_id = r.id AND sp.vehicle_type_id = v.id
  LEFT JOIN "app"."transport_std_rate" sr ON sr.region = r.region AND sr.vehicle_type_id = v.id
  WHERE r.active AND v.active AND (r.max_seats IS NULL OR v.seats <= r.max_seats)
    -- Tuyến đã có giá trọn cho loại xe nào đó thì không tính km cho loại xe khác
    AND coalesce(sp.price, CASE WHEN NOT EXISTS (SELECT 1 FROM "app"."transport_std_price" x WHERE x.route_id = r.id AND x.price IS NOT NULL)
      THEN r.km * coalesce(sp.per_km, sr.per_km) END) IS NOT NULL;
  -- Loại xe được chạy của từng tuyến (có giá định mức hoặc nhà xe, không quá số chỗ tối đa)
  DROP TABLE IF EXISTS pg_temp.pk;
  CREATE TEMP TABLE pk AS
  SELECT DISTINCT x.route_id, x.vehicle_type_id FROM (SELECT route_id, vehicle_type_id FROM tq UNION SELECT route_id, vehicle_type_id FROM sd) x
  JOIN "app"."transport_route" r ON r.id = x.route_id JOIN "app"."vehicle_type" v ON v.id = x.vehicle_type_id
  WHERE r.max_seats IS NULL OR v.seats <= r.max_seats;

  -- 1. Dịch vụ: tuyến × loại xe có giá
  INSERT INTO "app"."product" ("code", "service_code", "category", "region", "name", "option_label", "unit", "vehicle", "vehicle_seats",
    "km", "city_ids", "transport_route_id", "vehicle_type_id", "rule_note", "active", "quote_sort")
  SELECT 'TRN-' || upper(r.code) || '-' || upper(v.code), upper(r.code), 'TRANSPORT', r.region, r.name, v.name, 'VEHICLE_TRIP', v.name,
    CASE WHEN v.auto_pick THEN v.seats END, round(r.km)::int, r.city_ids, r.id, v.id, r.note, true,
    (SELECT min(x.quote_sort) FROM "app"."product" x WHERE x.transport_route_id = r.id)
  FROM pk q
  JOIN "app"."transport_route" r ON r.id = q.route_id
  JOIN "app"."vehicle_type" v ON v.id = q.vehicle_type_id
  ON CONFLICT ("transport_route_id", "vehicle_type_id") WHERE "transport_route_id" IS NOT NULL DO UPDATE SET
    "service_code" = EXCLUDED."service_code", "region" = EXCLUDED."region", "name" = EXCLUDED."name", "option_label" = EXCLUDED."option_label",
    "vehicle" = EXCLUDED."vehicle", "vehicle_seats" = EXCLUDED."vehicle_seats", "km" = EXCLUDED."km", "city_ids" = EXCLUDED."city_ids",
    "rule_note" = EXCLUDED."rule_note", "active" = true, "updated_at" = CURRENT_TIMESTAMP;
  GET DIAGNOSTICS n_products = ROW_COUNT;

  UPDATE "app"."product" p SET "active" = false, "updated_at" = CURRENT_TIMESTAMP
  WHERE p.transport_route_id IS NOT NULL AND p.active
    AND NOT EXISTS (SELECT 1 FROM pk WHERE pk.route_id = p.transport_route_id AND pk.vehicle_type_id = p.vehicle_type_id);
  GET DIAGNOSTICS n_off = ROW_COUNT;

  -- Dịch vụ phụ phí xe theo miền: miền có biểu giá ghi phí đó
  DROP TABLE IF EXISTS pg_temp.tf;
  CREATE TEMP TABLE tf AS
  SELECT t.id AS tariff_id, t.supplier_id, t.region, t.valid_from, t.valid_to, t.vat_included, t.preferred, s.name AS supplier_name, f.fee, f.cost
  FROM "app"."transport_tariff" t
  JOIN "app"."supplier" s ON s.id = t.supplier_id
  CROSS JOIN LATERAL (VALUES ('NIGHT', t.night_fee), ('OVERTIME', t.overtime_fee_hour), ('OVERNIGHT', t.overnight_fee)) AS f(fee, cost)
  WHERE t.active AND f.cost IS NOT NULL AND f.cost > 0;
  INSERT INTO "app"."product" ("code", "service_code", "category", "region", "name", "option_label", "unit", "transport_fee", "active")
  SELECT DISTINCT 'TRN-FEE-' || coalesce(tf.region, 'ALL') || '-' || tf.fee, 'TRN-FEE-' || coalesce(tf.region, 'ALL') || '-' || tf.fee, 'TRANSPORT', tf.region,
    CASE tf.fee WHEN 'NIGHT' THEN 'Phụ phí đón / tiễn đêm (1 lượt)' WHEN 'OVERTIME' THEN 'Phụ phí xe ngoài giờ (1 giờ)' ELSE 'Phụ phí lưu đêm lái xe (1 đêm)' END
      || ' · ' || CASE tf.region WHEN 'NORTH' THEN 'miền Bắc' WHEN 'CENTRAL' THEN 'miền Trung' WHEN 'SOUTH' THEN 'miền Nam' WHEN 'PHU_QUOC' THEN 'Phú Quốc' ELSE 'chung' END,
    NULL::text, 'ITEM', tf.fee, true
  FROM tf
  ON CONFLICT ("transport_fee", coalesce("region", '')) WHERE "transport_fee" IS NOT NULL DO UPDATE SET "service_code" = EXCLUDED."service_code", "name" = EXCLUDED."name", "option_label" = NULL,
    "active" = true, "updated_at" = CURRENT_TIMESTAMP;
  UPDATE "app"."product" p SET "active" = false WHERE p.transport_fee IS NOT NULL AND p.active
    AND NOT EXISTS (SELECT 1 FROM tf WHERE tf.fee = p.transport_fee AND tf.region IS NOT DISTINCT FROM p.region);

  -- 2. Giá: xoá giá sinh từ biểu giá, sinh lại
  DELETE FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL OR "std_auto";
  -- Giá NCC
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "supplier_id", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, 'NORMAL', tq.valid_from, tq.valid_to, 'ALL', tq.price, tq.how, tq.supplier_id, 'VND', 'ALL', tq.vat_included, tq.tariff_id
  FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id;
  -- Giá chuẩn (bảng tính giá) = định mức; áp dụng từ năm trước đến hết 3 năm tới
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "currency", "pax_type", "std_auto")
  SELECT p.id, 'NORMAL', make_date(extract(year FROM CURRENT_DATE)::int - 1, 1, 1), make_date(extract(year FROM CURRENT_DATE)::int + 3, 12, 31), 'ALL', sd.price, sd.how, 'VND', 'ALL', true
  FROM sd JOIN "app"."product" p ON p.transport_route_id = sd.route_id AND p.vehicle_type_id = sd.vehicle_type_id WHERE p.active;
  -- Loại xe chưa có định mức: biểu giá ưu tiên của miền tuyến; không có → rẻ nhất
  DROP TABLE IF EXISTS pg_temp.ts;
  CREATE TEMP TABLE ts AS
  SELECT DISTINCT ON (p.id) p.id AS product_id, tq.*
  FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id
  WHERE p.active AND NOT EXISTS (SELECT 1 FROM sd WHERE sd.route_id = tq.route_id AND sd.vehicle_type_id = tq.vehicle_type_id)
  ORDER BY p.id, tq.std DESC, tq.price, tq.valid_from, tq.tariff_id;
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT ts.product_id, 'NORMAL', ts.valid_from, ts.valid_to, 'ALL', ts.price,
    (CASE WHEN ts.std THEN 'Nhà xe ưu tiên: ' ELSE 'Giá thấp nhất: ' END) || ts.supplier_name || ' · ' || ts.how, 'VND', 'ALL', ts.vat_included, ts.tariff_id
  FROM ts;
  -- Lễ tết: + % lễ tết trên phần xe (không tính cao tốc / lưu đêm), mùa Tết / Cao điểm trong khoảng ngày lễ
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "supplier_id", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, h.kind, greatest(h.date_from, tq.valid_from), least(h.date_to, tq.valid_to), 'ALL',
    tq.price + round((tq.base + coalesce(tq.mountain_fee, 0)) * tq.holiday_pct / 100),
    h.name || ' +' || round(tq.holiday_pct)::text || '% · ' || tq.how, tq.supplier_id, 'VND', 'ALL', tq.vat_included, tq.tariff_id
  FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id
  JOIN "app"."transport_holiday" h ON h.active AND h.date_from <= tq.valid_to AND h.date_to >= tq.valid_from
  WHERE tq.holiday_pct IS NOT NULL AND tq.holiday_pct > 0;
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT ts.product_id, h.kind, greatest(h.date_from, ts.valid_from), least(h.date_to, ts.valid_to), 'ALL',
    ts.price + round((ts.base + coalesce(ts.mountain_fee, 0)) * ts.holiday_pct / 100),
    h.name || ' +' || round(ts.holiday_pct)::text || '% · ' || ts.supplier_name, 'VND', 'ALL', ts.vat_included, ts.tariff_id
  FROM ts JOIN "app"."transport_holiday" h ON h.active AND h.date_from <= ts.valid_to AND h.date_to >= ts.valid_from
  WHERE ts.holiday_pct IS NOT NULL AND ts.holiday_pct > 0;
  -- Phụ phí: giá NCC + giá chuẩn (ưu tiên của miền, không có → thấp nhất)
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "supplier_id", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, 'NORMAL', tf.valid_from, tf.valid_to, 'ALL', tf.cost, 'Phụ phí theo biểu giá', tf.supplier_id, 'VND', 'ALL', tf.vat_included, tf.tariff_id
  FROM tf JOIN "app"."product" p ON p.transport_fee = tf.fee AND p.region IS NOT DISTINCT FROM tf.region;
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT DISTINCT ON (p.id) p.id, 'NORMAL', tf.valid_from, tf.valid_to, 'ALL', tf.cost,
    (CASE WHEN tf.preferred THEN 'Nhà xe ưu tiên: ' ELSE 'Giá thấp nhất: ' END) || tf.supplier_name, 'VND', 'ALL', tf.vat_included, tf.tariff_id
  FROM tf JOIN "app"."product" p ON p.transport_fee = tf.fee AND p.region IS NOT DISTINCT FROM tf.region
  ORDER BY p.id, tf.preferred DESC, tf.cost, tf.tariff_id;
  SELECT count(*) INTO n_prices FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL OR "std_auto";

  -- 3. NCC cung cấp dịch vụ (ưu tiên = nhà xe ưu tiên của miền)
  DELETE FROM "app"."supplier_product" sp USING "app"."product" p
  WHERE sp.product_id = p.id AND (p.transport_route_id IS NOT NULL OR p.transport_fee IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM tq WHERE tq.route_id = p.transport_route_id AND tq.vehicle_type_id = p.vehicle_type_id AND tq.supplier_id = sp.supplier_id)
    AND NOT EXISTS (SELECT 1 FROM tf WHERE tf.fee = p.transport_fee AND tf.region IS NOT DISTINCT FROM p.region AND tf.supplier_id = sp.supplier_id);
  UPDATE "app"."supplier_product" sp SET "preferred" = false FROM "app"."product" p
  WHERE sp.product_id = p.id AND (p.transport_route_id IS NOT NULL OR p.transport_fee IS NOT NULL) AND sp.preferred;
  INSERT INTO "app"."supplier_product" ("supplier_id", "product_id", "preferred", "active")
  SELECT DISTINCT x.supplier_id, x.product_id, false, true FROM (
    SELECT tq.supplier_id, p.id AS product_id FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id
    UNION SELECT tf.supplier_id, p.id FROM tf JOIN "app"."product" p ON p.transport_fee = tf.fee AND p.region IS NOT DISTINCT FROM tf.region
  ) x
  ON CONFLICT ("supplier_id", "product_id") DO UPDATE SET "active" = true;
  UPDATE "app"."supplier_product" sp SET "preferred" = true
  FROM "app"."product" p, tq
  WHERE sp.product_id = p.id AND tq.route_id = p.transport_route_id AND tq.vehicle_type_id = p.vehicle_type_id
    AND tq.supplier_id = sp.supplier_id AND tq.std;
  UPDATE "app"."supplier_product" sp SET "preferred" = true
  FROM "app"."product" p, tf
  WHERE sp.product_id = p.id AND tf.fee = p.transport_fee AND tf.region IS NOT DISTINCT FROM p.region AND tf.supplier_id = sp.supplier_id AND tf.preferred;

  DROP TABLE IF EXISTS pg_temp.tq;
  DROP TABLE IF EXISTS pg_temp.ts;
  DROP TABLE IF EXISTS pg_temp.sd;
  DROP TABLE IF EXISTS pg_temp.pk;
  DROP TABLE IF EXISTS pg_temp.tf;
  RETURN jsonb_build_object('products', n_products, 'inactive', n_off, 'prices', n_prices);
END $$;

-- 2. Lựa chọn → dịch vụ riêng. Bản cũ lưu ở audit_log (catalog_two_level) để hoàn tác.
INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'product', 'catalog_two_level', jsonb_build_object('products', jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'serviceCode', p.service_code, 'optionLabel', p.option_label, 'active', p.active)))
FROM "app"."product" p
WHERE p.category IN ('JOIN_TOUR', 'TICKET', 'GUIDE', 'MEAL', 'WATER', 'INSURANCE', 'EVISA', 'TIPS', 'SURCHARGE', 'FLIGHT', 'OVERSEAS_TOUR')
   OR (p.category = 'TRANSPORT' AND p.transport_route_id IS NULL)
HAVING count(*) > 0;

-- Dòng giá sẽ bị gộp / xoá bên dưới (vé thuyền, 4 tuyến xe nhập tay)
INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'product', 'catalog_two_level_prices', jsonb_build_object('prices', jsonb_agg(to_jsonb(pp)))
FROM "app"."product_price" pp JOIN "app"."product" p ON p.id = pp.product_id
WHERE p.service_code IN ('TKT-S024', 'TRN-HUE-APT', 'TRN-HN-NIGHT', 'TRN-SG-NIGHT', 'TRN-HN-BUS-PICKUP')
HAVING count(*) > 0;

-- Vé thuyền sông Hoài: 1 dịch vụ, giá theo số khách (trước đây mỗi mức khách là một lựa chọn)
WITH o AS (
  SELECT id, row_number() OVER (ORDER BY n) AS rn, n, lead(n) OVER (ORDER BY n) AS nx, first_value(id) OVER (ORDER BY n) AS main
  FROM (SELECT id, substring(coalesce(option_label, vehicle) from '(\d+)')::int AS n FROM "app"."product" WHERE service_code = 'TKT-S024' AND active) x WHERE n IS NOT NULL
)
UPDATE "app"."product_price" pp SET product_id = o.main, min_pax = o.n, max_pax = o.nx - 1 FROM o WHERE pp.product_id = o.id;
-- Dòng tour mẫu / báo giá nháp đang dùng dịch vụ sắp gộp → trỏ sang dịch vụ giữ lại (danh sách cũ lưu audit_log)
CREATE TEMP TABLE merge_map AS
SELECT x.id AS old_id, first_value(x.id) OVER (PARTITION BY x.service_code ORDER BY x.rk) AS new_id FROM (
  SELECT id, service_code, CASE WHEN service_code = 'TKT-S024' THEN substring(coalesce(option_label, vehicle) from '(\d+)')::int WHEN option_label = 'Sáng' THEN 0 ELSE 1 END AS rk
  FROM "app"."product" WHERE active AND (service_code = 'TKT-S024' OR (service_code = 'JTR-S061' AND option_label IN ('Sáng', 'Chiều')))
) x WHERE x.rk IS NOT NULL;
DELETE FROM merge_map WHERE old_id = new_id;
INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'product', 'catalog_two_level_lines', jsonb_build_object('lines', jsonb_agg(jsonb_build_object('id', l.id, 'productId', l.product_id)))
FROM "app"."tour_product_line" l JOIN merge_map m ON m.old_id = l.product_id HAVING count(*) > 0;
UPDATE "app"."tour_product_line" l SET product_id = m.new_id FROM merge_map m WHERE l.product_id = m.old_id;
UPDATE "app"."quote_line" l SET product_id = m.new_id FROM merge_map m, "app"."quote" q WHERE l.product_id = m.old_id AND q.id = l.quote_id AND q.status = 'DRAFT';
DROP TABLE merge_map;
WITH o AS (SELECT id, substring(coalesce(option_label, vehicle) from '(\d+)')::int AS n FROM "app"."product" WHERE service_code = 'TKT-S024' AND active)
UPDATE "app"."product" p SET active = (o.n = (SELECT min(n) FROM o)), option_label = NULL, vehicle = NULL, updated_at = now(),
  name = split_part(p.name, ' — ', 1) FROM o WHERE p.id = o.id;
-- Saigon nửa ngày: sáng / chiều cùng giá → còn 1
UPDATE "app"."product" SET active = false, updated_at = now() WHERE service_code = 'JTR-S061' AND option_label = 'Chiều'
  AND EXISTS (SELECT 1 FROM "app"."product" x WHERE x.service_code = 'JTR-S061' AND x.option_label = 'Sáng' AND x.active);
UPDATE "app"."product" SET option_label = NULL, vehicle = NULL, name = split_part(name, ' — ', 1), updated_at = now() WHERE service_code = 'JTR-S061' AND active;

-- Dịch vụ xe nhập tay theo số chỗ → gắn vào tuyến (tuyến đã tạo sẵn, đang tắt)
UPDATE "app"."transport_route" SET active = true WHERE code IN ('HUE-APT', 'HN-NIGHT', 'SG-NIGHT', 'HN-BUS-PICKUP');
UPDATE "app"."product" p SET transport_route_id = r.id, vehicle_type_id = v.id, updated_at = now()
FROM "app"."transport_route" r, "app"."vehicle_type" v
WHERE r.code IN ('HUE-APT', 'HN-NIGHT', 'SG-NIGHT', 'HN-BUS-PICKUP') AND p.service_code = 'TRN-' || r.code AND p.transport_route_id IS NULL
  AND v.code = 'V' || coalesce(p.vehicle_seats, substring(coalesce(p.option_label, p.vehicle) from '(\d+)')::int)::text;
DELETE FROM "app"."product_price" pp USING "app"."product" p, "app"."transport_route" r
WHERE pp.product_id = p.id AND p.transport_route_id = r.id AND r.code IN ('HUE-APT', 'HN-NIGHT', 'SG-NIGHT', 'HN-BUS-PICKUP') AND pp.tariff_id IS NULL AND pp.supplier_id IS NULL;

-- Còn lại: mỗi lựa chọn là một dịch vụ, tên = "Dịch vụ · lựa chọn"
UPDATE "app"."product" p SET
  name = CASE WHEN position(' — ' in p.name) > 0 THEN replace(p.name, ' — ', ' · ')
    WHEN coalesce(p.option_label, p.vehicle) IS NOT NULL AND position(coalesce(p.option_label, p.vehicle) in p.name) = 0 THEN p.name || ' · ' || coalesce(p.option_label, p.vehicle)
    ELSE p.name END,
  service_code = coalesce(p.code, p.service_code), option_label = NULL, vehicle = NULL, updated_at = now()
WHERE p.transport_route_id IS NULL AND p.transport_fee IS NULL AND p.category NOT IN ('HOTEL', 'CRUISE')
  AND (p.option_label IS NOT NULL OR p.vehicle IS NOT NULL OR position(' — ' in p.name) > 0
    OR EXISTS (SELECT 1 FROM "app"."product" x WHERE x.id <> p.id AND x.category = p.category AND x.service_code = p.service_code AND x.active AND p.active));

SELECT "app"."sync_transport_catalog"();
