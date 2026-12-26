-- Nhân sự & lương (12/2026, docs/HR.md): ngày nghỉ việc, lương theo tháng hiệu lực, thử việc, thuế TNCN + bảo hiểm theo tham số có kỳ
-- hiệu lực, ngày lễ, từng khoản hoa hồng / KPI / ngày công đã trả ở kỳ lương nào (mỗi khoản trả đúng một lần, số đổi thì bù trừ kỳ sau).
-- Chỉ thêm cột / bảng, chạy lại được. hr_employee.base_salary / salary_rate / insurance_base / active không dùng nữa (giữ cột).

-- ---------- Hồ sơ ----------
ALTER TABLE "app"."hr_employee"
  ADD COLUMN IF NOT EXISTS "end_date" DATE,
  ADD COLUMN IF NOT EXISTS "probation_rate" DECIMAL(5,2) NOT NULL DEFAULT 85,
  -- PROGRESSIVE (luỹ tiến) · FLAT10 (khấu trừ 10%: thử việc ký riêng / hợp đồng dưới 3 tháng) · NONE (có cam kết)
  ADD COLUMN IF NOT EXISTS "tax_method" TEXT NOT NULL DEFAULT 'PROGRESSIVE',
  ADD COLUMN IF NOT EXISTS "bank_name" TEXT,
  ADD COLUMN IF NOT EXISTS "bank_holder" TEXT;
