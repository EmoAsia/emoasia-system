-- Kỳ rà soát lương (12/2026, docs/HR.md): điều chỉnh hoa hồng theo từng tour có lý do, ghi lại số đổi sau mỗi lần tính lại,
-- phiếu lương hiện ngày lễ / thứ 7 / việc riêng có lương. Ngày trả lương, thử việc nằm ở app.setting → "hr". Chỉ thêm cột / bảng, chạy lại được.

-- ---------- Phiếu lương ----------
ALTER TABLE "app"."hr_payslip"
  ADD COLUMN IF NOT EXISTS "holiday_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "saturday_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "personal_leave_days" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Số app tính của dòng hoa hồng đã điều chỉnh (trống = không điều chỉnh, `amount` là số app tính) và lý do
ALTER TABLE "app"."hr_payslip_line"
  ADD COLUMN IF NOT EXISTS "auto_amount" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "reason" TEXT;

-- ---------- Bảng lương ----------
ALTER TABLE "app"."hr_payroll"
  -- Các lần tính lại có số đổi: [{at, by, items: [{name, label, bookingId, from, to, kept}]}]
  ADD COLUMN IF NOT EXISTS "changes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "calculated_at" TIMESTAMPTZ;

-- ---------- Điều chỉnh hoa hồng theo tour ----------
-- Để riêng khỏi hr_payslip_line vì Tính lại xoá rồi ghi lại các dòng; tour mở lại rồi Hoàn tất lại thì số đã điều chỉnh vẫn còn
CREATE TABLE IF NOT EXISTS "app"."hr_commission_adjust" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payroll_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "booking_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_commission_adjust_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_commission_adjust_key" UNIQUE ("payroll_id", "employee_id", "booking_id", "kind"),
  CONSTRAINT "hr_commission_adjust_payroll_fk" FOREIGN KEY ("payroll_id") REFERENCES "app"."hr_payroll"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_commission_adjust_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_commission_adjust_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_commission_adjust_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_commission_adjust_chk" CHECK ("kind" IN ('COMMISSION', 'COMMISSION_SUPPORT') AND length(btrim("reason")) > 0)
);
ALTER TABLE "app"."hr_commission_adjust" ENABLE ROW LEVEL SECURITY;
