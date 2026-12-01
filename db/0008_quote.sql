-- D2: Báo giá theo bản sửa (RV1, RV2…) gắn với request.
-- Dòng dịch vụ lưu SNAPSHOT tên + đơn giá lúc báo: đổi giá danh mục không làm đổi báo giá đã có.

CREATE TABLE "app"."quote" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  -- DRAFT (nháp) · SENT (đã gửi khách, khoá) · ACCEPTED (khách chốt) · DECLINED (không dùng)
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "title" TEXT,
  "start_date" DATE,
  "adults" INTEGER NOT NULL DEFAULT 2,
  "children" INTEGER NOT NULL DEFAULT 0,
  "rooms" INTEGER NOT NULL DEFAULT 1,
  -- % lợi nhuận trên giá bán theo nhóm
  "margin_land" DECIMAL(5,2) NOT NULL DEFAULT 17,
  "margin_flight" DECIMAL(5,2) NOT NULL DEFAULT 8,
  "margin_overseas" DECIMAL(5,2) NOT NULL DEFAULT 10,
  "usd_rate" DECIMAL(10,2) NOT NULL DEFAULT 25500,
  "single_supplement" DECIMAL(14,2),
  "note" TEXT,
  -- Tổng tính lúc lưu (để danh sách / báo cáo không phải tính lại)
  "total_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "total_price" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "price_per_pax" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "price_per_pax_usd" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "sent_at" TIMESTAMPTZ,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quote_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE,
  CONSTRAINT "quote_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "quote_status_chk" CHECK ("status" IN ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED')),
  CONSTRAINT "quote_pax_chk" CHECK ("adults" >= 1 AND "children" >= 0 AND "rooms" >= 0),
  CONSTRAINT "quote_margin_chk" CHECK ("margin_land" < 100 AND "margin_flight" < 100 AND "margin_overseas" < 100)
);
CREATE UNIQUE INDEX "quote_request_revision_key" ON "app"."quote"("request_id", "revision");

CREATE TABLE "app"."quote_day" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quote_id" UUID NOT NULL,
  "day_no" INTEGER NOT NULL,
  "title" TEXT,
  "meals" TEXT,
  "overnight" TEXT,
  "description_en" TEXT,
  CONSTRAINT "quote_day_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quote_day_quote_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE CASCADE,
  CONSTRAINT "quote_day_no_chk" CHECK ("day_no" >= 1)
);
CREATE UNIQUE INDEX "quote_day_key" ON "app"."quote_day"("quote_id", "day_no");

CREATE TABLE "app"."quote_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quote_id" UUID NOT NULL,
  -- Ngày thứ mấy; NULL = dịch vụ chung cả tour (bảo hiểm, eVisa…)
  "day_no" INTEGER,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "product_id" UUID,
  "category" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "unit" TEXT NOT NULL,
  "unit_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "times" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "note" TEXT,
  CONSTRAINT "quote_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quote_line_quote_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE CASCADE,
  CONSTRAINT "quote_line_product_fk" FOREIGN KEY ("product_id") REFERENCES "app"."product"("id") ON DELETE SET NULL,
  CONSTRAINT "quote_line_amount_chk" CHECK ("unit_cost" >= 0 AND "quantity" >= 0 AND "times" >= 0)
);
CREATE INDEX "quote_line_quote_idx" ON "app"."quote_line"("quote_id", "day_no", "sort");

-- Booking được tạo từ báo giá nào (cột đã có sẵn từ MVP)
ALTER TABLE "app"."booking"
  ADD CONSTRAINT "booking_accepted_quote_fk" FOREIGN KEY ("accepted_quote_id") REFERENCES "app"."quote"("id") ON DELETE SET NULL;
