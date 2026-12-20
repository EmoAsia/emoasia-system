-- Số phiên bản danh mục (12/2026, tăng tốc): app giữ danh mục (dịch vụ, giá, NCC cung cấp — hàng chục nghìn dòng)
-- trong bộ nhớ server và chỉ đọc lại khi số này đổi. Trigger theo câu lệnh tăng số sau mọi INSERT / UPDATE / DELETE / TRUNCATE
-- trên product, product_price, supplier_product (kể cả app.sync_transport_catalog() và import).
CREATE TABLE IF NOT EXISTS "app"."catalog_version" (
  "id" SMALLINT PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "v" BIGINT NOT NULL DEFAULT 1,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO "app"."catalog_version" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

CREATE OR REPLACE FUNCTION "app"."bump_catalog_version"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "app"."catalog_version" SET "v" = "v" + 1, "updated_at" = now() WHERE "id" = 1;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS "product_catalog_version" ON "app"."product";
CREATE TRIGGER "product_catalog_version" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "app"."product"
  FOR EACH STATEMENT EXECUTE FUNCTION "app"."bump_catalog_version"();
DROP TRIGGER IF EXISTS "product_price_catalog_version" ON "app"."product_price";
CREATE TRIGGER "product_price_catalog_version" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "app"."product_price"
  FOR EACH STATEMENT EXECUTE FUNCTION "app"."bump_catalog_version"();
DROP TRIGGER IF EXISTS "supplier_product_catalog_version" ON "app"."supplier_product";
CREATE TRIGGER "supplier_product_catalog_version" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "app"."supplier_product"
  FOR EACH STATEMENT EXECUTE FUNCTION "app"."bump_catalog_version"();
