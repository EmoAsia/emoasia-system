-- Lịch làm việc & phép (12/2026, docs/HR.md): một lịch lễ dùng chung cho nghỉ có lương, đếm phép và giá xe; đăng ký thứ 7 đi làm;
-- làm ngày lễ; đơn nghỉ xin quá số phép tách phần không lương. Quy định (số thứ 7 nghỉ, phép / tháng, hạn dùng phép cũ…) nằm ở app.setting → "hr".
-- Chạy lại được.

-- ---------- Lịch lễ dùng chung ----------
CREATE TABLE IF NOT EXISTS "app"."holiday" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "date_from" DATE NOT NULL,
  "date_to" DATE NOT NULL,
  -- Công ty nghỉ hưởng lương: không tính vào đơn nghỉ, thứ 7 trùng lễ không phải làm
  "paid" BOOLEAN NOT NULL DEFAULT true,
  -- Giá xe: TET → giá mùa Tết, PEAK → giá cao điểm, trống → không phụ thu
  "surcharge" TEXT,
  CONSTRAINT "holiday_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "holiday_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "holiday_range_chk" CHECK ("date_to" >= "date_from"),
  CONSTRAINT "holiday_kind_chk" CHECK (("surcharge" IS NULL OR "surcharge" IN ('TET', 'PEAK')) AND ("paid" OR "surcharge" IS NOT NULL))
);
ALTER TABLE "app"."holiday" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "holiday_date_idx" ON "app"."holiday"("date_from");

INSERT INTO "app"."holiday" ("name", "date_from", "date_to", "paid", "surcharge")
SELECT v.n, v.f::date, v.t::date, v.p, v.s FROM (VALUES
  ('Tết Dương lịch', '2026-01-01', '2026-01-01', true, 'PEAK'),
  ('Tết Nguyên đán', '2026-02-16', '2026-02-20', true, 'TET'),
  ('Tết Nguyên đán (xe)', '2026-02-21', '2026-02-21', false, 'TET'),
  ('Giỗ Tổ Hùng Vương', '2026-04-26', '2026-04-26', true, 'PEAK'),
  ('Nghỉ bù Giỗ Tổ Hùng Vương', '2026-04-27', '2026-04-27', true, NULL),
  ('30/4 – 1/5', '2026-04-30', '2026-05-01', true, 'PEAK'),
  ('Quốc khánh', '2026-09-01', '2026-09-02', true, 'PEAK'),
  ('Ngày Văn hoá Việt Nam', '2026-11-24', '2026-11-24', true, NULL),
  ('Tết Dương lịch', '2027-01-01', '2027-01-01', true, 'PEAK'),
  ('Tết Nguyên đán', '2027-02-04', '2027-02-08', true, 'TET'),
  ('Nghỉ bù Tết Nguyên đán', '2027-02-09', '2027-02-09', true, 'TET'),
  ('Tết Nguyên đán (xe)', '2027-02-10', '2027-02-10', false, 'TET'),
  ('Giỗ Tổ Hùng Vương', '2027-04-16', '2027-04-16', true, 'PEAK'),
  ('30/4 – 1/5', '2027-04-30', '2027-05-01', true, 'PEAK'),
  ('Ngày Thương binh – Liệt sĩ', '2027-07-27', '2027-07-27', true, NULL),
  ('Quốc khánh', '2027-09-02', '2027-09-03', true, 'PEAK'),
  ('Ngày Văn hoá Việt Nam', '2027-11-24', '2027-11-24', true, NULL)
) AS v(n, f, t, p, s) WHERE NOT EXISTS (SELECT 1 FROM "app"."holiday");

