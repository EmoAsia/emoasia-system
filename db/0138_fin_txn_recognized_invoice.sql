-- Thu chi (docs/ACCOUNTING-BASIC.md): Chi / Thu khác có
--  • tháng ghi nhận (YYYY-MM) tách khỏi ngày giao dịch — Báo cáo tháng tính theo tháng này (NULL = theo ngày giao dịch);
--  • đánh dấu có hoá đơn / chứng từ (NULL = chưa ghi).
-- Chỉ cộng thêm cột, không đổi dữ liệu cũ.
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "recognized_month" TEXT;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "has_invoice" BOOLEAN;
DO $$ BEGIN
  ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_recognized_month_chk" CHECK ("recognized_month" IS NULL OR "recognized_month" ~ '^\d{4}-(0[1-9]|1[0-2])$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
