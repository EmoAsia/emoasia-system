-- Lương nối sổ thu chi (12/2026, docs/HR.md). Chạy lại được.

-- "Đã trả lương" ghi 1 khoản chi = tổng thực lĩnh (danh mục SALARY_PAY, không vào lãi lỗ vì chi phí lương lấy từ bảng lương)
ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "payroll_id" UUID;
ALTER TABLE "app"."fin_txn" DROP CONSTRAINT IF EXISTS "fin_txn_payroll_fk";
ALTER TABLE "app"."fin_txn" ADD CONSTRAINT "fin_txn_payroll_fk" FOREIGN KEY ("payroll_id") REFERENCES "app"."hr_payroll"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS "fin_txn_payroll_key" ON "app"."fin_txn"("payroll_id") WHERE "payroll_id" IS NOT NULL AND "voided_at" IS NULL;

-- Chi phí lương lấy từ bảng lương: khoá các danh mục lương / bảo hiểm ghi tay (báo cáo tháng từng cộng hai lần). Khoản cũ vẫn hiện đúng tên
UPDATE "app"."fin_category" SET "active" = false WHERE "is_payroll" AND "active";
