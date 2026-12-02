-- Kế toán & quyết toán tour (F1–F3) — xem docs/SETTLEMENT.md
-- Chỉ THÊM bảng/cột (không đổi dữ liệu cũ, trừ map payment.method → quỹ và đánh dấu quyết toán legacy).
-- Mọi hành vi mới chỉ bật khi app.setting.value.features.settlement = true.

-- ---------- Quỹ / tài khoản tiền ----------
CREATE TABLE "app"."fin_account" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'VND',
  -- Tài khoản kế toán khi xuất MISA (1111, 1121, 1122, 1131…)
  "ledger_code" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "fin_account_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_account_kind_chk" CHECK ("kind" IN ('CASH', 'BANK', 'GATEWAY', 'POS', 'PERSONAL')),
  CONSTRAINT "fin_account_name_chk" CHECK (length(btrim("name")) > 0)
);
CREATE UNIQUE INDEX "fin_account_name_key" ON "app"."fin_account"(lower("name"));

INSERT INTO "app"."fin_account" ("name", "kind", "currency", "ledger_code", "sort") VALUES
  ('Tiền mặt văn phòng', 'CASH', 'VND', '1111', 10),
  ('TK công ty VND', 'BANK', 'VND', '1121', 20),
  ('TK công ty USD', 'BANK', 'USD', '1122', 30),
  ('OnePay', 'GATEWAY', 'VND', '1131', 40),
  ('9Pay', 'GATEWAY', 'VND', '1131', 50),
  ('Wise', 'GATEWAY', 'USD', '1131', 60),
  ('Western Union', 'GATEWAY', 'USD', '1131', 70),
  ('POS thẻ', 'POS', 'VND', '1131', 80),
  ('TK cá nhân', 'PERSONAL', 'VND', NULL, 90);

-- ---------- Thanh toán của khách: quỹ, phí, người thu ----------
ALTER TABLE "app"."payment"
  ADD COLUMN "account_id" UUID,
  ADD COLUMN "fee" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "collected_by_resource_id" UUID,
  ADD COLUMN "collected_by_user_id" UUID,
  ADD COLUMN "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD CONSTRAINT "payment_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "payment_collector_resource_fk" FOREIGN KEY ("collected_by_resource_id") REFERENCES "app"."resource"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "payment_collector_user_fk" FOREIGN KEY ("collected_by_user_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "payment_fee_chk" CHECK ("fee" >= 0);

-- Map phương thức cũ (chữ tự do) → quỹ
UPDATE "app"."payment" p SET "account_id" = a."id"
FROM "app"."fin_account" a
WHERE p."account_id" IS NULL AND p."method" IS NOT NULL AND a."name" = CASE
  WHEN p."method" ILIKE '%onepay%' THEN 'OnePay'
  WHEN p."method" ILIKE '%9pay%' THEN '9Pay'
  WHEN p."method" ILIKE '%wise%' THEN 'Wise'
  WHEN p."method" ILIKE '%western%' OR p."method" ILIKE '%weston%' THEN 'Western Union'
  WHEN p."method" ILIKE '%cá nhân%' OR p."method" ILIKE 'BT to %' THEN 'TK cá nhân'
  WHEN p."method" ILIKE '%bank%' OR p."method" ILIKE '%chuyển khoản%' THEN 'TK công ty VND'
  WHEN p."method" ILIKE '%cash%' OR p."method" ILIKE '%tiền mặt%' THEN 'Tiền mặt văn phòng'
  WHEN p."method" ILIKE '%pos%' OR p."method" ILIKE '%card%' OR p."method" ILIKE '%thẻ%' THEN 'POS thẻ'
END;

-- Trả NCC từ quỹ nào
ALTER TABLE "app"."supplier_payment"
  ADD COLUMN "account_id" UUID,
  ADD CONSTRAINT "supplier_payment_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE SET NULL;

-- ---------- Sổ guide: tạm ứng / chi hộ / nộp lại / bù thêm ----------
CREATE TABLE "app"."guide_ledger" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "resource_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "date" DATE NOT NULL,
  "account_id" UUID,
  "ops_service_id" UUID,
  "supplier_payment_id" UUID,
  "receipt_url" TEXT,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "guide_ledger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "guide_ledger_kind_chk" CHECK ("kind" IN ('ADVANCE', 'SPEND', 'RETURN', 'TOPUP')),
  CONSTRAINT "guide_ledger_amount_chk" CHECK ("amount" > 0),
  CONSTRAINT "guide_ledger_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "guide_ledger_resource_fk" FOREIGN KEY ("resource_id") REFERENCES "app"."resource"("id") ON DELETE RESTRICT,
  CONSTRAINT "guide_ledger_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE SET NULL,
  CONSTRAINT "guide_ledger_service_fk" FOREIGN KEY ("ops_service_id") REFERENCES "app"."ops_service"("id") ON DELETE SET NULL,
  CONSTRAINT "guide_ledger_supplier_payment_fk" FOREIGN KEY ("supplier_payment_id") REFERENCES "app"."supplier_payment"("id") ON DELETE SET NULL
);
CREATE INDEX "guide_ledger_booking_idx" ON "app"."guide_ledger"("booking_id");
CREATE INDEX "guide_ledger_resource_idx" ON "app"."guide_ledger"("resource_id");

-- ---------- Dự toán (snapshot khi gửi điều hành) ----------
CREATE TABLE "app"."booking_budget" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "price" DECIMAL(14,2) NOT NULL,
  "cost" DECIMAL(14,2) NOT NULL,
  "lines" JSONB NOT NULL DEFAULT '[]',
  "source" TEXT NOT NULL DEFAULT 'SEND_TO_OPS',
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "booking_budget_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_budget_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "booking_budget_booking_key" ON "app"."booking_budget"("booking_id");

