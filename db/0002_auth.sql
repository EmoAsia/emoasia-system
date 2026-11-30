-- Đăng nhập thật: phiên đăng nhập lưu DB (thu hồi được), khoá tài khoản khi sai mật khẩu nhiều lần.
ALTER TABLE "app"."app_user"
  ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "failed_logins" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "locked_until" TIMESTAMPTZ,
  ADD COLUMN "last_login_at" TIMESTAMPTZ;

CREATE TABLE "app"."session" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- SHA-256 của token trong cookie (không lưu token gốc)
  "token_hash" TEXT NOT NULL,
  "user_id" UUID NOT NULL,
  "method" TEXT NOT NULL,
  "ip" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "session_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "session_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "session_token_hash_key" ON "app"."session"("token_hash");
CREATE INDEX "session_user_id_idx" ON "app"."session"("user_id");
