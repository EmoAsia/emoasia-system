-- EmoAsia System — schema khởi tạo (đã áp dụng lên Supabase: migration "0001_init").
-- Mọi bảng có id UUID; quan hệ theo id, không theo code (D8). Bảng nằm trong schema "app",
-- không mở qua Supabase Data API — chỉ server truy cập bằng role riêng (emo_app).
CREATE SCHEMA IF NOT EXISTS "app";

CREATE TABLE "app"."app_user" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "sales_code" TEXT,
    "code_tag" TEXT,
    "rate_solo" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "rate_pair_main" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "rate_pair_sub" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "kpi_target" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "login_methods" TEXT[] DEFAULT ARRAY['google']::TEXT[],
    "password_hash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."request" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT,
    "sales_id" UUID,
    "customer_name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "nationality" TEXT,
    "ref_package" TEXT,
    "travel_date_text" TEXT,
    "travel_start" DATE,
    "customer_type" TEXT,
    "received_at" DATE NOT NULL,
    "pax" INTEGER,
    "days" INTEGER,
    "star" TEXT,
    "customer_notes" TEXT,
    "lead_notes" TEXT,
    "source" TEXT,
    "quote_sent_at" DATE,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "next_follow_up_at" DATE,
    "lost_reason" TEXT,
    "booking_id" UUID,
    "legacy_source" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "request_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."follow_up" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "feedback" TEXT NOT NULL,
    "by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "follow_up_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."document_link" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID,
    "booking_id" UUID,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "url" TEXT NOT NULL,
    "created_at" DATE NOT NULL,
    CONSTRAINT "document_link_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."booking" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "request_id" UUID,
    "sales_id" UUID NOT NULL,
    "support_sales_id" UUID,
    "customer_name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "nationality" TEXT,
    "adults" INTEGER NOT NULL DEFAULT 0,
    "children" INTEGER NOT NULL DEFAULT 0,
    "closed_at" DATE NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "land_tour_vn" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "land_tour_intl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "airfare" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "ops_status" TEXT NOT NULL DEFAULT 'NOT_SENT',
    "sent_to_ops_at" DATE,
    "ops_completed_at" DATE,
    "ops_completed_by_id" UUID,
    "bkk_status" TEXT,
    "cut_off_date" DATE,
    "flights_info" TEXT,
    "visa_info" TEXT,
    "dietary" TEXT,
    "other_notes" TEXT,
    "vat_note" TEXT,
    "commission_snapshot" JSONB,
    "accepted_quote_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "booking_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "original_amount" DECIMAL(14,2),
    "fx_rate" DECIMAL(14,4),
    "method" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'DEPOSIT',
    "note" TEXT,
    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."traveller" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sex" TEXT,
    "dob" TEXT,
    "passport_no" TEXT,
    "nationality" TEXT,
    "passport_expiry" TEXT,
    "note" TEXT,
    CONSTRAINT "traveller_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."ops_service" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "supplier_id" UUID,
    "supplier_name" TEXT,
    "date" DATE,
    "check_out" DATE,
    "region" TEXT,
    "description" TEXT NOT NULL,
    "detail" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "booking_ref" TEXT,
    "contact_info" TEXT,
    "unit_price" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
    "vat" TEXT,
    "note" TEXT,
    "product_id" UUID,
    "quote_line_id" UUID,
    CONSTRAINT "ops_service_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."supplier_payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ops_service_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "note" TEXT,
    CONSTRAINT "supplier_payment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."ops_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "content" TEXT NOT NULL,
    "by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ops_log_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."kpi_tier" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "min_revenue" DECIMAL(14,2) NOT NULL,
    "bonus" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bonus_percent" DECIMAL(6,2) NOT NULL DEFAULT 0,
    CONSTRAINT "kpi_tier_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."setting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "value" JSONB NOT NULL,
    CONSTRAINT "setting_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "app"."audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID,
    "entity" TEXT NOT NULL,
    "entity_id" UUID,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "app_user_email_key" ON "app"."app_user"("email");
CREATE INDEX "request_sales_id_received_at_idx" ON "app"."request"("sales_id", "received_at");
CREATE INDEX "request_next_follow_up_at_idx" ON "app"."request"("next_follow_up_at");
CREATE INDEX "follow_up_request_id_idx" ON "app"."follow_up"("request_id");
CREATE INDEX "booking_end_date_idx" ON "app"."booking"("end_date");
CREATE INDEX "booking_sales_id_idx" ON "app"."booking"("sales_id");
CREATE INDEX "payment_booking_id_idx" ON "app"."payment"("booking_id");
CREATE INDEX "traveller_booking_id_idx" ON "app"."traveller"("booking_id");
CREATE INDEX "ops_service_booking_id_idx" ON "app"."ops_service"("booking_id");
CREATE INDEX "supplier_payment_ops_service_id_idx" ON "app"."supplier_payment"("ops_service_id");
CREATE INDEX "ops_log_booking_id_idx" ON "app"."ops_log"("booking_id");
CREATE INDEX "audit_log_entity_entity_id_idx" ON "app"."audit_log"("entity", "entity_id");

ALTER TABLE "app"."request" ADD CONSTRAINT "request_sales_fk" FOREIGN KEY ("sales_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."request" ADD CONSTRAINT "request_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE SET NULL;
ALTER TABLE "app"."follow_up" ADD CONSTRAINT "follow_up_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE;
ALTER TABLE "app"."follow_up" ADD CONSTRAINT "follow_up_by_fk" FOREIGN KEY ("by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."document_link" ADD CONSTRAINT "document_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE;
ALTER TABLE "app"."document_link" ADD CONSTRAINT "document_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE SET NULL;
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_sales_fk" FOREIGN KEY ("sales_id") REFERENCES "app"."app_user"("id");
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_support_fk" FOREIGN KEY ("support_sales_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_ops_by_fk" FOREIGN KEY ("ops_completed_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."payment" ADD CONSTRAINT "payment_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
ALTER TABLE "app"."traveller" ADD CONSTRAINT "traveller_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
ALTER TABLE "app"."ops_service" ADD CONSTRAINT "ops_service_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
ALTER TABLE "app"."supplier_payment" ADD CONSTRAINT "supplier_payment_service_fk" FOREIGN KEY ("ops_service_id") REFERENCES "app"."ops_service"("id") ON DELETE CASCADE;
ALTER TABLE "app"."ops_log" ADD CONSTRAINT "ops_log_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
ALTER TABLE "app"."ops_log" ADD CONSTRAINT "ops_log_by_fk" FOREIGN KEY ("by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."audit_log" ADD CONSTRAINT "audit_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;

-- Code tour không trùng giữa các booking đang hoạt động (code đổi được, không phải khoá)
CREATE UNIQUE INDEX "booking_code_active_key" ON "app"."booking" ("code") WHERE "status" <> 'CANCELLED';

-- Schema "app" không mở qua Supabase Data API
REVOKE ALL ON SCHEMA "app" FROM anon, authenticated;
