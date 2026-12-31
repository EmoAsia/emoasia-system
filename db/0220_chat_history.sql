-- Tải chat cũ từ Pancake (docs/INTEGRATIONS.md "Tải chat cũ"): mỗi trang một tác vụ chạy nền từng đợt ngắn, dừng / chạy tiếp được.
CREATE TABLE IF NOT EXISTS "app"."chat_history_job" (
  "channel_id" UUID PRIMARY KEY REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE,
  -- Lấy hội thoại có hoạt động từ ngày này
  "from_at" TIMESTAMPTZ NOT NULL,
  -- RUNNING · PAUSED (bấm dừng, hoặc database gần đầy) · DONE · ERROR
  "status" TEXT NOT NULL DEFAULT 'RUNNING' CHECK ("status" IN ('RUNNING', 'PAUSED', 'DONE', 'ERROR')),
  -- Danh sách đi từ mới về cũ: đã tới thời điểm này; anchors = vài mã hội thoại cuối trang trước (cũ nhất đứng đầu) để lật trang kế
  "cursor_at" TIMESTAMPTZ,
  "anchors" JSONB NOT NULL DEFAULT '[]',
  "listed" BOOLEAN NOT NULL DEFAULT false,
  "added" INTEGER NOT NULL DEFAULT 0,
  "messages" INTEGER NOT NULL DEFAULT 0,
  -- Lỗi liên tiếp; lần chạy kế; giữ lượt để chỉ một nơi chạy
  "fails" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "next_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lease_until" TIMESTAMPTZ,
  "started_by_id" UUID REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "app"."chat_history_job" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emo_app') AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'app.chat_history_job'::regclass) THEN
    CREATE POLICY emo_app_all ON "app"."chat_history_job" TO emo_app USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Hội thoại tải tin không được (đã xoá trên Pancake…): thử vài lần rồi thôi
ALTER TABLE "app"."chat_conversation" ADD COLUMN IF NOT EXISTS "history_tries" SMALLINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "chat_conversation_history_idx" ON "app"."chat_conversation"("channel_id", "history_tries", "last_message_at" DESC) WHERE "history_synced_at" IS NULL;
-- Số trên menu đếm theo trạng thái, hỏi lại đều đặn: đọc chỉ mục thay vì cả bảng
CREATE INDEX IF NOT EXISTS "chat_conversation_count_idx" ON "app"."chat_conversation"("status") WHERE "customer_message_count" > 0;

-- Tìm theo nội dung tin: chỉ mục 3 chữ cái, không thì mỗi lần tìm phải đọc hết mọi tin. PGlite (local, test) không có pg_trgm: bỏ qua, vẫn tìm được
DO $$
DECLARE ns TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_trgm') THEN RETURN; END IF;
  CREATE SCHEMA IF NOT EXISTS "extensions";
  CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA "extensions";
  SELECT n.nspname INTO ns FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm';
  EXECUTE format('CREATE INDEX IF NOT EXISTS "chat_message_body_trgm" ON "app"."chat_message" USING gin ("app"."fold_text"("body") %I.gin_trgm_ops)', ns);
END $$;
