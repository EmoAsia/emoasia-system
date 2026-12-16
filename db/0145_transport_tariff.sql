-- Xe thiết kế lại (docs/TRANSPORT.md): danh mục tuyến xe + loại xe + biểu giá của từng nhà xe.
-- Biểu giá là nguồn; hàm app.sync_transport_catalog() sinh dịch vụ xe (product: tuyến × loại xe) và giá
-- (product_price: giá NCC theo từng biểu giá + giá chuẩn theo nhà xe ưu tiên của miền) để báo giá / điều tour dùng như cũ.

CREATE TABLE "app"."vehicle_type" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- Mã ổn định: V4, V7, V16, V16S, V29, V35, V45, L9, L11, L28
  "code" TEXT NOT NULL,
  -- Nhãn lựa chọn trong báo giá: "16 chỗ", "16 chỗ Solati", "Limousine 9 ghế"
  "name" TEXT NOT NULL,
  "seats" INTEGER NOT NULL,
  -- Báo giá tự chọn loại xe này theo số khách (quy tắc chọn xe); false = chỉ chọn tay (limousine, Solati)
  "auto_pick" BOOLEAN NOT NULL DEFAULT true,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "vehicle_type_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicle_type_seats_chk" CHECK ("seats" BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "vehicle_type_code_key" ON "app"."vehicle_type"(upper("code"));

INSERT INTO "app"."vehicle_type" ("code", "name", "seats", "auto_pick", "sort") VALUES
  ('V4', '4 chỗ', 4, true, 10),
  ('V7', '7 chỗ', 7, true, 20),
  ('V16', '16 chỗ', 16, true, 30),
  ('V16S', 'Solati 16 ghế', 16, false, 35),
  ('V29', '29 chỗ', 29, true, 40),
  ('V35', '35 chỗ', 35, true, 50),
  ('V45', '45 chỗ', 45, true, 60),
  ('L9', 'Limousine 9 ghế', 9, false, 70),
  ('L11', 'Limousine 11 ghế', 11, false, 80),
  ('L28', 'Limousine 28 ghế', 28, false, 90);

CREATE TABLE "app"."transport_route" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- Mã tuyến (= mã dịch vụ của các lựa chọn xe): HN-APT-IN, HN-HL-HN-1D…
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_en" TEXT,
  "region" TEXT,
  "city_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  -- TRANSFER (1 lượt) · DAY (tour trong ngày) · MULTI_DAY (nhiều ngày) · LOCAL (xe local / đưa đón ngắn) · OTHER
  "kind" TEXT NOT NULL DEFAULT 'DAY',
  "days" DECIMAL(4,1),
  -- Km chuẩn của công ty (nhà xe tính theo km dùng số này khi không có km riêng)
  "km" DECIMAL(8,1),
  -- Cách viết khác (import ghép tên tuyến)
  "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "note" TEXT,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "import_tag" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transport_route_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transport_route_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "transport_route_kind_chk" CHECK ("kind" IN ('TRANSFER', 'DAY', 'MULTI_DAY', 'LOCAL', 'OTHER')),
  CONSTRAINT "transport_route_km_chk" CHECK ("km" IS NULL OR "km" > 0)
);
CREATE UNIQUE INDEX "transport_route_code_key" ON "app"."transport_route"(upper("code"));

-- Biểu giá của 1 nhà xe (theo thời kỳ, theo miền)
CREATE TABLE "app"."transport_tariff" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "supplier_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  -- Miền áp dụng: đơn giá/km chỉ tính cho tuyến cùng miền (trống = mọi miền); giá trọn / km riêng thì theo từng tuyến
  "region" TEXT,
  "valid_from" DATE NOT NULL,
  "valid_to" DATE NOT NULL,
  -- Nhà xe ưu tiên của miền: giá chuẩn (báo giá) lấy theo biểu giá này
  "preferred" BOOLEAN NOT NULL DEFAULT false,
  "vat_included" BOOLEAN,
  "toll_included" BOOLEAN,
  "overnight_included" BOOLEAN,
  -- Phụ phí (GĐ2 tự gợi ý trong báo giá; GĐ1 chỉ lưu + hiện)
  "overnight_fee" DECIMAL(14,2),
  "overtime_fee_hour" DECIMAL(14,2),
  "night_fee" DECIMAL(14,2),
  "holiday_pct" DECIMAL(5,2),
  "mountain_pct" DECIMAL(5,2),
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "import_tag" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transport_tariff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transport_tariff_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_range_chk" CHECK ("valid_to" >= "valid_from"),
  CONSTRAINT "transport_tariff_name_chk" CHECK (length(btrim("name")) > 0)
);
CREATE INDEX "transport_tariff_supplier_idx" ON "app"."transport_tariff"("supplier_id");

