-- Nối bảng lương HR vào sổ quỹ: bấm "Đã trả lương" sinh 1 phiếu chi (tổng thực lĩnh) — xem docs/SETTLEMENT.md
-- Chỉ THÊM cột / index. Gắn khoá hệ thống cho danh mục "Trả lương nhân viên" (thêm danh mục nếu đã bị đổi tên / xoá).

ALTER TABLE "app"."fin_category" ADD COLUMN "system_key" TEXT;
CREATE UNIQUE INDEX "fin_category_system_key_key" ON "app"."fin_category"("system_key") WHERE "system_key" IS NOT NULL;

INSERT INTO "app"."fin_category" ("name", "direction", "pl_group", "ledger_code", "sort")
SELECT 'Trả lương nhân viên', 'OUT', 'NON_PL', '334', 510
WHERE NOT EXISTS (SELECT 1 FROM "app"."fin_category" WHERE lower("name") = lower('Trả lương nhân viên'));

UPDATE "app"."fin_category" SET "system_key" = 'SALARY_PAY'
WHERE lower("name") = lower('Trả lương nhân viên') AND "direction" = 'OUT' AND "pl_group" = 'NON_PL';

-- Phiếu chi sinh từ bảng lương (mỗi bảng lương tối đa 1 phiếu; bỏ đánh dấu đã trả thì xoá phiếu)
ALTER TABLE "app"."fin_entry"
  ADD COLUMN "payroll_id" UUID,
  ADD CONSTRAINT "fin_entry_payroll_fk" FOREIGN KEY ("payroll_id") REFERENCES "app"."hr_payroll"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX "fin_entry_payroll_key" ON "app"."fin_entry"("payroll_id") WHERE "payroll_id" IS NOT NULL;
