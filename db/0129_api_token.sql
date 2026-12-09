-- Token cá nhân cho MCP server (/api/mcp) — Claude Desktop / Claude Code đọc dữ liệu app dưới quyền người tạo token (docs/MCP.md).
-- Chỉ lưu SHA-256 của token; token gốc chỉ hiện 1 lần lúc tạo.
CREATE TABLE IF NOT EXISTS "app"."api_token" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  -- Vài ký tự đầu của token để người dùng nhận ra (không đủ để dùng)
  "prefix" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'read',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "last_used_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "revoked_by_id" UUID,
  CONSTRAINT "api_token_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "api_token_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE,
  CONSTRAINT "api_token_revoked_by_fk" FOREIGN KEY ("revoked_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "api_token_token_hash_key" ON "app"."api_token"("token_hash");
CREATE INDEX IF NOT EXISTS "api_token_user_id_idx" ON "app"."api_token"("user_id");
