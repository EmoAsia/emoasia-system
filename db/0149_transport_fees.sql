-- Xe GĐ2 (docs/TRANSPORT.md): cao tốc, lưu đêm, miền núi, lễ tết, phụ phí tình huống.
-- Phụ phí tính sẵn vào giá danh mục (chỉ giá tính theo km — giá trọn coi như đã gồm):
--   giá = km × đơn giá/km × (1 + miền núi %) + cao tốc (nhà xe chưa gồm) + lưu đêm × (số ngày − 1) (tuyến nhiều ngày, nhà xe chưa gồm)
-- Lễ tết: thêm dòng giá mùa Tết / Cao điểm theo lịch ngày lễ (mọi biểu giá có % lễ tết), báo giá tự lấy theo ngày đi.
-- Đón / tiễn đêm, ngoài giờ, lưu đêm lẻ: dịch vụ "Phụ phí xe <miền>" để tick khi cần.

-- Hạng xe khi qua trạm: 1 = dưới 12 chỗ, 2 = 12–30 chỗ, 3 = từ 31 chỗ
ALTER TABLE "app"."vehicle_type" ADD COLUMN IF NOT EXISTS "toll_class" INTEGER;
UPDATE "app"."vehicle_type" SET "toll_class" = CASE WHEN "seats" < 12 THEN 1 WHEN "seats" <= 30 THEN 2 ELSE 3 END WHERE "toll_class" IS NULL;
ALTER TABLE "app"."vehicle_type" ADD CONSTRAINT "vehicle_type_toll_class_chk" CHECK ("toll_class" IS NULL OR "toll_class" BETWEEN 1 AND 3);

CREATE TABLE "app"."toll_segment" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "region" TEXT,
  "km" DECIMAL(8,1),
  -- Phí 1 chiều theo hạng xe
  "price_c1" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "price_c2" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "price_c3" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "note" TEXT,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "import_tag" TEXT,
  CONSTRAINT "toll_segment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "toll_segment_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "toll_segment_price_chk" CHECK ("price_c1" >= 0 AND "price_c2" >= 0 AND "price_c3" >= 0)
);
CREATE UNIQUE INDEX "toll_segment_code_key" ON "app"."toll_segment"(upper("code"));

-- Tuyến đi qua đoạn cao tốc nào, mấy lượt (khứ hồi = 2)
CREATE TABLE "app"."transport_route_toll" (
  "route_id" UUID NOT NULL,
  "segment_id" UUID NOT NULL,
  "passes" INTEGER NOT NULL DEFAULT 2,
  CONSTRAINT "transport_route_toll_pkey" PRIMARY KEY ("route_id", "segment_id"),
  CONSTRAINT "transport_route_toll_route_fk" FOREIGN KEY ("route_id") REFERENCES "app"."transport_route"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_route_toll_segment_fk" FOREIGN KEY ("segment_id") REFERENCES "app"."toll_segment"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_route_toll_passes_chk" CHECK ("passes" BETWEEN 1 AND 20)
);

-- Tuyến miền núi: cộng % miền núi của nhà xe
ALTER TABLE "app"."transport_route" ADD COLUMN IF NOT EXISTS "mountain" BOOLEAN NOT NULL DEFAULT false;

-- Lịch ngày lễ (dùng chung mọi nhà xe có % lễ tết): TET → giá mùa Tết, PEAK → giá Cao điểm
CREATE TABLE "app"."transport_holiday" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "date_from" DATE NOT NULL,
  "date_to" DATE NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'PEAK',
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "transport_holiday_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transport_holiday_range_chk" CHECK ("date_to" >= "date_from"),
  CONSTRAINT "transport_holiday_kind_chk" CHECK ("kind" IN ('TET', 'PEAK'))
);
INSERT INTO "app"."transport_holiday" ("name", "date_from", "date_to", "kind") VALUES
  ('Tết Dương lịch 2027', '2027-01-01', '2027-01-01', 'PEAK'),
  ('Tết Nguyên đán 2027 (28 Chạp – mùng 5)', '2027-02-04', '2027-02-11', 'TET'),
  ('Giỗ Tổ Hùng Vương 2027', '2027-04-16', '2027-04-16', 'PEAK'),
  ('30/4 – 1/5/2027', '2027-04-30', '2027-05-01', 'PEAK'),
  ('Quốc khánh 2027', '2027-09-01', '2027-09-02', 'PEAK');