-- Hai lịch cũ nhập vào đây (chỉ dòng chưa có), tên cũ giữ lại dạng view: hàm sinh giá xe và bản app đang chạy vẫn đọc được
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relname = 'transport_holiday' AND c.relkind = 'r') THEN
    INSERT INTO "app"."holiday" ("id", "name", "date_from", "date_to", "paid", "surcharge")
    SELECT t."id", t."name", t."date_from", t."date_to", false, t."kind" FROM "app"."transport_holiday" t
     WHERE t."active" AND NOT EXISTS (SELECT 1 FROM "app"."holiday" h WHERE h."surcharge" IS NOT NULL AND h."date_from" <= t."date_to" AND h."date_to" >= t."date_from");
    DROP TABLE "app"."transport_holiday";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relname = 'hr_holiday' AND c.relkind = 'r') THEN
    INSERT INTO "app"."holiday" ("name", "date_from", "date_to", "paid")
    SELECT o."name", o."date", o."date", true FROM "app"."hr_holiday" o
     WHERE NOT EXISTS (SELECT 1 FROM "app"."holiday" h WHERE h."paid" AND o."date" BETWEEN h."date_from" AND h."date_to");
    DROP TABLE "app"."hr_holiday";
  END IF;
END $$;
CREATE OR REPLACE VIEW "app"."transport_holiday" WITH (security_invoker = true) AS
  SELECT "id", "name", "date_from", "date_to", "surcharge" AS "kind", true AS "active" FROM "app"."holiday" WHERE "surcharge" IS NOT NULL;
CREATE OR REPLACE VIEW "app"."hr_holiday" WITH (security_invoker = true) AS
  SELECT d::date AS "date", min("name") AS "name" FROM "app"."holiday", generate_series("date_from", "date_to", interval '1 day') AS d WHERE "paid" GROUP BY d;

-- ---------- Thứ 7 đi làm ----------
CREATE TABLE IF NOT EXISTS "app"."hr_saturday" (
  "employee_id" UUID NOT NULL,
  -- YYYY-MM
  "month" TEXT NOT NULL,
  -- Các thứ 7 đi làm, ["2027-01-09", …]
  "dates" JSONB NOT NULL,
  -- SELF (tự đăng ký) · MANAGER (quản lý đổi) · AUTO (app xếp vì chưa đăng ký)
  "source" TEXT NOT NULL DEFAULT 'SELF',
  "updated_by_id" UUID,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_saturday_pkey" PRIMARY KEY ("employee_id", "month"),
  CONSTRAINT "hr_saturday_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_saturday_user_fk" FOREIGN KEY ("updated_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_saturday_chk" CHECK ("month" ~ '^\d{4}-(0[1-9]|1[0-2])$' AND "source" IN ('SELF', 'MANAGER', 'AUTO') AND jsonb_typeof("dates") = 'array')
);
ALTER TABLE "app"."hr_saturday" ENABLE ROW LEVEL SECURITY;

-- ---------- Làm ngày lễ ----------
CREATE TABLE IF NOT EXISTS "app"."hr_holiday_work" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "days" DECIMAL(3,1) NOT NULL DEFAULT 1,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_holiday_work_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_holiday_work_key" UNIQUE ("employee_id", "date"),
  CONSTRAINT "hr_holiday_work_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_holiday_work_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_holiday_work_days_chk" CHECK ("days" IN (0.5, 1))
);
ALTER TABLE "app"."hr_holiday_work" ENABLE ROW LEVEL SECURITY;

-- ---------- Đơn nghỉ, phiếu lương ----------
-- Đơn xin quá số phép: phần phép năm và phần không lương là các dòng cùng group_id, duyệt / huỷ cùng lúc
ALTER TABLE "app"."hr_leave" ADD COLUMN IF NOT EXISTS "group_id" UUID;
CREATE INDEX IF NOT EXISTS "hr_leave_group_idx" ON "app"."hr_leave"("group_id") WHERE "group_id" IS NOT NULL;

ALTER TABLE "app"."hr_payslip" ADD COLUMN IF NOT EXISTS "holiday_pay" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "app"."hr_payslip_line" DROP CONSTRAINT IF EXISTS "hr_payslip_line_kind_chk";
ALTER TABLE "app"."hr_payslip_line" ADD CONSTRAINT "hr_payslip_line_kind_chk" CHECK ("kind" IN ('COMMISSION', 'COMMISSION_SUPPORT', 'KPI', 'LEAVE', 'HOLIDAY'));
