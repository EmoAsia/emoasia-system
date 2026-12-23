-- Giá xe định mức cho bảng tính giá (12/2026, như sheet tính giá): đơn giá/km theo miền × loại xe,
-- tuyến riêng ghi đơn giá/km khác hoặc giá trọn. Tách khỏi biểu giá nhà xe (điều hành dùng khi đặt xe).
CREATE TABLE IF NOT EXISTS "app"."transport_std_rate" (
  "region" TEXT NOT NULL,
  "vehicle_type_id" UUID NOT NULL REFERENCES "app"."vehicle_type"("id") ON DELETE CASCADE,
  "per_km" NUMERIC(12,2) NOT NULL CHECK ("per_km" > 0),
  PRIMARY KEY ("region", "vehicle_type_id")
);
CREATE TABLE IF NOT EXISTS "app"."transport_std_price" (
  "route_id" UUID NOT NULL REFERENCES "app"."transport_route"("id") ON DELETE CASCADE,
  "vehicle_type_id" UUID NOT NULL REFERENCES "app"."vehicle_type"("id") ON DELETE CASCADE,
  -- Đúng 1 trong 2: giá trọn, hoặc đơn giá/km riêng của tuyến
  "price" NUMERIC(14,2) CHECK ("price" >= 0),
  "per_km" NUMERIC(12,2) CHECK ("per_km" > 0),
  PRIMARY KEY ("route_id", "vehicle_type_id"),
  CONSTRAINT "transport_std_price_one_chk" CHECK (num_nonnulls("price", "per_km") = 1)
);
-- Số chỗ tối đa của tuyến (nội thị Sapa 16): không sinh xe lớn hơn, báo giá tự tăng số xe
ALTER TABLE "app"."transport_route" ADD COLUMN IF NOT EXISTS "max_seats" INTEGER CHECK ("max_seats" IS NULL OR "max_seats" BETWEEN 1 AND 100);
-- Dòng giá sinh từ định mức (xoá / sinh lại khi đồng bộ)
ALTER TABLE "app"."product_price" ADD COLUMN IF NOT EXISTS "std_auto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "app"."transport_std_rate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."transport_std_price" ENABLE ROW LEVEL SECURITY;
