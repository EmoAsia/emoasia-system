-- Đăng nhập OAuth cho MCP (docs/MCP.md): Claude / ChatGPT thêm "connector tùy chỉnh" bằng địa chỉ /api/mcp,
-- người dùng đăng nhập app rồi bấm Cho phép. Chỉ lưu SHA-256 của mã / token.

-- Client do Claude / ChatGPT tự đăng ký (RFC 7591)
CREATE TABLE IF NOT EXISTS "app"."oauth_client" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "redirect_uris" JSONB NOT NULL,
  -- null = client công khai (chỉ PKCE)
  "secret_hash" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "oauth_client_pkey" PRIMARY KEY ("id")
);

-- Mã cấp quyền (dùng 1 lần, sống vài phút)
CREATE TABLE IF NOT EXISTS "app"."oauth_code" (
  "code_hash" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "user_id" UUID NOT NULL,
  "redirect_uri" TEXT NOT NULL,
  "code_challenge" TEXT NOT NULL,
  "resource" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "used_at" TIMESTAMPTZ,
  CONSTRAINT "oauth_code_pkey" PRIMARY KEY ("code_hash"),
  CONSTRAINT "oauth_code_client_fk" FOREIGN KEY ("client_id") REFERENCES "app"."oauth_client"("id") ON DELETE CASCADE,
  CONSTRAINT "oauth_code_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE
);

-- Mỗi kết nối OAuth là 1 dòng api_token: token_hash = access token (sống ngắn), refresh_hash = refresh token, expires_at = hạn kết nối
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "client_id" TEXT;
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "refresh_hash" TEXT;
ALTER TABLE "app"."api_token" ADD COLUMN IF NOT EXISTS "access_expires_at" TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE "app"."api_token" ADD CONSTRAINT "api_token_client_fk" FOREIGN KEY ("client_id") REFERENCES "app"."oauth_client"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "api_token_refresh_hash_key" ON "app"."api_token"("refresh_hash");