-- Đơn giá/km theo loại xe
CREATE TABLE "app"."transport_tariff_rate" (
  "tariff_id" UUID NOT NULL,
  "vehicle_type_id" UUID NOT NULL,
  "per_km" DECIMAL(12,2) NOT NULL,
  CONSTRAINT "transport_tariff_rate_pkey" PRIMARY KEY ("tariff_id", "vehicle_type_id"),
  CONSTRAINT "transport_tariff_rate_tariff_fk" FOREIGN KEY ("tariff_id") REFERENCES "app"."transport_tariff"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_rate_vehicle_fk" FOREIGN KEY ("vehicle_type_id") REFERENCES "app"."vehicle_type"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_rate_chk" CHECK ("per_km" > 0)
);

-- Km riêng của nhà xe cho 1 tuyến (biểu km của nhà xe); không có → km chuẩn của tuyến
CREATE TABLE "app"."transport_tariff_km" (
  "tariff_id" UUID NOT NULL,
  "route_id" UUID NOT NULL,
  "km" DECIMAL(8,1) NOT NULL,
  CONSTRAINT "transport_tariff_km_pkey" PRIMARY KEY ("tariff_id", "route_id"),
  CONSTRAINT "transport_tariff_km_tariff_fk" FOREIGN KEY ("tariff_id") REFERENCES "app"."transport_tariff"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_km_route_fk" FOREIGN KEY ("route_id") REFERENCES "app"."transport_route"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_km_chk" CHECK ("km" > 0)
);

-- Giá trọn của nhà xe cho tuyến × loại xe (ưu tiên hơn km × đơn giá)
CREATE TABLE "app"."transport_tariff_price" (
  "tariff_id" UUID NOT NULL,
  "route_id" UUID NOT NULL,
  "vehicle_type_id" UUID NOT NULL,
  "price" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "transport_tariff_price_pkey" PRIMARY KEY ("tariff_id", "route_id", "vehicle_type_id"),
  CONSTRAINT "transport_tariff_price_tariff_fk" FOREIGN KEY ("tariff_id") REFERENCES "app"."transport_tariff"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_price_route_fk" FOREIGN KEY ("route_id") REFERENCES "app"."transport_route"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_price_vehicle_fk" FOREIGN KEY ("vehicle_type_id") REFERENCES "app"."vehicle_type"("id") ON DELETE CASCADE,
  CONSTRAINT "transport_tariff_price_chk" CHECK ("price" >= 0)
);

-- Dịch vụ xe sinh từ tuyến × loại xe; giá sinh từ biểu giá (xoá / sinh lại mỗi lần đồng bộ)
ALTER TABLE "app"."product"
  ADD COLUMN IF NOT EXISTS "transport_route_id" UUID,
  ADD COLUMN IF NOT EXISTS "vehicle_type_id" UUID;
ALTER TABLE "app"."product" ADD CONSTRAINT "product_transport_route_fk" FOREIGN KEY ("transport_route_id") REFERENCES "app"."transport_route"("id") ON DELETE SET NULL;
ALTER TABLE "app"."product" ADD CONSTRAINT "product_vehicle_type_fk" FOREIGN KEY ("vehicle_type_id") REFERENCES "app"."vehicle_type"("id") ON DELETE SET NULL;
CREATE UNIQUE INDEX "product_route_vehicle_key" ON "app"."product"("transport_route_id", "vehicle_type_id") WHERE "transport_route_id" IS NOT NULL;
ALTER TABLE "app"."product_price" ADD COLUMN IF NOT EXISTS "tariff_id" UUID;
ALTER TABLE "app"."product_price" ADD CONSTRAINT "product_price_tariff_fk" FOREIGN KEY ("tariff_id") REFERENCES "app"."transport_tariff"("id") ON DELETE CASCADE;
CREATE INDEX "product_price_tariff_idx" ON "app"."product_price"("tariff_id") WHERE "tariff_id" IS NOT NULL;

