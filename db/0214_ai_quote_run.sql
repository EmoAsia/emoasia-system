-- Báo giá bằng AI (12/2026, docs/AI.md): một lần chạy lên chương trình → tính giá → soạn tin, chạy tiếp trên server khi sales mở khách khác.
-- Không nạp vào db() nên không có trigger data_change. Chỉ thêm bảng, chạy lại được.
CREATE TABLE IF NOT EXISTS "app"."ai_quote_run" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID NOT NULL,
  "quote_id" UUID,
  "conversation_id" UUID,
  "user_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  -- Bước đang làm: 1 chương trình, 2 tính giá, 3 soạn tin
  "step" INT NOT NULL DEFAULT 1,
  "child_ages" INT[] NOT NULL DEFAULT '{}',
  -- { draft, warnings, questions, assumptions, price, incomplete }
  "out" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "error" TEXT,
  "sent_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ai_quote_run_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_quote_run_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE,
  CONSTRAINT "ai_quote_run_quote_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE SET NULL,
  CONSTRAINT "ai_quote_run_chat_fk" FOREIGN KEY ("conversation_id") REFERENCES "app"."chat_conversation"("id") ON DELETE SET NULL,
  CONSTRAINT "ai_quote_run_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE,
  CONSTRAINT "ai_quote_run_chk" CHECK ("status" IN ('RUNNING', 'DONE', 'FAILED', 'STOPPED') AND "step" BETWEEN 1 AND 3)
);
-- Mỗi request chỉ một lần chạy đang mở: bấm 2 lần, 2 người cùng bấm không tạo 2 báo giá
CREATE UNIQUE INDEX IF NOT EXISTS "ai_quote_run_open_key" ON "app"."ai_quote_run"("request_id") WHERE "status" = 'RUNNING';
CREATE INDEX IF NOT EXISTS "ai_quote_run_request_idx" ON "app"."ai_quote_run"("request_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "ai_quote_run_user_idx" ON "app"."ai_quote_run"("user_id", "created_at");

ALTER TABLE "app"."ai_quote_run" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emo_app') AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'app.ai_quote_run'::regclass) THEN
    CREATE POLICY emo_app_all ON "app"."ai_quote_run" TO emo_app USING (true) WITH CHECK (true);
  END IF;
END
$$;
