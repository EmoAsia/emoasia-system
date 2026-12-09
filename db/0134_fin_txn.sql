-- Module Tài chính mới (docs/ACCOUNTING-BASIC.md, GĐ1–6): một bảng giao dịch tiền duy nhất `fin_txn`
-- thay cho payment + supplier_payment + guide_ledger + fin_entry. Mọi khoản ghi qua recordTxn() (src/lib/data/fin-txn.ts).
-- Bảng cũ giữ nguyên (chỉ cộng thêm); app không đọc / ghi bảng cũ nữa.

CREATE TABLE "app"."fin_txn" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "date" DATE NOT NULL,
  -- CUSTOMER_IN tiền khách trả · CUSTOMER_REFUND hoàn tiền khách · SUPPLIER_PAY trả NCC · EXPENSE chi công ty · INCOME thu khác
  -- TRANSFER chuyển quỹ · GUIDE_ADVANCE tạm ứng guide · GUIDE_SPEND guide chi từ tạm ứng (không qua quỹ) · GUIDE_RETURN guide hoàn ứng
  "kind" TEXT NOT NULL,
  -- Quỹ (TRANSFER: quỹ chuyển đi); NULL = chưa ghi quỹ
  "account_id" UUID,
  "to_account_id" UUID,
  -- Luôn quy ra VND, > 0 (chiều tiền theo kind)
  "amount" DECIMAL(14,2) NOT NULL,
  -- Tiền gốc + tỷ giá (giao dịch USD)
  "currency" TEXT NOT NULL DEFAULT 'VND',
  "original_amount" DECIMAL(14,2),
  "fx_rate" DECIMAL(14,4),
  "method" TEXT,
  -- Tiền khách: DEPOSIT / BALANCE
  "pay_kind" TEXT,
  "category_id" UUID,
  "booking_id" UUID,
  "ops_service_id" UUID,
  "invoice_id" UUID,
  -- Guide (tạm ứng / chi / hoàn ứng)
  "resource_id" UUID,
  -- Trả NCC gộp: các dòng cùng lô
  "batch_id" UUID,
  -- Mã giao dịch ngân hàng / OnePay (đối chiếu sao kê sau này)
  "ref" TEXT,
  "counterparty" TEXT,
  "note" TEXT,
  -- Không xoá cứng: huỷ + lý do (audit_log)
  "voided_at" TIMESTAMPTZ,
  "voided_by_id" UUID,
  "void_reason" TEXT,
  -- Chuẩn bị khoá kỳ (module Kế toán sau này)
  "period_locked_at" TIMESTAMPTZ,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ,
  CONSTRAINT "fin_txn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fin_txn_kind_chk" CHECK ("kind" IN ('CUSTOMER_IN', 'CUSTOMER_REFUND', 'SUPPLIER_PAY', 'EXPENSE', 'INCOME', 'TRANSFER', 'GUIDE_ADVANCE', 'GUIDE_SPEND', 'GUIDE_RETURN')),
  CONSTRAINT "fin_txn_amount_chk" CHECK ("amount" > 0),
  CONSTRAINT "fin_txn_currency_chk" CHECK ("currency" IN ('VND', 'USD')),
  CONSTRAINT "fin_txn_transfer_chk" CHECK ("kind" <> 'TRANSFER' OR ("account_id" IS NOT NULL AND "to_account_id" IS NOT NULL AND "account_id" <> "to_account_id")),
  CONSTRAINT "fin_txn_customer_chk" CHECK ("kind" NOT IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') OR "booking_id" IS NOT NULL),
  CONSTRAINT "fin_txn_supplier_chk" CHECK ("kind" <> 'SUPPLIER_PAY' OR "ops_service_id" IS NOT NULL),
  CONSTRAINT "fin_txn_guide_chk" CHECK ("kind" NOT IN ('GUIDE_ADVANCE', 'GUIDE_SPEND', 'GUIDE_RETURN') OR "resource_id" IS NOT NULL),
  CONSTRAINT "fin_txn_account_fk" FOREIGN KEY ("account_id") REFERENCES "app"."fin_account"("id") ON DELETE RESTRICT,
  CONSTRAINT "fin_txn_to_account_fk" FOREIGN KEY ("to_account_id") REFERENCES "app"."fin_account"("id") ON DELETE RESTRICT,
  CONSTRAINT "fin_txn_category_fk" FOREIGN KEY ("category_id") REFERENCES "app"."fin_category"("id") ON DELETE RESTRICT,
  CONSTRAINT "fin_txn_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "fin_txn_service_fk" FOREIGN KEY ("ops_service_id") REFERENCES "app"."ops_service"("id") ON DELETE CASCADE,
  CONSTRAINT "fin_txn_invoice_fk" FOREIGN KEY ("invoice_id") REFERENCES "app"."customer_invoice"("id") ON DELETE SET NULL,
  CONSTRAINT "fin_txn_resource_fk" FOREIGN KEY ("resource_id") REFERENCES "app"."resource"("id") ON DELETE RESTRICT,
  CONSTRAINT "fin_txn_created_by_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "fin_txn_voided_by_fk" FOREIGN KEY ("voided_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL
);
CREATE INDEX "fin_txn_date_idx" ON "app"."fin_txn"("date");
CREATE INDEX "fin_txn_booking_idx" ON "app"."fin_txn"("booking_id");
CREATE INDEX "fin_txn_service_idx" ON "app"."fin_txn"("ops_service_id");
CREATE INDEX "fin_txn_batch_idx" ON "app"."fin_txn"("batch_id");

