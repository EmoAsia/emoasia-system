-- Tour / chương trình mẫu (tour product): entity độc lập, request chọn ở ô "Ref package",
-- báo giá chép (snapshot) lịch trình + nội dung + dịch vụ từ tour; sửa tour không đổi báo giá đã có.
-- Tour ½ ngày / 1 ngày dùng làm khối chèn vào 1 ngày của báo giá.

CREATE TABLE "app"."tour_product" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT,
  "name" TEXT NOT NULL,
  -- Số ngày: 0.5 = nửa ngày; lịch trình có ceil(duration_days) ngày
  "duration_days" DECIMAL(4,1) NOT NULL DEFAULT 1,
  "region" TEXT,
  "intro_en" TEXT,
  "cover_image_url" TEXT,
  -- Ghi chú nội bộ (không gửi khách)
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tour_product_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tour_product_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "tour_product_duration_chk" CHECK ("duration_days" > 0 AND "duration_days" <= 60)
);
CREATE UNIQUE INDEX "tour_product_code_key" ON "app"."tour_product"(lower("code")) WHERE "code" IS NOT NULL;

CREATE TABLE "app"."tour_product_day" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tour_product_id" UUID NOT NULL,
  "day_no" INTEGER NOT NULL,
  "title" TEXT,
  "meals" TEXT,
  "overnight" TEXT,
  "route" TEXT,
  "description_en" TEXT,
  "image_url" TEXT,
  CONSTRAINT "tour_product_day_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tour_product_day_tour_fk" FOREIGN KEY ("tour_product_id") REFERENCES "app"."tour_product"("id") ON DELETE CASCADE,
  CONSTRAINT "tour_product_day_no_chk" CHECK ("day_no" >= 1)
);
CREATE UNIQUE INDEX "tour_product_day_key" ON "app"."tour_product_day"("tour_product_id", "day_no");

-- Dịch vụ mẫu (tuỳ chọn). quantity / times NULL = tự tính theo số khách / số ngày lúc tạo báo giá (quote-auto.ts)
CREATE TABLE "app"."tour_product_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tour_product_id" UUID NOT NULL,
  -- NULL = dịch vụ chung cả tour
  "day_no" INTEGER,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "product_id" UUID,
  "category" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "unit" TEXT NOT NULL,
  -- Giá vốn cho dòng tự nhập (dòng danh mục lấy giá theo ngày + số khách lúc tạo báo giá)
  "unit_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "quantity" DECIMAL(10,2),
  "times" DECIMAL(10,2),
  "note" TEXT,
  CONSTRAINT "tour_product_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tour_product_line_tour_fk" FOREIGN KEY ("tour_product_id") REFERENCES "app"."tour_product"("id") ON DELETE CASCADE,
  CONSTRAINT "tour_product_line_product_fk" FOREIGN KEY ("product_id") REFERENCES "app"."product"("id") ON DELETE SET NULL,
  CONSTRAINT "tour_product_line_amount_chk" CHECK ("unit_cost" >= 0 AND ("quantity" IS NULL OR "quantity" >= 0) AND ("times" IS NULL OR "times" >= 0))
);
CREATE INDEX "tour_product_line_tour_idx" ON "app"."tour_product_line"("tour_product_id", "day_no", "sort");

-- Includes / Excludes / chuẩn bị / chính sách của tour (cùng loại với quote_block)
CREATE TABLE "app"."tour_product_block" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tour_product_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body_en" TEXT NOT NULL,
  "sort" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "tour_product_block_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tour_product_block_tour_fk" FOREIGN KEY ("tour_product_id") REFERENCES "app"."tour_product"("id") ON DELETE CASCADE,
  CONSTRAINT "tour_product_block_kind_chk" CHECK ("kind" IN ('INCLUDED', 'EXCLUDED', 'BEFORE_YOU_GO', 'POLICY'))
);
CREATE INDEX "tour_product_block_tour_idx" ON "app"."tour_product_block"("tour_product_id", "kind", "sort");

-- Request chọn tour (ô Ref package); ref_package (chữ tự do) giữ nguyên cho dữ liệu cũ
ALTER TABLE "app"."request" ADD COLUMN "tour_product_id" UUID;
ALTER TABLE "app"."request" ADD CONSTRAINT "request_tour_product_fk" FOREIGN KEY ("tour_product_id") REFERENCES "app"."tour_product"("id") ON DELETE SET NULL;

-- Báo giá soạn từ tour nào (thống kê)
ALTER TABLE "app"."quote" ADD COLUMN "source_tour_product_id" UUID;
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_source_tour_product_fk" FOREIGN KEY ("source_tour_product_id") REFERENCES "app"."tour_product"("id") ON DELETE SET NULL;
