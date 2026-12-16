-- Ngày của chương trình: các thành phố đi trong ngày (Destinations, chọn nhiều) bên cạnh nơi nghỉ đêm (city_id = Overnight).
-- Lọc dịch vụ theo Destinations ∪ Overnight; khách sạn chỉ theo Overnight. Trống = như cũ.
ALTER TABLE "app"."quote_day" ADD COLUMN IF NOT EXISTS "dest_city_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "app"."tour_product_day" ADD COLUMN IF NOT EXISTS "dest_city_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
