-- Bảo mật tài khoản (12/2026): phiên đăng nhập có lần dùng cuối, đếm lượt thử theo khoá (đăng nhập, đăng ký ứng dụng AI),
-- người nhập tài khoản ngân hàng NCC (để không tự xác minh).
ALTER TABLE "app"."session" ADD COLUMN IF NOT EXISTS "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT now();

-- Đếm lượt thử trong một khoảng thời gian (src/lib/auth/rate-limit.ts); cron hằng ngày xoá dòng đã hết hạn
CREATE TABLE IF NOT EXISTS "app"."rate_limit" (
  "key" TEXT PRIMARY KEY,
  "hits" INTEGER NOT NULL,
  "reset_at" TIMESTAMPTZ NOT NULL
);
ALTER TABLE "app"."rate_limit" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "app"."supplier_bank_account" ADD COLUMN IF NOT EXISTS "entered_by_id" UUID REFERENCES "app"."app_user"("id") ON DELETE SET NULL;

-- Quản trị › Nhật ký: xem mới nhất trước
CREATE INDEX IF NOT EXISTS "audit_log_created_at_idx" ON "app"."audit_log"("created_at" DESC);

-- Thông báo không gắn chuyến đi (bảo mật tài khoản, tài khoản ngân hàng NCC): mở thẳng địa chỉ `link`
ALTER TABLE "app"."notification" ADD COLUMN IF NOT EXISTS "link" TEXT;
DO $$
DECLARE kinds TEXT[];
BEGIN
  SELECT array_agg(DISTINCT m[1]) INTO kinds
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([A-Z_]+)''', 'g') m
   WHERE c.conname = 'notification_kind_chk' AND c.conrelid = 'app.notification'::regclass;
  IF NOT ('SYSTEM' = ANY (kinds)) THEN
    ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
    EXECUTE format('ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" = ANY (%L::text[]))', kinds || 'SYSTEM'::text);
  END IF;
END $$;