-- Quỹ: người giữ + số dư đầu kỳ tại ngày bắt đầu (không import sheet cũ)
ALTER TABLE "app"."fin_account"
  ADD COLUMN "holder" TEXT,
  ADD COLUMN "opening_balance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "opening_date" DATE;

-- Chốt tour: số liệu chụp lúc chốt + lý do mở lại gần nhất; số HĐ VAT đầu ra (chỉ ghi số)
ALTER TABLE "app"."booking"
  ADD COLUMN "close_snapshot" JSONB,
  ADD COLUMN "vat_invoice_no" TEXT;

-- Chuyển dữ liệu tiền đang có (giữ id). Chạy lại được: bỏ qua dòng đã chuyển.
INSERT INTO "app"."fin_txn" ("id", "date", "kind", "account_id", "amount", "currency", "original_amount", "fx_rate", "method", "pay_kind", "booking_id", "invoice_id", "note")
SELECT p."id", p."date", CASE WHEN p."kind" = 'REFUND' THEN 'CUSTOMER_REFUND' ELSE 'CUSTOMER_IN' END, p."account_id", abs(p."amount"),
       CASE WHEN p."currency" = 'USD' THEN 'USD' ELSE 'VND' END, p."original_amount", p."fx_rate", p."method",
       CASE WHEN p."kind" = 'REFUND' THEN NULL ELSE p."kind" END, p."booking_id", p."invoice_id", p."note"
FROM "app"."payment" p
WHERE p."amount" <> 0 AND NOT EXISTS (SELECT 1 FROM "app"."fin_txn" t WHERE t."id" = p."id");

INSERT INTO "app"."fin_txn" ("id", "date", "kind", "account_id", "amount", "method", "booking_id", "ops_service_id", "batch_id", "note", "created_by_id")
SELECT sp."id", sp."date", 'SUPPLIER_PAY', sp."account_id", abs(sp."amount"), sp."method", s."booking_id", sp."ops_service_id", sp."batch_id", sp."note", sp."created_by_id"
FROM "app"."supplier_payment" sp JOIN "app"."ops_service" s ON s."id" = sp."ops_service_id"
WHERE sp."amount" <> 0 AND NOT EXISTS (SELECT 1 FROM "app"."fin_txn" t WHERE t."id" = sp."id");
