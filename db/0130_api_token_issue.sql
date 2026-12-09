-- Token MCP do Quản trị cấp cho người dùng (docs/MCP.md): Quản trị tạo dòng "chờ nhận" (chưa có token),
-- người dùng bấm Nhận → app mới sinh token, hiện 1 lần cho người đó. Quản trị không thấy token; DB vẫn chỉ lưu SHA-256.
ALTER TABLE "app"."api_token" ALTER COLUMN "token_hash" DROP NOT NULL;
ALTER TABLE "app"."api_token" ALTER COLUMN "prefix" DROP NOT NULL;
-- Quản trị đã cấp token này
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "created_by_id" UUID;
-- Lúc người dùng nhận token (null = chờ nhận)
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "claimed_at" TIMESTAMPTZ;
-- Hạn dùng (ngày) tính từ lúc nhận
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "valid_days" INTEGER;
DO $$ BEGIN
  ALTER TABLE "app"."api_token" ADD CONSTRAINT "api_token_created_by_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
