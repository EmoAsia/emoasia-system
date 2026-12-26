-- Tiền ra (12/2026): NCC hoàn tiền, trả trước NCC, hoàn tiền khách qua đề nghị, quyết toán guide.
-- Chạy lại được nhiều lần.

-- NCC hoàn tiền: giao dịch SUPPLIER_REFUND gắn dịch vụ, trừ vào số đã trả của dịch vụ đó
ALTER TABLE "app"."fin_txn" DROP CONSTRAINT IF EXISTS "fin_txn_kind_chk";
ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_kind_chk" CHECK ("kind" IN (
  'CUSTOMER_IN', 'CUSTOMER_REFUND', 'SUPPLIER_PAY', 'SUPPLIER_REFUND', 'EXPENSE', 'INCOME', 'TRANSFER', 'GUIDE_ADVANCE', 'GUIDE_SPEND', 'GUIDE_RETURN'));
ALTER TABLE "app"."fin_txn" DROP CONSTRAINT IF EXISTS "fin_txn_supplier_chk";
ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_supplier_chk" CHECK ("kind" NOT IN ('SUPPLIER_PAY', 'SUPPLIER_REFUND') OR "ops_service_id" IS NOT NULL);

-- Trả trước NCC = quỹ riêng của NCC đó (nạp = chuyển quỹ, dùng = trả NCC từ quỹ này, NCC giữ tiền hoàn = NCC hoàn vào quỹ này)
ALTER TABLE "app"."fin_account" ADD COLUMN IF NOT EXISTS "supplier_id" UUID;
ALTER TABLE "app"."fin_account" DROP CONSTRAINT IF EXISTS "fin_account_supplier_fk";
ALTER TABLE "app"."fin_account" ADD CONSTRAINT "fin_account_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE RESTRICT;
ALTER TABLE "app"."fin_account" DROP CONSTRAINT IF EXISTS "fin_account_kind_chk";
ALTER TABLE "app"."fin_account" ADD CONSTRAINT "fin_account_kind_chk" CHECK ("kind" IN ('CASH', 'BANK', 'GATEWAY', 'POS', 'PERSONAL', 'PREPAID'));
ALTER TABLE "app"."fin_account" DROP CONSTRAINT IF EXISTS "fin_account_prepaid_chk";
ALTER TABLE "app"."fin_account" ADD CONSTRAINT "fin_account_prepaid_chk" CHECK (("kind" = 'PREPAID') = ("supplier_id" IS NOT NULL) AND ("supplier_id" IS NULL OR "currency" = 'VND'));
CREATE UNIQUE INDEX IF NOT EXISTS "fin_account_supplier_key" ON "app"."fin_account"("supplier_id") WHERE "supplier_id" IS NOT NULL;

-- Đề nghị: REFUND hoàn tiền khách · SETTLE chi bù guide sau quyết toán; nơi nhận tiền ghi ngay trên đề nghị (khách, guide không có hồ sơ ngân hàng)
ALTER TABLE "app"."payment_request" DROP CONSTRAINT IF EXISTS "payment_request_kind_check";
ALTER TABLE "app"."payment_request" ADD CONSTRAINT "payment_request_kind_check" CHECK ("kind" IN ('DEPOSIT', 'FULL', 'ADVANCE', 'SETTLE', 'REFUND'));
ALTER TABLE "app"."payment_request" ADD COLUMN IF NOT EXISTS "payee_info" TEXT;
ALTER TABLE "app"."payment_request" ADD COLUMN IF NOT EXISTS "original_amount" DECIMAL(14,2);
ALTER TABLE "app"."payment_request" ADD COLUMN IF NOT EXISTS "fx_rate" DECIMAL(14,4);
ALTER TABLE "app"."payment_request" ADD COLUMN IF NOT EXISTS "invoice_id" UUID;
