-- Nhân viên có được thưởng KPI doanh thu không (cấu hình theo từng hồ sơ)
ALTER TABLE "app"."hr_employee" ADD COLUMN "kpi_eligible" BOOLEAN NOT NULL DEFAULT false;
