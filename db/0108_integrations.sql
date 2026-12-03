-- Tích hợp kênh chat (Pancake): cấu hình trang + token MÃ HOÁ (AES-256-GCM, khoá APP_ENCRYPTION_KEY chỉ ở Production)
-- và sự kiện webhook thô (chống trùng, tra lỗi, xử lý sau).
CREATE TABLE "app"."integration_channel" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider" TEXT NOT NULL DEFAULT 'PANCAKE',
  "page_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "platform" TEXT,
  -- Token trang đã mã hoá ("v1:<base64 iv|tag|ciphertext>"); 4 ký tự cuối để nhận diện, không bao giờ trả token gốc ra giao diện
  "token_enc" TEXT,
  "token_hint" TEXT,
  -- SHA-256 của mã bí mật trong URL webhook (mã gốc chỉ hiện 1 lần khi tạo)
  "webhook_secret_hash" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "last_event_at" TIMESTAMPTZ,
  "last_check_at" TIMESTAMPTZ,
  "last_check_ok" BOOLEAN,
  "last_check_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "integration_channel_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_channel_provider_chk" CHECK ("provider" IN ('PANCAKE'))
);
CREATE UNIQUE INDEX "integration_channel_provider_page_key" ON "app"."integration_channel"("provider", "page_id");
CREATE INDEX "integration_channel_secret_idx" ON "app"."integration_channel"("webhook_secret_hash");

CREATE TABLE "app"."chat_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "channel_id" UUID NOT NULL,
  "event_type" TEXT NOT NULL,
  -- Khoá chống trùng: request_id của Pancake hoặc <loại>:<id tin / hội thoại>
  "dedupe_key" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ,
  "error" TEXT,
  CONSTRAINT "chat_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_event_channel_fk" FOREIGN KEY ("channel_id") REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "chat_event_dedupe_key" ON "app"."chat_event"("channel_id", "dedupe_key");
CREATE INDEX "chat_event_unprocessed_idx" ON "app"."chat_event"("received_at") WHERE "processed_at" IS NULL;