-- Booking đang điều (chưa có dự toán): chụp chi phí hiện có làm dự toán
INSERT INTO "app"."booking_budget" ("booking_id", "price", "cost", "lines", "source")
SELECT b."id",
       b."land_tour_vn" + b."land_tour_intl" + b."airfare",
       COALESCE((SELECT sum(s."unit_price" * s."quantity") FROM "app"."ops_service" s WHERE s."booking_id" = b."id" AND s."status" <> 'CANCELLED'), 0),
       COALESCE((SELECT jsonb_agg(jsonb_build_object('category', s."category", 'description', s."description", 'supplierName', s."supplier_name", 'amount', s."unit_price" * s."quantity"))
                 FROM "app"."ops_service" s WHERE s."booking_id" = b."id" AND s."status" <> 'CANCELLED'), '[]'::jsonb),
       'MIGRATION'
FROM "app"."booking" b
WHERE b."ops_status" = 'IN_PROGRESS';

-- ---------- Phát sinh: thu thêm / giảm giá / phí huỷ ----------
CREATE TABLE "app"."booking_adjustment" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "date" DATE NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "booking_adjustment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_adjustment_kind_chk" CHECK ("kind" IN ('EXTRA', 'DISCOUNT', 'CANCEL_FEE')),
  CONSTRAINT "booking_adjustment_amount_chk" CHECK ("amount" > 0),
  CONSTRAINT "booking_adjustment_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE INDEX "booking_adjustment_booking_idx" ON "app"."booking_adjustment"("booking_id");

-- ---------- Trạng thái quyết toán + hoá đơn đầu ra trên booking ----------
ALTER TABLE "app"."booking"
  ADD COLUMN "settlement_status" TEXT NOT NULL DEFAULT 'OPEN',
  ADD COLUMN "settlement_submitted_at" TIMESTAMPTZ,
  ADD COLUMN "settlement_submitted_by_id" UUID,
  ADD COLUMN "settled_at" TIMESTAMPTZ,
  ADD COLUMN "settled_by_id" UUID,
  ADD COLUMN "settlement_snapshot" JSONB,
  ADD COLUMN "settlement_legacy" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "settlement_note" TEXT,
  -- F3: khách lấy hoá đơn VAT? NULL = chưa rõ
  ADD COLUMN "vat_required" BOOLEAN,
  ADD COLUMN "invoice_buyer_name" TEXT,
  ADD COLUMN "invoice_tax_code" TEXT,
  ADD COLUMN "invoice_address" TEXT,
  ADD COLUMN "invoice_email" TEXT,
  ADD CONSTRAINT "booking_settlement_status_chk" CHECK ("settlement_status" IN ('OPEN', 'SUBMITTED', 'APPROVED'));

-- Tour đã điều xong và đã kết thúc trước khi có quy trình: coi như đã quyết toán trên sổ cũ
UPDATE "app"."booking"
SET "settlement_status" = 'APPROVED', "settlement_legacy" = true, "settled_at" = now(), "settlement_note" = 'Quyết toán trên sổ cũ (trước khi dùng app)'
WHERE "ops_status" = 'COMPLETED' AND "end_date" < CURRENT_DATE;

-- ---------- Hoá đơn ----------
CREATE TABLE "app"."sales_invoice" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "invoice_no" TEXT NOT NULL,
  "invoice_date" DATE NOT NULL,
  -- Tổng thanh toán (gồm VAT)
  "amount" DECIMAL(14,2) NOT NULL,
  "vat_rate" DECIMAL(5,2) NOT NULL DEFAULT 8,
  "vat_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "sales_invoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_invoice_amount_chk" CHECK ("amount" >= 0 AND "vat_amount" >= 0),
  CONSTRAINT "sales_invoice_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE INDEX "sales_invoice_booking_idx" ON "app"."sales_invoice"("booking_id");

-- Hoá đơn đầu vào: giá trị + thuế trên hoá đơn NCC
ALTER TABLE "app"."ops_service"
  ADD COLUMN "invoice_amount" DECIMAL(14,2),
  ADD COLUMN "invoice_vat_amount" DECIMAL(14,2);

-- ---------- F2: kỳ kế toán, bút toán quỹ, số dư sao kê ----------
CREATE TABLE "app"."fin_period" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "month" TEXT NOT NULL,
  "locked_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "locked_by_id" UUID,
  "note" TEXT,
  CONSTRAINT "fin_period_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_period_month_chk" CHECK ("month" ~ '^\d{4}-\d{2}$')
);
CREATE UNIQUE INDEX "fin_period_month_key" ON "app"."fin_period"("month");

-- Thu/chi khác ngoài booking: số dư đầu kỳ, chuyển quỹ, thu/chi khác (dấu: + vào quỹ, − ra quỹ)
CREATE TABLE "app"."fin_entry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "transfer_id" UUID,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "fin_entry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_entry_kind_chk" CHECK ("kind" IN ('OPENING', 'TRANSFER', 'OTHER_IN', 'OTHER_OUT', 'BANK_FEE')),
  CONSTRAINT "fin_entry_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE RESTRICT
);
CREATE INDEX "fin_entry_account_idx" ON "app"."fin_entry"("account_id", "date");

CREATE TABLE "app"."fin_statement" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "balance" DECIMAL(14,2) NOT NULL,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "fin_statement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_statement_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "fin_statement_key" ON "app"."fin_statement"("account_id", "date");

ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED', 'SUPPLIER_REPLY', 'BOOKING_CHANGED', 'SETTLEMENT'));
