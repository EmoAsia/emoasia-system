-- D22 GĐ1 — Nhà cung cấp chuẩn: mã, loại, trạng thái, điều khoản thanh toán có cấu trúc;
-- người liên hệ, tài khoản ngân hàng (xác minh), hợp đồng. Xem docs/CATALOG.md.
-- Chỉ cộng thêm: cột cũ (category, contact_name, phone, email, bank_info) giữ nguyên, không dùng nữa ở giao diện mới.

ALTER TABLE "app"."supplier"
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  ADD COLUMN IF NOT EXISTS "legal_name" TEXT,
  ADD COLUMN IF NOT EXISTS "tax_code" TEXT,
  -- HOTEL, CRUISE, TRANSPORT, GUIDE, RESTAURANT, ATTRACTION, TOUR_OPERATOR, TICKETING, OVERSEAS_DMC, INSURANCE, OTHER
  ADD COLUMN IF NOT EXISTS "types" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  -- DRAFT (tạo nhanh, thiếu thông tin) · ACTIVE · INACTIVE · BLOCKED
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "city_id" UUID,
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "website" TEXT,
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'VND',
  -- PREPAY · ON_SERVICE · AFTER_SERVICE · MONTHLY
  ADD COLUMN IF NOT EXISTS "payment_method" TEXT,
  ADD COLUMN IF NOT EXISTS "payment_days" INTEGER,
  ADD COLUMN IF NOT EXISTS "deposit_pct" DECIMAL(5,2),
  ADD COLUMN IF NOT EXISTS "rating" INTEGER,
  ADD COLUMN IF NOT EXISTS "created_by_id" UUID;

-- Mã cho NCC đã có: NCC-0001… (đổi được trong app); NCC tạo mới nhận mã gợi ý từ app, mặc định ngẫu nhiên nếu nơi khác chèn thiếu
UPDATE "app"."supplier" s SET "code" = 'NCC-' || lpad(x.n::text, 4, '0')
FROM (SELECT id, row_number() OVER (ORDER BY created_at, name) AS n FROM "app"."supplier") x
WHERE s.id = x.id AND s."code" IS NULL;
ALTER TABLE "app"."supplier" ALTER COLUMN "code" SET DEFAULT ('NCC-' || upper(substr(md5(random()::text), 1, 6)));
ALTER TABLE "app"."supplier" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_code_key" ON "app"."supplier"(upper("code"));

UPDATE "app"."supplier" SET "types" = ARRAY[CASE "category"
    WHEN 'TRANSPORT' THEN 'TRANSPORT' WHEN 'HOTEL' THEN 'HOTEL' WHEN 'CRUISE' THEN 'CRUISE' WHEN 'GUIDE' THEN 'GUIDE'
    WHEN 'TICKET' THEN 'ATTRACTION' WHEN 'MEAL' THEN 'RESTAURANT' WHEN 'JOIN_TOUR' THEN 'TOUR_OPERATOR' WHEN 'FLIGHT' THEN 'TICKETING'
    WHEN 'OVERSEAS_TOUR' THEN 'OVERSEAS_DMC' WHEN 'INSURANCE' THEN 'INSURANCE' ELSE 'OTHER' END]
WHERE cardinality("types") = 0 AND "category" IS NOT NULL;
UPDATE "app"."supplier" SET "status" = 'INACTIVE' WHERE NOT "active" AND "status" = 'ACTIVE';

ALTER TABLE "app"."supplier" DROP CONSTRAINT IF EXISTS "supplier_status_chk";
ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_status_chk" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'INACTIVE', 'BLOCKED'));
ALTER TABLE "app"."supplier" DROP CONSTRAINT IF EXISTS "supplier_payment_method_chk";
ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_payment_method_chk" CHECK ("payment_method" IS NULL OR "payment_method" IN ('PREPAY', 'ON_SERVICE', 'AFTER_SERVICE', 'MONTHLY'));
ALTER TABLE "app"."supplier" DROP CONSTRAINT IF EXISTS "supplier_currency_chk";
ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_currency_chk" CHECK ("currency" IN ('VND', 'USD'));
ALTER TABLE "app"."supplier" DROP CONSTRAINT IF EXISTS "supplier_city_fk";
ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_city_fk" FOREIGN KEY ("city_id") REFERENCES "app"."city"("id") ON DELETE SET NULL;
ALTER TABLE "app"."supplier" DROP CONSTRAINT IF EXISTS "supplier_created_by_fk";
ALTER TABLE "app"."supplier" ADD CONSTRAINT "supplier_created_by_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS "app"."supplier_contact" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "supplier_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  -- SALES · RESERVATION · ACCOUNTING · OPERATION · OTHER
  "role" TEXT NOT NULL DEFAULT 'RESERVATION',
  "phone" TEXT,
  "email" TEXT,
  "whatsapp" TEXT,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_contact_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_contact_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE,
  CONSTRAINT "supplier_contact_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "supplier_contact_role_chk" CHECK ("role" IN ('SALES', 'RESERVATION', 'ACCOUNTING', 'OPERATION', 'OTHER'))
);
CREATE INDEX IF NOT EXISTS "supplier_contact_supplier_idx" ON "app"."supplier_contact"("supplier_id");

-- Chép liên hệ cũ (1 người / NCC) thành người liên hệ chính
INSERT INTO "app"."supplier_contact" ("supplier_id", "name", "role", "phone", "email", "is_primary")
SELECT s.id, COALESCE(NULLIF(btrim(s.contact_name), ''), s.name), 'RESERVATION', NULLIF(btrim(s.phone), ''), NULLIF(btrim(s.email), ''), true
FROM "app"."supplier" s
WHERE (NULLIF(btrim(s.contact_name), '') IS NOT NULL OR NULLIF(btrim(s.phone), '') IS NOT NULL OR NULLIF(btrim(s.email), '') IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "app"."supplier_contact" c WHERE c.supplier_id = s.id);

CREATE TABLE IF NOT EXISTS "app"."supplier_bank_account" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "supplier_id" UUID NOT NULL,
  "bank_name" TEXT NOT NULL,
  "account_no" TEXT NOT NULL,
  "account_name" TEXT,
  "branch" TEXT,
  "currency" TEXT NOT NULL DEFAULT 'VND',
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "note" TEXT,
  -- Kế toán xác minh; sửa số tài khoản → bỏ xác minh
  "verified_by_id" UUID,
  "verified_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_bank_account_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_bank_account_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE,
  CONSTRAINT "supplier_bank_account_verified_by_fk" FOREIGN KEY ("verified_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "supplier_bank_account_currency_chk" CHECK ("currency" IN ('VND', 'USD'))
);
CREATE INDEX IF NOT EXISTS "supplier_bank_account_supplier_idx" ON "app"."supplier_bank_account"("supplier_id");

CREATE TABLE IF NOT EXISTS "app"."supplier_contract" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "supplier_id" UUID NOT NULL,
  "title" TEXT,
  "valid_from" DATE NOT NULL,
  "valid_to" DATE NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'VND',
  "file_url" TEXT,
  "cancellation_policy" TEXT,
  "child_policy" TEXT,
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supplier_contract_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_contract_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE CASCADE,
  CONSTRAINT "supplier_contract_range_chk" CHECK ("valid_to" >= "valid_from"),
  CONSTRAINT "supplier_contract_currency_chk" CHECK ("currency" IN ('VND', 'USD'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_contract_code_key" ON "app"."supplier_contract"(upper("code"));
CREATE INDEX IF NOT EXISTS "supplier_contract_supplier_idx" ON "app"."supplier_contract"("supplier_id", "valid_to");
