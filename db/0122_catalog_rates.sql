-- D22 GĐ2 — Dịch vụ & giá NCC: mã dịch vụ / lựa chọn, NCC nào cung cấp dịch vụ nào (ưu tiên),
-- một bảng giá cho cả giá chuẩn (supplier_id trống) và giá NCC. Xem docs/CATALOG.md §3.5–3.7.
-- Chỉ cộng thêm: giá cũ thành giá chuẩn VND, áp dụng mọi khách.

ALTER TABLE "app"."product"
  -- Mã lựa chọn (unique), vd TRN-HANOI-HALONG-16S; dữ liệu cũ: {LOẠI}-0001…
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  -- Mã dịch vụ gom các lựa chọn (thay đoán từ tên); khách sạn / du thuyền của 1 NCC = mã NCC
  ADD COLUMN IF NOT EXISTS "service_code" TEXT,
  -- Nhãn lựa chọn: "16 chỗ", "Deluxe Double", "2N1Đ"
  ADD COLUMN IF NOT EXISTS "option_label" TEXT,
  ADD COLUMN IF NOT EXISTS "name_en" TEXT,
  ADD COLUMN IF NOT EXISTS "vehicle_seats" INTEGER;

WITH x AS (
  SELECT p.id,
    CASE p.category WHEN 'TRANSPORT' THEN 'TRN' WHEN 'JOIN_TOUR' THEN 'JTR' WHEN 'HOTEL' THEN 'HTL' WHEN 'CRUISE' THEN 'CRU' WHEN 'GUIDE' THEN 'GDE'
      WHEN 'MEAL' THEN 'MEA' WHEN 'TICKET' THEN 'TKT' WHEN 'WATER' THEN 'WAT' WHEN 'INSURANCE' THEN 'INS' WHEN 'EVISA' THEN 'EVS' WHEN 'TIPS' THEN 'TIP'
      WHEN 'SURCHARGE' THEN 'SUR' WHEN 'FLIGHT' THEN 'FLT' WHEN 'OVERSEAS_TOUR' THEN 'OVS' ELSE 'SVC' END AS prefix,
    dense_rank() OVER (PARTITION BY p.category ORDER BY coalesce(p.region, ''), lower(btrim(split_part(p.name, ' — ', 1)))) AS svc,
    row_number() OVER (PARTITION BY p.category ORDER BY coalesce(p.region, ''), lower(p.name), p.created_at) AS n
  FROM "app"."product" p
)
UPDATE "app"."product" p SET
  "code" = x.prefix || '-' || lpad(x.n::text, 4, '0'),
  "service_code" = coalesce(p."service_code", x.prefix || '-S' || lpad(x.svc::text, 3, '0'))
FROM x WHERE p.id = x.id AND p."code" IS NULL;
ALTER TABLE "app"."product" ALTER COLUMN "code" SET DEFAULT ('SP-' || upper(substr(md5(random()::text), 1, 6)));
ALTER TABLE "app"."product" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "product_code_key" ON "app"."product"(upper("code"));
CREATE INDEX IF NOT EXISTS "product_service_code_idx" ON "app"."product"(upper("service_code"));

-- Nhãn lựa chọn = phần sau " — " của tên (cách import cũ), số chỗ từ "N chỗ"
UPDATE "app"."product" SET "option_label" = NULLIF(btrim(split_part("name", ' — ', 2)), '') WHERE "option_label" IS NULL AND "name" LIKE '% — %';
UPDATE "app"."product" SET "vehicle_seats" = (regexp_match(coalesce("vehicle", '') || ' ' || "name", '(\d+)\s*chỗ', 'i'))[1]::int
WHERE "vehicle_seats" IS NULL AND (coalesce("vehicle", '') || ' ' || "name") ~* '\d+\s*chỗ';
ALTER TABLE "app"."product" DROP CONSTRAINT IF EXISTS "product_vehicle_seats_chk";
ALTER TABLE "app"."product" ADD CONSTRAINT "product_vehicle_seats_chk" CHECK ("vehicle_seats" IS NULL OR "vehicle_seats" BETWEEN 1 AND 100);

-- NCC nào cung cấp dịch vụ chung nào; tối đa 1 NCC ưu tiên / dịch vụ
CREATE TABLE IF NOT EXISTS "app"."supplier_product" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "supplier_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "preferred" BOOLEAN NOT NULL DEFAULT false,
  -- Tên / mã dịch vụ bên NCC
  "supplier_ref" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_product_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_product_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE,
  CONSTRAINT "supplier_product_product_fk" FOREIGN KEY ("product_id") REFERENCES "app"."product"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_product_key" ON "app"."supplier_product"("supplier_id", "product_id");
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_product_preferred_key" ON "app"."supplier_product"("product_id") WHERE "preferred" AND "active";
CREATE INDEX IF NOT EXISTS "supplier_product_product_idx" ON "app"."supplier_product"("product_id");

-- Bảng giá: supplier_id trống = giá chuẩn; có = giá của NCC đó
ALTER TABLE "app"."product_price"
  ADD COLUMN IF NOT EXISTS "supplier_id" UUID,
  ADD COLUMN IF NOT EXISTS "contract_id" UUID,
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'VND',
  -- ALL · ADULT · CHILD · INFANT
  ADD COLUMN IF NOT EXISTS "pax_type" TEXT NOT NULL DEFAULT 'ALL',
  -- Giá đã gồm VAT? trống = chưa rõ
  ADD COLUMN IF NOT EXISTS "vat_included" BOOLEAN;
ALTER TABLE "app"."product_price" DROP CONSTRAINT IF EXISTS "product_price_supplier_fk";
ALTER TABLE "app"."product_price" ADD CONSTRAINT "product_price_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE;
ALTER TABLE "app"."product_price" DROP CONSTRAINT IF EXISTS "product_price_contract_fk";
ALTER TABLE "app"."product_price" ADD CONSTRAINT "product_price_contract_fk" FOREIGN KEY ("contract_id") REFERENCES "app"."supplier_contract"("id") ON DELETE SET NULL;
ALTER TABLE "app"."product_price" DROP CONSTRAINT IF EXISTS "product_price_currency_chk";
ALTER TABLE "app"."product_price" ADD CONSTRAINT "product_price_currency_chk" CHECK ("currency" IN ('VND', 'USD'));
ALTER TABLE "app"."product_price" DROP CONSTRAINT IF EXISTS "product_price_pax_type_chk";
ALTER TABLE "app"."product_price" ADD CONSTRAINT "product_price_pax_type_chk" CHECK ("pax_type" IN ('ALL', 'ADULT', 'CHILD', 'INFANT'));
CREATE INDEX IF NOT EXISTS "product_price_supplier_idx" ON "app"."product_price"("supplier_id", "product_id") WHERE "supplier_id" IS NOT NULL;