ALTER TABLE "app"."hr_employee" DROP CONSTRAINT IF EXISTS "hr_employee_payroll_chk";
ALTER TABLE "app"."hr_employee" ADD CONSTRAINT "hr_employee_payroll_chk"
  CHECK ("tax_method" IN ('PROGRESSIVE', 'FLAT10', 'NONE') AND "probation_rate" BETWEEN 0 AND 100 AND ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date"));
UPDATE "app"."hr_employee" SET "end_date" = GREATEST(CURRENT_DATE - 1, "start_date") WHERE NOT "active" AND "end_date" IS NULL;
UPDATE "app"."hr_employee" SET "probation_rate" = "salary_rate", "salary_rate" = 100 WHERE "salary_rate" < 100;

-- Mức lương theo tháng áp dụng (bảng lương lấy mức mới nhất không sau tháng đó) — cũng là lịch sử lương
CREATE TABLE IF NOT EXISTS "app"."hr_salary" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "from_month" TEXT NOT NULL,
  "base_salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Trống = không đóng bảo hiểm
  "insurance_base" DECIMAL(14,2),
  "allowance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Phần phụ cấp không chịu thuế (vd. tiền ăn giữa ca trong mức miễn thuế)
  "allowance_nontax" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_salary_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_salary_key" UNIQUE ("employee_id", "from_month"),
  CONSTRAINT "hr_salary_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_salary_creator_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_salary_month_chk" CHECK ("from_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "hr_salary_money_chk" CHECK ("base_salary" >= 0 AND "insurance_base" >= 0 AND "allowance" >= 0 AND "allowance_nontax" >= 0 AND "allowance_nontax" <= "allowance")
);
ALTER TABLE "app"."hr_salary" ENABLE ROW LEVEL SECURITY;
INSERT INTO "app"."hr_salary" ("employee_id", "from_month", "base_salary", "insurance_base")
SELECT e."id", to_char(COALESCE(e."start_date", e."created_at"::date), 'YYYY-MM'), e."base_salary", e."insurance_base"
  FROM "app"."hr_employee" e WHERE NOT EXISTS (SELECT 1 FROM "app"."hr_salary" s WHERE s."employee_id" = e."id");

-- ---------- Nghỉ phép ----------
ALTER TABLE "app"."hr_leave" ADD COLUMN IF NOT EXISTS "handover_to_id" UUID;
ALTER TABLE "app"."hr_leave" DROP CONSTRAINT IF EXISTS "hr_leave_handover_fk";
ALTER TABLE "app"."hr_leave" ADD CONSTRAINT "hr_leave_handover_fk" FOREIGN KEY ("handover_to_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
-- Việc riêng có lương tách theo lý do (Điều 115 BLLĐ có số ngày riêng), thêm thai sản
ALTER TABLE "app"."hr_leave" DROP CONSTRAINT IF EXISTS "hr_leave_type_chk";
ALTER TABLE "app"."hr_leave" ADD CONSTRAINT "hr_leave_type_chk"
  CHECK ("type" IN ('ANNUAL', 'SICK', 'MATERNITY', 'UNPAID', 'WEDDING', 'CHILD_WEDDING', 'FUNERAL', 'OTHER'));

-- CARRY = phép tồn năm trước chuyển sang (mỗi người mỗi năm một dòng, chạy lại thì ghi đè)
ALTER TABLE "app"."hr_leave_adjustment" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "app"."hr_leave_adjustment" DROP CONSTRAINT IF EXISTS "hr_leave_adjustment_kind_chk";
ALTER TABLE "app"."hr_leave_adjustment" ADD CONSTRAINT "hr_leave_adjustment_kind_chk" CHECK ("kind" IN ('MANUAL', 'CARRY'));
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_adjustment_carry_key" ON "app"."hr_leave_adjustment"("employee_id", "year") WHERE "kind" = 'CARRY';

-- Ngày lễ công ty nghỉ hưởng lương (không tính Chủ nhật; ngày nghỉ bù ghi thẳng ngày được nghỉ)
CREATE TABLE IF NOT EXISTS "app"."hr_holiday" (
  "date" DATE NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "hr_holiday_pkey" PRIMARY KEY ("date"),
  CONSTRAINT "hr_holiday_name_chk" CHECK (length(btrim("name")) > 0)
);
ALTER TABLE "app"."hr_holiday" ENABLE ROW LEVEL SECURITY;
INSERT INTO "app"."hr_holiday" ("date", "name")
SELECT v.d::date, v.n FROM (VALUES
  ('2026-01-01', 'Tết Dương lịch'),
  ('2026-02-16', 'Tết Nguyên đán'), ('2026-02-17', 'Tết Nguyên đán'), ('2026-02-18', 'Tết Nguyên đán'), ('2026-02-19', 'Tết Nguyên đán'), ('2026-02-20', 'Tết Nguyên đán'),
  ('2026-04-27', 'Giỗ Tổ Hùng Vương (nghỉ bù)'), ('2026-04-30', 'Ngày Chiến thắng'), ('2026-05-01', 'Quốc tế Lao động'),
  ('2026-09-01', 'Quốc khánh'), ('2026-09-02', 'Quốc khánh'), ('2026-11-24', 'Ngày Văn hoá Việt Nam'),
  ('2027-01-01', 'Tết Dương lịch'),
  ('2027-02-04', 'Tết Nguyên đán'), ('2027-02-05', 'Tết Nguyên đán'), ('2027-02-06', 'Tết Nguyên đán'), ('2027-02-08', 'Tết Nguyên đán'), ('2027-02-09', 'Tết Nguyên đán (nghỉ bù)'),
  ('2027-04-16', 'Giỗ Tổ Hùng Vương'), ('2027-04-30', 'Ngày Chiến thắng'), ('2027-05-01', 'Quốc tế Lao động'),
  ('2027-07-27', 'Ngày Thương binh – Liệt sĩ'), ('2027-09-02', 'Quốc khánh'), ('2027-09-03', 'Quốc khánh'), ('2027-11-24', 'Ngày Văn hoá Việt Nam')
) AS v(d, n) WHERE NOT EXISTS (SELECT 1 FROM "app"."hr_holiday");

-- ---------- Tham số thuế, bảo hiểm theo kỳ hiệu lực (nguồn: docs/HR.md) ----------
CREATE TABLE IF NOT EXISTS "app"."hr_statutory" (
  "from_month" TEXT NOT NULL,
  "personal_deduction" DECIMAL(14,2) NOT NULL,
  "dependent_deduction" DECIMAL(14,2) NOT NULL,
  -- [[đến mức (null = không giới hạn), %], …] trên thu nhập tính thuế / tháng
  "tax_brackets" JSONB NOT NULL,
  -- Khấu trừ thẳng 10% khi mỗi lần trả từ mức này
  "flat_tax_rate" DECIMAL(5,2) NOT NULL,
  "flat_tax_from" DECIMAL(14,2) NOT NULL,
  -- Lương tháng cao nhất tính BHXH, BHYT (20 × mức tham chiếu); BHTN: 20 × lương tối thiểu vùng
  "insurance_cap" DECIMAL(14,2) NOT NULL,
  "region_min_wage" DECIMAL(14,2) NOT NULL,
  -- Tỷ lệ % người lao động / công ty đóng
  "emp_social" DECIMAL(5,2) NOT NULL, "emp_health" DECIMAL(5,2) NOT NULL, "emp_unemployment" DECIMAL(5,2) NOT NULL,
  "co_social" DECIMAL(5,2) NOT NULL, "co_health" DECIMAL(5,2) NOT NULL, "co_unemployment" DECIMAL(5,2) NOT NULL,
  "union_fee" DECIMAL(5,2) NOT NULL,
  "note" TEXT,
  CONSTRAINT "hr_statutory_pkey" PRIMARY KEY ("from_month"),
  CONSTRAINT "hr_statutory_month_chk" CHECK ("from_month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
ALTER TABLE "app"."hr_statutory" ENABLE ROW LEVEL SECURITY;
INSERT INTO "app"."hr_statutory"
SELECT v.m, 15500000, 6200000, '[[10000000,5],[30000000,10],[60000000,20],[100000000,30],[null,35]]'::jsonb, 10, v.flat, v.cap, v.wage, 8, 1.5, 1, 17.5, 3, 1, 2, v.note
FROM (VALUES
  ('2026-01', 2000000, 46800000, 5310000, 'Luật 109/2025/QH15, NQ 110/2025/UBTVQH15, NĐ 293/2025/NĐ-CP (vùng I), lương cơ sở 2.340.000'),
  ('2026-07', 5000000, 50600000, 5310000, 'NĐ 161/2026/NĐ-CP: lương cơ sở 2.530.000; NĐ 253/2026/NĐ-CP: khấu trừ 10% từ 5.000.000'),
  ('2027-01', 5000000, 50600000, 5700000, 'NĐ 399/2026/NĐ-CP: lương tối thiểu vùng I 5.700.000')
) AS v(m, flat, cap, wage, note) WHERE NOT EXISTS (SELECT 1 FROM "app"."hr_statutory");

-- ---------- Phiếu lương ----------
ALTER TABLE "app"."hr_payslip"
  -- Công chưa vào làm / đã nghỉ việc (khác nghỉ không lương)
  ADD COLUMN IF NOT EXISTS "not_employed_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  -- Phần công thực tế hưởng theo mức thử việc
  ADD COLUMN IF NOT EXISTS "probation_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "probation_rate" DECIMAL(5,2) NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "insurance_base" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "allowance_nontax" DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Truy trừ (−) / hoàn (+) công nghỉ của tháng đã lập lương
  ADD COLUMN IF NOT EXISTS "leave_adjust" DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Thanh toán phép chưa nghỉ khi nghỉ việc
  ADD COLUMN IF NOT EXISTS "leave_payout" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "tax_method" TEXT NOT NULL DEFAULT 'PROGRESSIVE',
  -- Số app tự tính lần gần nhất: ô khác số này là đã sửa tay, "Tính lại" giữ nguyên
  ADD COLUMN IF NOT EXISTS "auto" JSONB NOT NULL DEFAULT '{}';
UPDATE "app"."hr_payslip" SET "probation_days" = "actual_days", "probation_rate" = "salary_rate", "salary_rate" = 100 WHERE "salary_rate" < 100;

-- Khoản thành phần: hoa hồng booking nào, KPI tháng nào, nghỉ trừ lương đơn nào đã tính vào phiếu nào
CREATE TABLE IF NOT EXISTS "app"."hr_payslip_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payslip_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "booking_id" UUID,
  "leave_id" UUID,
  -- Tháng của KPI / của phần nghỉ
  "month" TEXT,
  "days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  CONSTRAINT "hr_payslip_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_payslip_line_kind_chk" CHECK ("kind" IN ('COMMISSION', 'COMMISSION_SUPPORT', 'KPI', 'LEAVE')),
  CONSTRAINT "hr_payslip_line_payslip_fk" FOREIGN KEY ("payslip_id") REFERENCES "app"."hr_payslip"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_payslip_line_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_payslip_line_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_payslip_line_leave_fk" FOREIGN KEY ("leave_id") REFERENCES "app"."hr_leave"("id") ON DELETE CASCADE
);
ALTER TABLE "app"."hr_payslip_line" ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX IF NOT EXISTS "hr_payslip_line_key" ON "app"."hr_payslip_line"("payslip_id", "kind", COALESCE("booking_id"::text, ''), COALESCE("leave_id"::text, ''), COALESCE("month", ''));
CREATE INDEX IF NOT EXISTS "hr_payslip_line_booking_idx" ON "app"."hr_payslip_line"("booking_id") WHERE "booking_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "hr_payslip_line_employee_idx" ON "app"."hr_payslip_line"("employee_id");
