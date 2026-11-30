-- Thông báo trong app: hiện dùng cho @nhắc tên trong internal note.
-- request_id / booking_id trỏ tới chuyến đi để mở thẳng; read_at = NULL là chưa đọc.
CREATE TABLE "app"."notification" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "actor_id" UUID,
  "kind" TEXT NOT NULL,
  "note_id" UUID,
  "request_id" UUID,
  "booking_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "read_at" TIMESTAMPTZ,
  CONSTRAINT "notification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION')),
  CONSTRAINT "notification_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE,
  CONSTRAINT "notification_actor_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "notification_note_fk" FOREIGN KEY ("note_id") REFERENCES "app"."internal_note"("id") ON DELETE CASCADE,
  CONSTRAINT "notification_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE,
  CONSTRAINT "notification_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE INDEX "notification_user_idx" ON "app"."notification"("user_id", "read_at", "created_at" DESC);
