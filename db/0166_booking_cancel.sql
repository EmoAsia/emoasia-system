-- Vòng đời booking (12/2026). `status` chỉ còn 2 giá trị: ACTIVE | CANCELLED. Chưa cọc / Đã cọc / Hoàn thành không lưu nữa mà suy ra
-- từ tiền khách đã xác nhận + ngày đi + ops_status (lưu riêng thì lệch với tiền thật: xoá khoản cọc vẫn "Đã cọc").
-- Không đặt CHECK cho status: bản app cũ còn ghi PENDING / RECEIVED tới khi lên bản mới; app mới coi mọi giá trị khác CANCELLED là đang chạy.
ALTER TABLE "app"."booking"
  ADD COLUMN IF NOT EXISTS "cancel_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "cancel_note" TEXT,
  -- Phí huỷ khách chịu, theo tiền tệ booking. NULL = chưa ghi (booking huỷ từ trước / import) → coi như giữ hết số đã thu
  ADD COLUMN IF NOT EXISTS "cancel_fee" NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS "cancelled_at" DATE,
  ADD COLUMN IF NOT EXISTS "cancelled_by_id" UUID,
  -- Tình trạng từng dịch vụ ngay trước khi huỷ, để Khôi phục trả lại đúng
  ADD COLUMN IF NOT EXISTS "cancel_undo" JSONB;

DO $$ BEGIN
  ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_cancelled_by_fk" FOREIGN KEY ("cancelled_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_cancel_fee_check" CHECK ("cancel_fee" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "app"."booking" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
UPDATE "app"."booking" SET "status" = 'ACTIVE' WHERE "status" NOT IN ('ACTIVE', 'CANCELLED');
