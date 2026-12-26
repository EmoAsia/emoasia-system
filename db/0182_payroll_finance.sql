-- Lương nối sổ thu chi, xác nhận thưởng KPI, thông báo không gắn chuyến đi (12/2026, docs/HR.md). Chạy lại được.

-- "Đã trả lương" ghi 1 khoản chi = tổng thực lĩnh (danh mục SALARY_PAY, không vào lãi lỗ vì chi phí lương lấy từ bảng lương)
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "payroll_id" UUID;
ALTER TABLE "app"."fin_txn" DROP CONSTRAINT IF EXISTS "fin_txn_payroll_fk";
ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_payroll_fk" FOREIGN KEY ("payroll_id") REFERENCES "app"."hr_payroll"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS "fin_txn_payroll_key" ON "app"."fin_txn"("payroll_id") WHERE "payroll_id" IS NOT NULL AND "voided_at" IS NULL;

-- Quản lý xác nhận đủ điều kiện thưởng KPI (DESIGN 5.4) → bảng lương mới trả
CREATE TABLE IF NOT EXISTS "app"."kpi_approval" (
  "user_id" UUID NOT NULL,
  "month" TEXT NOT NULL,
  "approved_by_id" UUID,
  "approved_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "kpi_approval_pkey" PRIMARY KEY ("user_id", "month"),
  CONSTRAINT "kpi_approval_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE,
  CONSTRAINT "kpi_approval_by_fk" FOREIGN KEY ("approved_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "kpi_approval_month_chk" CHECK ("month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE "app"."kpi_approval" ENABLE ROW LEVEL SECURITY;

-- Thông báo không gắn chuyến đi (đơn nghỉ, phiếu lương…): loại SYSTEM, mở thẳng địa chỉ `link`
ALTER TABLE "app"."notification" ADD COLUMN IF NOT EXISTS "link" TEXT;
DO $$
DECLARE kinds TEXT[];
BEGIN
  -- Đọc cả hai dạng Postgres viết lại: ARRAY['A'::text, …] và '{A,…}'::text[]
  SELECT array_agg(DISTINCT m[1]) INTO kinds
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([A-Z][A-Z_]+)', 'g') m
   WHERE c.conname = 'notification_kind_chk' AND c.conrelid = 'app.notification'::regclass AND m[1] NOT IN ('CHECK', 'ANY', 'ARRAY');
  IF kinds IS NOT NULL AND NOT ('SYSTEM' = ANY (kinds)) THEN
    ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
    EXECUTE format('ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" = ANY (%L::text[]))', kinds || 'SYSTEM'::text);
  END IF;
END $$;