-- Dịch vụ phụ phí xe theo miền (NIGHT: đón / tiễn đêm · OVERTIME: ngoài giờ 1 giờ · OVERNIGHT: lưu đêm lái xe 1 đêm)
ALTER TABLE "app"."product" ADD COLUMN IF NOT EXISTS "transport_fee" TEXT;
ALTER TABLE "app"."product" ADD CONSTRAINT "product_transport_fee_chk" CHECK ("transport_fee" IS NULL OR "transport_fee" IN ('NIGHT', 'OVERTIME', 'OVERNIGHT'));
CREATE UNIQUE INDEX "product_transport_fee_key" ON "app"."product"("transport_fee", coalesce("region", '')) WHERE "transport_fee" IS NOT NULL;

-- Giá theo biểu giá, tách phần: base (km × đơn giá hoặc giá trọn), mountain, toll, overnight; price = tổng
CREATE OR REPLACE VIEW "app"."transport_quote" AS
WITH b AS (
  SELECT t.id AS tariff_id, t.supplier_id, r.id AS route_id, v.id AS vehicle_type_id, fp.price AS fixed,
    coalesce(k.km, r.km) AS km, rt.per_km, t.toll_included, t.overnight_included, t.overnight_fee, t.mountain_pct,
    r.mountain, r.kind, r.days, v.toll_class
  FROM "app"."transport_tariff" t
  CROSS JOIN "app"."transport_route" r
  CROSS JOIN "app"."vehicle_type" v
  LEFT JOIN "app"."transport_tariff_price" fp ON fp.tariff_id = t.id AND fp.route_id = r.id AND fp.vehicle_type_id = v.id
  LEFT JOIN "app"."transport_tariff_km" k ON k.tariff_id = t.id AND k.route_id = r.id
  LEFT JOIN "app"."transport_tariff_rate" rt ON rt.tariff_id = t.id AND rt.vehicle_type_id = v.id
  WHERE t.active AND r.active AND v.active
    AND (fp.price IS NOT NULL OR (rt.per_km IS NOT NULL AND coalesce(k.km, r.km) IS NOT NULL
         AND (k.km IS NOT NULL OR t.region IS NULL OR t.region = r.region)))
), c AS (
  SELECT b.*,
    coalesce(b.fixed, round(b.km * b.per_km)) AS base,
    CASE WHEN b.fixed IS NULL AND b.mountain AND b.mountain_pct IS NOT NULL THEN round(b.km * b.per_km * b.mountain_pct / 100) END AS mountain_fee,
    CASE WHEN b.fixed IS NULL AND b.toll_included IS FALSE THEN (
      SELECT sum(rtl.passes * CASE b.toll_class WHEN 1 THEN s.price_c1 WHEN 2 THEN s.price_c2 ELSE s.price_c3 END)
      FROM "app"."transport_route_toll" rtl JOIN "app"."toll_segment" s ON s.id = rtl.segment_id AND s.active
      WHERE rtl.route_id = b.route_id) END AS toll,
    CASE WHEN b.fixed IS NULL AND b.overnight_included IS NOT TRUE AND b.overnight_fee IS NOT NULL AND b.kind = 'MULTI_DAY' AND b.days > 1
      THEN b.overnight_fee * (ceil(b.days) - 1) END AS overnight
  FROM b
)
SELECT c.tariff_id, c.supplier_id, c.route_id, c.vehicle_type_id,
  c.base + coalesce(c.mountain_fee, 0) + coalesce(c.toll, 0) + coalesce(c.overnight, 0) AS price,
  CASE WHEN c.fixed IS NOT NULL THEN 'FIXED' ELSE 'KM' END AS source,
  CASE WHEN c.fixed IS NULL THEN c.km END AS km,
  CASE WHEN c.fixed IS NULL THEN c.per_km END AS per_km,
  c.base, nullif(c.mountain_fee, 0) AS mountain_fee, nullif(c.toll, 0) AS toll, nullif(c.overnight, 0) AS overnight,
  CASE WHEN c.fixed IS NULL AND c.overnight IS NOT NULL THEN ceil(c.days) - 1 END AS nights
