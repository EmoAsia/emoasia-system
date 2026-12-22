-- Dịch vụ do guide thực hiện / mua hộ (vé, chi phí tại điểm): nối thẳng danh bạ guide, không cần hồ sơ NCC.
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "resource_id" UUID;
DO $$ BEGIN
  ALTER TABLE "app"."ops_service" ADD CONSTRAINT "ops_service_resource_fk" FOREIGN KEY ("resource_id") REFERENCES "app"."resource"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "ops_service_resource_idx" ON "app"."ops_service"("resource_id") WHERE "resource_id" IS NOT NULL;
