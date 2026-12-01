-- HR (độc lập với nhánh develop): nhân viên, nghỉ phép, bảng lương & phiếu lương.
-- Đánh số 0100 để không trùng các migration 00xx của phần nghiệp vụ tour.

CREATE TABLE "app"."hr_employee" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- Tài khoản đăng nhập (nếu có) — để nhân viên tự xin nghỉ / xem phiếu lương
  "user_id" UUID,
  "full_name" TEXT NOT NULL,
  "email" TEXT,
  -- SALES · MARKETING · OPERATIONS · ACCOUNTING · MANAGEMENT · OTHER
  "department" TEXT NOT NULL DEFAULT 'SALES',
  "title" TEXT,
  "grade" TEXT,
  "start_date" DATE,
  "probation_end" DATE,
  "base_salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Mức hưởng lương (%): thử việc 85, chính thức 100
  "salary_rate" DECIMAL(5,2) NOT NULL DEFAULT 100,
  -- Mức lương đóng BHXH; để trống = không đóng
  "insurance_base" DECIMAL(14,2),
  "dependents" INTEGER NOT NULL DEFAULT 0,
  -- Số ngày phép năm / năm
  "annual_leave_days" DECIMAL(5,2) NOT NULL DEFAULT 12,
  "bank_account" TEXT,
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_employee_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_employee_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_employee_name_chk" CHECK (length(btrim("full_name")) > 0),
  CONSTRAINT "hr_employee_money_chk" CHECK ("base_salary" >= 0 AND "salary_rate" >= 0 AND "salary_rate" <= 200 AND "dependents" >= 0)
);
CREATE UNIQUE INDEX "hr_employee_user_key" ON "app"."hr_employee"("user_id") WHERE "user_id" IS NOT NULL;

CREATE TABLE "app"."hr_leave" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  -- ANNUAL (phép năm) · SICK (ốm) · UNPAID (không lương) · OTHER (việc riêng có lương: cưới, tang…)
  "type" TEXT NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  -- Nghỉ nửa ngày đầu / cuối khoảng
  "start_half" BOOLEAN NOT NULL DEFAULT false,
  "end_half" BOOLEAN NOT NULL DEFAULT false,
  "days" DECIMAL(5,2) NOT NULL,
  "reason" TEXT,
  "handover" TEXT,
  -- PENDING · APPROVED · REJECTED · CANCELLED
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "approver_id" UUID,
  "decided_at" TIMESTAMPTZ,
  "decision_note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_leave_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_leave_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_leave_approver_fk" FOREIGN KEY ("approver_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_leave_creator_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_leave_type_chk" CHECK ("type" IN ('ANNUAL', 'SICK', 'UNPAID', 'OTHER')),
  CONSTRAINT "hr_leave_status_chk" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT "hr_leave_range_chk" CHECK ("end_date" >= "start_date" AND "days" > 0)
);
CREATE INDEX "hr_leave_employee_idx" ON "app"."hr_leave"("employee_id", "start_date");

-- Điều chỉnh số dư phép (phép tồn năm trước, thưởng thêm ngày phép…)
CREATE TABLE "app"."hr_leave_adjustment" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "year" INTEGER NOT NULL,
  "days" DECIMAL(5,2) NOT NULL,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_leave_adjustment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_leave_adjustment_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE
);

CREATE TABLE "app"."hr_payroll" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- YYYY-MM
  "month" TEXT NOT NULL,
  "norm_days" DECIMAL(5,2) NOT NULL,
  -- DRAFT · FINAL (đã chốt, khoá) · PAID (đã trả)
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finalized_at" TIMESTAMPTZ,
  "paid_at" TIMESTAMPTZ,
  CONSTRAINT "hr_payroll_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_payroll_month_chk" CHECK ("month" ~ '^\d{4}-\d{2}$'),
  CONSTRAINT "hr_payroll_status_chk" CHECK ("status" IN ('DRAFT', 'FINAL', 'PAID'))
);
CREATE UNIQUE INDEX "hr_payroll_month_key" ON "app"."hr_payroll"("month");

-- Phiếu lương: chụp lại thông tin nhân viên + các khoản lúc lập
CREATE TABLE "app"."hr_payslip" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payroll_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "full_name" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "title" TEXT,
  "grade" TEXT,
  "base_salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "salary_rate" DECIMAL(5,2) NOT NULL DEFAULT 100,
  "norm_days" DECIMAL(5,2) NOT NULL,
  "actual_days" DECIMAL(5,2) NOT NULL,
  "annual_leave_used" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "annual_leave_balance" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "unpaid_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "actual_pay" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "allowance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "kpi_bonus" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "commission" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "social_review" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "year_end_bonus" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "other_taxable" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "other_nontaxable" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "gross" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "insurance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "pit" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "dependents" INTEGER NOT NULL DEFAULT 0,
  "total_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "net" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "note" TEXT,
  CONSTRAINT "hr_payslip_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_payslip_payroll_fk" FOREIGN KEY ("payroll_id") REFERENCES "app"."hr_payroll"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_payslip_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "hr_payslip_key" ON "app"."hr_payslip"("payroll_id", "employee_id");
