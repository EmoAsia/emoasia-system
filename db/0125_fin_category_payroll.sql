-- Lương ghi tay (cho tháng chưa có bảng lương HR) — xem docs/SETTLEMENT.md "Chi phí công ty & KQKD"
-- Chỉ THÊM cột + 2 danh mục. Báo cáo KQKD chỉ dùng số ghi tay khi tháng đó chưa có bảng lương (tránh tính hai lần).
ALTER TABLE "app"."fin_category"
  ADD COLUMN "is_payroll" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "fin_category_payroll_chk" CHECK (NOT "is_payroll" OR ("direction" = 'OUT' AND "pl_group" IN ('SELLING', 'ADMIN')));

INSERT INTO "app"."fin_category" ("name", "direction", "pl_group", "ledger_code", "sort", "is_payroll") VALUES
  ('Lương, thưởng — Sales & Marketing (ghi tay)', 'OUT', 'SELLING', '6411', 5, true),
  ('Lương, thưởng — quản lý, điều hành (ghi tay)', 'OUT', 'ADMIN', '6421', 105, true);