-- Giá của mọi cặp (biểu giá, tuyến, loại xe): giá trọn, không có thì km (riêng hoặc chuẩn) × đơn giá/km
-- (đơn giá/km chỉ áp cho tuyến cùng miền với biểu giá, hoặc tuyến nhà xe có km riêng)
CREATE OR REPLACE VIEW "app"."transport_quote" AS
SELECT t.id AS tariff_id, t.supplier_id, r.id AS route_id, v.id AS vehicle_type_id,
  coalesce(fp.price, round(coalesce(k.km, r.km) * rt.per_km)) AS price,
  CASE WHEN fp.price IS NOT NULL THEN 'FIXED' ELSE 'KM' END AS source,
  CASE WHEN fp.price IS NULL THEN coalesce(k.km, r.km) END AS km,
  CASE WHEN fp.price IS NULL THEN rt.per_km END AS per_km
FROM "app"."transport_tariff" t
CROSS JOIN "app"."transport_route" r
CROSS JOIN "app"."vehicle_type" v
LEFT JOIN "app"."transport_tariff_price" fp ON fp.tariff_id = t.id AND fp.route_id = r.id AND fp.vehicle_type_id = v.id
LEFT JOIN "app"."transport_tariff_km" k ON k.tariff_id = t.id AND k.route_id = r.id
LEFT JOIN "app"."transport_tariff_rate" rt ON rt.tariff_id = t.id AND rt.vehicle_type_id = v.id
WHERE t.active AND r.active AND v.active
  AND (fp.price IS NOT NULL OR (rt.per_km IS NOT NULL AND coalesce(k.km, r.km) IS NOT NULL
       AND (k.km IS NOT NULL OR t.region IS NULL OR t.region = r.region)));

