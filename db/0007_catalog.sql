-- D1: Danh mục nhà cung cấp, sản phẩm/dịch vụ và giá vốn theo thời kỳ.
-- Chỉ Sales Manager sửa sản phẩm & giá; điều hành cùng sửa được nhà cung cấp.

CREATE TABLE "app"."supplier" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "category" TEXT,
  "region" TEXT,
  "contact_name" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "payment_terms" TEXT,
  "bank_info" TEXT,
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_name_chk" CHECK (length(btrim("name")) > 0)
);
CREATE UNIQUE INDEX "supplier_name_key" ON "app"."supplier"(lower("name"));

CREATE TABLE "app"."product" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "category" TEXT NOT NULL,
  "region" TEXT,
  "name" TEXT NOT NULL,
  -- Đơn vị tính: VEHICLE_TRIP, PAX, ROOM_NIGHT, DAY, MEAL, TICKET, ITEM
  "unit" TEXT NOT NULL,
  "vehicle" TEXT,
  "km" INTEGER,
  "supplier_id" UUID,
  "rule_note" TEXT,
  "description_en" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "product_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE SET NULL
);
CREATE INDEX "product_category_idx" ON "app"."product"("category", "region");

CREATE TABLE "app"."product_price" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "product_id" UUID NOT NULL,
  -- Mùa: NORMAL (thường), PEAK (cao điểm), TET
  "season" TEXT NOT NULL DEFAULT 'NORMAL',
  "valid_from" DATE NOT NULL,
  "valid_to" DATE NOT NULL,
  -- Áp dụng: ALL, WEEKDAY, WEEKEND
  "day_type" TEXT NOT NULL DEFAULT 'ALL',
  "min_pax" INTEGER,
  "max_pax" INTEGER,
  "cost" DECIMAL(14,2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_price_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_price_product_fk" FOREIGN KEY ("product_id") REFERENCES "app"."product"("id") ON DELETE CASCADE,
  CONSTRAINT "product_price_range_chk" CHECK ("valid_to" >= "valid_from"),
  CONSTRAINT "product_price_pax_chk" CHECK ("min_pax" IS NULL OR "max_pax" IS NULL OR "max_pax" >= "min_pax"),
  CONSTRAINT "product_price_cost_chk" CHECK ("cost" >= 0),
  CONSTRAINT "product_price_season_chk" CHECK ("season" IN ('NORMAL', 'PEAK', 'TET')),
  CONSTRAINT "product_price_day_chk" CHECK ("day_type" IN ('ALL', 'WEEKDAY', 'WEEKEND'))
);
CREATE INDEX "product_price_product_idx" ON "app"."product_price"("product_id", "valid_from");

-- Phiếu điều tour liên kết với danh mục (cột đã có sẵn từ MVP)
ALTER TABLE "app"."ops_service"
  ADD CONSTRAINT "ops_service_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "ops_service_product_fk" FOREIGN KEY ("product_id") REFERENCES "app"."product"("id") ON DELETE SET NULL;
