-- Xoá bảng tiền / quyết toán của module Kế toán cũ (đã gỡ khỏi code). Người dùng xác nhận xoá 12/2026.
-- Tiền khách (payment) đã chép sang fin_txn ở 0134; các bảng còn lại không còn được app đọc / ghi.
DROP TABLE IF EXISTS "app"."guide_ledger";
DROP TABLE IF EXISTS "app"."supplier_payment";
DROP TABLE IF EXISTS "app"."payment";
DROP TABLE IF EXISTS "app"."fin_entry";
DROP TABLE IF EXISTS "app"."fin_statement";
DROP TABLE IF EXISTS "app"."fin_period";
DROP TABLE IF EXISTS "app"."sales_invoice";
DROP TABLE IF EXISTS "app"."booking_budget";
DROP TABLE IF EXISTS "app"."booking_adjustment";
ALTER TABLE "app"."booking"
  DROP COLUMN IF EXISTS "settlement_legacy",
  DROP COLUMN IF EXISTS "settlement_snapshot",
  DROP COLUMN IF EXISTS "settlement_submitted_at",
  DROP COLUMN IF EXISTS "settlement_submitted_by_id",
  DROP COLUMN IF EXISTS "settlement_note",
  DROP COLUMN IF EXISTS "settlement_status";
