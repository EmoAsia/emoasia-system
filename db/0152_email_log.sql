-- Email gửi từ app qua Gmail Workspace (docs/EMAIL.md). Chỉ lưu thư đã gửi đi — app không lưu / đọc hộp thư đến.
-- status: SENT (Gmail đã nhận) · LOGGED (chế độ log: preview / local — không gửi) · FAILED (lỗi, kèm error)
CREATE TABLE IF NOT EXISTS "app"."email_log" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "request_id" UUID,
  "booking_id" UUID,
  "supplier_request_id" UUID,
  "message_log_id" UUID,
  "from_email" TEXT NOT NULL,
  "to_emails" JSONB NOT NULL DEFAULT '[]',
  "cc_emails" JSONB NOT NULL DEFAULT '[]',
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "provider_id" TEXT,
  "error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_log_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "email_log_kind_chk" CHECK ("kind" IN ('CUSTOMER', 'SUPPLIER', 'TEST')),
  CONSTRAINT "email_log_status_chk" CHECK ("status" IN ('SENT', 'LOGGED', 'FAILED')),
  CONSTRAINT "email_log_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE RESTRICT,
  CONSTRAINT "email_log_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE,
  CONSTRAINT "email_log_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "email_log_supplier_request_fk" FOREIGN KEY ("supplier_request_id") REFERENCES "app"."supplier_request"("id") ON DELETE SET NULL,
  CONSTRAINT "email_log_message_log_fk" FOREIGN KEY ("message_log_id") REFERENCES "app"."message_log"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "email_log_user_idx" ON "app"."email_log"("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "email_log_booking_idx" ON "app"."email_log"("booking_id");
CREATE INDEX IF NOT EXISTS "email_log_request_idx" ON "app"."email_log"("request_id");

-- Tin email trong Hoạt động: gửi từ app (SENT / LOGGED) + người nhận; trống = mở ứng dụng email (mailto) như trước
ALTER TABLE "app"."message_log" ADD COLUMN IF NOT EXISTS "email_status" TEXT;
ALTER TABLE "app"."message_log" ADD COLUMN IF NOT EXISTS "email_to" TEXT;