CREATE OR REPLACE FUNCTION "app"."sync_transport_catalog"() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n_products int; n_prices int; n_off int;
BEGIN
  -- 1. Dịch vụ: tuyến × loại xe có giá ở ít nhất 1 biểu giá
  INSERT INTO "app"."product" ("code", "service_code", "category", "region", "name", "option_label", "unit", "vehicle", "vehicle_seats",
    "km", "city_ids", "transport_route_id", "vehicle_type_id", "rule_note", "active")
  SELECT 'TRN-' || upper(r.code) || '-' || upper(v.code), upper(r.code), 'TRANSPORT', r.region, r.name, v.name, 'VEHICLE_TRIP', v.name,
    CASE WHEN v.auto_pick THEN v.seats END, round(r.km)::int, r.city_ids, r.id, v.id, r.note, true
  FROM (SELECT DISTINCT route_id, vehicle_type_id FROM "app"."transport_quote") q
  JOIN "app"."transport_route" r ON r.id = q.route_id
  JOIN "app"."vehicle_type" v ON v.id = q.vehicle_type_id
  ON CONFLICT ("transport_route_id", "vehicle_type_id") WHERE "transport_route_id" IS NOT NULL DO UPDATE SET
    "service_code" = EXCLUDED."service_code", "region" = EXCLUDED."region", "name" = EXCLUDED."name", "option_label" = EXCLUDED."option_label",
    "vehicle" = EXCLUDED."vehicle", "vehicle_seats" = EXCLUDED."vehicle_seats", "km" = EXCLUDED."km", "city_ids" = EXCLUDED."city_ids",
    "rule_note" = EXCLUDED."rule_note", "active" = true, "updated_at" = CURRENT_TIMESTAMP;
  GET DIAGNOSTICS n_products = ROW_COUNT;

  -- Dịch vụ của tuyến không còn giá → ngưng (không xoá: báo giá / phiếu cũ còn trỏ tới)
  UPDATE "app"."product" p SET "active" = false, "updated_at" = CURRENT_TIMESTAMP
  WHERE p.transport_route_id IS NOT NULL AND p.active
    AND NOT EXISTS (SELECT 1 FROM "app"."transport_quote" q WHERE q.route_id = p.transport_route_id AND q.vehicle_type_id = p.vehicle_type_id);
  GET DIAGNOSTICS n_off = ROW_COUNT;

  -- 2. Giá: xoá giá sinh từ biểu giá, sinh lại
  DELETE FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL;
  -- Giá NCC: mỗi biểu giá
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "supplier_id", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, 'NORMAL', t.valid_from, t.valid_to, 'ALL', q.price,
    CASE WHEN q.source = 'KM' THEN round(q.km)::text || ' km × ' || round(q.per_km)::text || 'đ/km' ELSE 'Giá trọn' END,
    t.supplier_id, 'VND', 'ALL', t.vat_included, t.id
  FROM "app"."transport_quote" q
  JOIN "app"."transport_tariff" t ON t.id = q.tariff_id
  JOIN "app"."product" p ON p.transport_route_id = q.route_id AND p.vehicle_type_id = q.vehicle_type_id;
  -- Giá chuẩn: biểu giá ưu tiên của miền tuyến; tuyến không có biểu giá ưu tiên → biểu giá rẻ nhất
  INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "cost", "note", "currency", "pax_type", "vat_included", "tariff_id")
  SELECT p.id, 'NORMAL', x.valid_from, x.valid_to, 'ALL', x.price, x.note, 'VND', 'ALL', x.vat_included, x.tariff_id
  FROM "app"."product" p
  JOIN LATERAL (
    SELECT q.price, t.valid_from, t.valid_to, t.vat_included, t.id AS tariff_id,
      (CASE WHEN t.preferred AND t.region IS NOT DISTINCT FROM r.region THEN 'Nhà xe ưu tiên: ' ELSE 'Giá thấp nhất: ' END) || s.name AS note
    FROM "app"."transport_quote" q
    JOIN "app"."transport_tariff" t ON t.id = q.tariff_id
    JOIN "app"."supplier" s ON s.id = t.supplier_id
    JOIN "app"."transport_route" r ON r.id = q.route_id
    WHERE q.route_id = p.transport_route_id AND q.vehicle_type_id = p.vehicle_type_id
      AND (
        (t.preferred AND t.region IS NOT DISTINCT FROM r.region)
        OR (NOT EXISTS (SELECT 1 FROM "app"."transport_quote" q2 JOIN "app"."transport_tariff" t2 ON t2.id = q2.tariff_id
                        WHERE q2.route_id = q.route_id AND q2.vehicle_type_id = q.vehicle_type_id AND t2.preferred AND t2.region IS NOT DISTINCT FROM r.region)
            AND q.price = (SELECT min(q3.price) FROM "app"."transport_quote" q3 WHERE q3.route_id = q.route_id AND q3.vehicle_type_id = q.vehicle_type_id))
      )
    ORDER BY t.preferred DESC, q.price, t.valid_from
  ) x ON true
  WHERE p.transport_route_id IS NOT NULL AND p.active;
  SELECT count(*) INTO n_prices FROM "app"."product_price" WHERE "tariff_id" IS NOT NULL;

  -- 3. NCC cung cấp dịch vụ (ưu tiên = nhà xe ưu tiên của miền)
  DELETE FROM "app"."supplier_product" sp USING "app"."product" p
  WHERE sp.product_id = p.id AND p.transport_route_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "app"."transport_quote" q JOIN "app"."transport_tariff" t ON t.id = q.tariff_id
                    WHERE q.route_id = p.transport_route_id AND q.vehicle_type_id = p.vehicle_type_id AND t.supplier_id = sp.supplier_id);
  UPDATE "app"."supplier_product" sp SET "preferred" = false FROM "app"."product" p
  WHERE sp.product_id = p.id AND p.transport_route_id IS NOT NULL AND sp.preferred;
  INSERT INTO "app"."supplier_product" ("supplier_id", "product_id", "preferred", "active")
  SELECT DISTINCT ON (q.supplier_id, p.id) q.supplier_id, p.id, false, true
  FROM "app"."transport_quote" q
  JOIN "app"."product" p ON p.transport_route_id = q.route_id AND p.vehicle_type_id = q.vehicle_type_id
  ON CONFLICT ("supplier_id", "product_id") DO UPDATE SET "active" = true;
  UPDATE "app"."supplier_product" sp SET "preferred" = true
  FROM "app"."product" p, "app"."transport_route" r, "app"."transport_quote" q, "app"."transport_tariff" t
  WHERE sp.product_id = p.id AND r.id = p.transport_route_id AND q.route_id = r.id AND q.vehicle_type_id = p.vehicle_type_id
    AND t.id = q.tariff_id AND t.supplier_id = sp.supplier_id AND t.preferred AND t.region IS NOT DISTINCT FROM r.region;

  RETURN jsonb_build_object('products', n_products, 'inactive', n_off, 'prices', n_prices);
END $$;

-- Tối đa 1 biểu giá ưu tiên đang dùng / miền
CREATE UNIQUE INDEX "transport_tariff_preferred_key" ON "app"."transport_tariff"(coalesce("region", '')) WHERE "preferred" AND "active";
