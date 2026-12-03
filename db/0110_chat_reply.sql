-- GĐ3 tích hợp Pancake: tin gửi từ app (ai gửi) + thời điểm tải lịch sử tin từ Pancake.
ALTER TABLE "app"."chat_message" ADD COLUMN "sent_by_id" UUID;
ALTER TABLE "app"."chat_message" ADD CONSTRAINT "chat_message_sent_by_fk" FOREIGN KEY ("sent_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
ALTER TABLE "app"."chat_conversation" ADD COLUMN "history_synced_at" TIMESTAMPTZ;
