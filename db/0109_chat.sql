-- GĐ1 tích hợp Pancake: hội thoại + tin nhắn dựng từ sự kiện webhook (app.chat_event), trạng thái xử lý lead.
CREATE TABLE "app"."chat_conversation" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "channel_id" UUID NOT NULL,
  -- Mã hội thoại phía Pancake
  "external_id" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'INBOX',
  -- Khách: mã người dùng trên nền tảng (from.id), mã khách Pancake, tên, email, SĐT phát hiện trong tin
  "customer_ext_id" TEXT,
  "pancake_customer_id" TEXT,
  "customer_name" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "post_id" TEXT,
  "post_text" TEXT,
  "snippet" TEXT,
  "last_message_at" TIMESTAMPTZ,
  "last_customer_message_at" TIMESTAMPTZ,
  "customer_message_count" INTEGER NOT NULL DEFAULT 0,
  -- NEW: chưa xử lý · LEAD: đã tạo request · LINKED: gắn vào request có sẵn · IGNORED: bỏ qua
  "status" TEXT NOT NULL DEFAULT 'NEW',
  "request_id" UUID,
  "handled_by_id" UUID,
  "handled_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_conversation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_conversation_channel_fk" FOREIGN KEY ("channel_id") REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE,
  CONSTRAINT "chat_conversation_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE SET NULL,
  CONSTRAINT "chat_conversation_handled_by_fk" FOREIGN KEY ("handled_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "chat_conversation_status_chk" CHECK ("status" IN ('NEW', 'LEAD', 'LINKED', 'IGNORED'))
);
CREATE UNIQUE INDEX "chat_conversation_ext_key" ON "app"."chat_conversation"("channel_id", "external_id");
CREATE INDEX "chat_conversation_status_idx" ON "app"."chat_conversation"("status", "last_customer_message_at");
CREATE INDEX "chat_conversation_request_idx" ON "app"."chat_conversation"("request_id");

CREATE TABLE "app"."chat_message" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "conversation_id" UUID NOT NULL,
  "external_id" TEXT NOT NULL,
  "from_customer" BOOLEAN NOT NULL,
  "sender_name" TEXT,
  "body" TEXT,
  "attachments" JSONB,
  "sent_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_message_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_message_conversation_fk" FOREIGN KEY ("conversation_id") REFERENCES "app"."chat_conversation"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "chat_message_ext_key" ON "app"."chat_message"("conversation_id", "external_id");
CREATE INDEX "chat_message_sent_idx" ON "app"."chat_message"("conversation_id", "sent_at");

-- Thông báo cho sales khi Sales Manager giao lead
ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED', 'SUPPLIER_REPLY', 'BOOKING_CHANGED', 'SETTLEMENT', 'OPS_ASSIGNED', 'LEAD_ASSIGNED'));