FROM c;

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

  -- 1. Dịch vụ: tuyến × loại xe có giá ở ít nhất 1 biểu giá
  INSERT INTO "app"."product" ("code", "service_code", "category", "region", "name", "option_label", "unit", "vehicle", "vehicle_seats",
    "km", "city_ids", "transport_route_id", "vehicle_type_id", "rule_note", "active")
  SELECT 'TRN-' || upper(r.code) || '-' || upper(v.code), upper(r.code), 'TRANSPORT', r.region, r.name, v.name, 'VEHICLE_TRIP', v.name,
    CASE WHEN v.auto_pick THEN v.seats END, round(r.km)::int, r.city_ids, r.id, v.id, r.note, true
  FROM (SELECT DISTINCT route_id, vehicle_type_id FROM tq) q
  JOIN "app"."transport_route" r ON r.id = q.route_id
  JOIN "app"."vehicle_type" v ON v.id = q.vehicle_type_id
  ON CONFLICT ("transport_route_id", "vehicle_type_id") WHERE "transport_route_id" IS NOT NULL DO UPDATE SET
    "service_code" = EXCLUDED."service_code", "region" = EXCLUDED."region", "name" = EXCLUDED."name", "option_label" = EXCLUDED."option_label",
    "vehicle" = EXCLUDED."vehicle", "vehicle_seats" = EXCLUDED."vehicle_seats", "km" = EXCLUDED."km", "city_ids" = EXCLUDED."city_ids",
    "rule_note" = EXCLUDED."rule_note", "active" = true, "updated_at" = CURRENT_TIMESTAMP;
  GET DIAGNOSTICS n_products = ROW_COUNT;

  UPDATE "app"."product" p SET "active" = false, "updated_at" = CURRENT_TIMESTAMP
  WHERE p.transport_route_id IS NOT NULL AND p.active
    AND NOT EXISTS (SELECT 1 FROM tq WHERE tq.route_id = p.transport_route_id AND tq.vehicle_type_id = p.vehicle_type_id);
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
  SELECT DISTINCT 'TRN-FEE-' || coalesce(tf.region, 'ALL') || '-' || tf.fee, 'TRN-FEE-' || coalesce(tf.region, 'ALL'), 'TRANSPORT', tf.region,
    'Phụ phí xe ' || CASE tf.region WHEN 'NORTH' THEN 'miền Bắc' WHEN 'CENTRAL' THEN 'miền Trung' WHEN 'SOUTH' THEN 'miền Nam' WHEN 'PHU_QUOC' THEN 'Phú Quốc' ELSE 'chung' END,
    CASE tf.fee WHEN 'NIGHT' THEN 'Đón / tiễn đêm (1 lượt)' WHEN 'OVERTIME' THEN 'Ngoài giờ (1 giờ)' ELSE 'Lưu đêm lái xe (1 đêm)' END,
    'ITEM', tf.fee, true
  FROM tf
  ON CONFLICT ("transport_fee", coalesce("region", '')) WHERE "transport_fee" IS NOT NULL DO UPDATE SET "active" = true, "updated_at" = CURRENT_TIMESTAMP;
  UPDATE "app"."product" p SET "active" = false WHERE p.transport_fee IS NOT NULL AND p.active
    AND NOT EXISTS (SELECT 1 FROM tf WHERE tf.fee = p.transport_fee AND tf.region IS NOT DISTINCT FROM p.region);

  -- 2. Giá: xoá giá sinh từ biểu giá, sinh lại
  DELETE FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL;
  -- Giá NCC
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "supplier_id", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, 'NORMAL', tq.valid_from, tq.valid_to, 'ALL', tq.price, tq.how, tq.supplier_id, 'VND', 'ALL', tq.vat_included, tq.tariff_id
  FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id;
  -- Giá chuẩn: biểu giá ưu tiên của miền tuyến; không có → rẻ nhất
  DROP TABLE IF EXISTS pg_temp.ts;
  CREATE TEMP TABLE ts AS
  SELECT DISTINCT ON (p.id) p.id AS product_id, tq.*
  FROM tq JOIN "app"."product" p ON p.transport_route_id = tq.route_id AND p.vehicle_type_id = tq.vehicle_type_id
  WHERE p.active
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
  SELECT count(*) INTO n_prices FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL;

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
  DROP TABLE IF EXISTS pg_temp.tf;
  RETURN jsonb_build_object('products', n_products, 'inactive', n_off, 'prices', n_prices);
END $$;
