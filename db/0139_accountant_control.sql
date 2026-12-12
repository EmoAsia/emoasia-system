-- Kế toán kiểm soát điều hành (docs/ACCOUNTING-BASIC.md "Kế toán kiểm soát"):
--  • Khoản tiền do người không có quyền tài chính ghi (điều hành, sales) chờ Kế toán xác nhận (đối chiếu sao kê);
--    Kế toán xác nhận hoặc đánh dấu sai (kèm lý do, người ghi tự huỷ / ghi lại).
--  • Điều hành báo "Điều xong" (chỉ là trạng thái) trước khi Kế toán chốt tour.
-- Chỉ cộng thêm cột; dữ liệu cũ coi như đã xác nhận (needs_confirm mặc định false).
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "needs_confirm" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "confirmed_at" TIMESTAMPTZ;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "confirmed_by_id" UUID;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "flag_note" TEXT;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "flagged_at" TIMESTAMPTZ;
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "flagged_by_id" UUID;
CREATE INDEX IF NOT EXISTS "fin_txn_needs_confirm_idx" ON "app"."fin_txn" ("needs_confirm") WHERE "needs_confirm" AND "voided_at" IS NULL;

ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "ops_done_at" DATE;
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "ops_done_by_id" UUID;
