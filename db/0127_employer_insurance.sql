-- Bảo hiểm phần công ty đóng tự tính từ bảng lương (21,5% lương đóng BH) — xem docs/HR.md, docs/SETTLEMENT.md
-- Thêm cột + điền cho phiếu lương đã có (insurance = 10,5% → công ty = insurance × 21,5 / 10,5).
ALTER TABLE "app"."hr_payslip" ADD COLUMN "employer_insurance" DECIMAL(14,2) NOT NULL DEFAULT 0;
UPDATE "app"."hr_payslip" SET "employer_insurance" = round("insurance" * 21.5 / 10.5) WHERE "insurance" > 0;

-- Danh mục sổ quỹ: BH công ty đóng giờ lấy từ bảng lương → danh mục ghi tay chỉ dùng cho tháng chưa có bảng lương;
-- khoản nộp BH cho cơ quan BHXH (cả phần công ty + phần trừ lương) không vào lãi lỗ (TK 3383)
UPDATE "app"."fin_category" SET "name" = 'Bảo hiểm phần công ty đóng (ghi tay)', "is_payroll" = true
WHERE "name" = 'Bảo hiểm phần công ty đóng' AND "direction" = 'OUT' AND "pl_group" IN ('SELLING', 'ADMIN');
UPDATE "app"."fin_category" SET "name" = 'Nộp BHXH / BHYT / BHTN', "note" = 'Cả phần công ty đóng và phần trừ lương — chi phí đã tính từ bảng lương'
WHERE "name" = 'Nộp BHXH / BHYT / BHTN phần trừ lương' AND "pl_group" = 'NON_PL'
  AND NOT EXISTS (SELECT 1 FROM "app"."fin_category" WHERE lower("name") = lower('Nộp BHXH / BHYT / BHTN'));
