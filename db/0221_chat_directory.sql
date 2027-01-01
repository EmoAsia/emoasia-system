-- Danh bạ hội thoại Pancake (docs/INTEGRATIONS.md "Danh bạ hội thoại"): tên + mã hội thoại chưa có trong app, không kèm tin.
-- Tìm theo tên ra hội thoại cũ rồi chỉ tải đúng cuộc đó (API Pancake không tìm được theo tên).
CREATE TABLE IF NOT EXISTS "app"."chat_directory" (
  "channel_id" UUID NOT NULL REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE,
  "external_id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  -- Tên bỏ dấu tính sẵn: fold_text chậm, không tính lại mỗi lần tìm
  "name_key" TEXT GENERATED ALWAYS AS ("app"."fold_text"("name")) STORED,
  "assignee_ids" JSONB,
  "last_at" TIMESTAMPTZ NOT NULL,
  PRIMARY KEY ("channel_id", "external_id")
);

CREATE TABLE IF NOT EXISTS "app"."chat_directory_job" (
  "channel_id" UUID PRIMARY KEY REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE,
  "from_at" TIMESTAMPTZ NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RUNNING' CHECK ("status" IN ('RUNNING', 'PAUSED', 'DONE', 'ERROR')),
  "cursor_at" TIMESTAMPTZ,
  "anchors" JSONB NOT NULL DEFAULT '[]',
  "fails" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "next_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lease_until" TIMESTAMPTZ,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE "app"."chat_directory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."chat_directory_job" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emo_app') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['chat_directory', 'chat_directory_job'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = ('app.' || t)::regclass) THEN
      EXECUTE format('CREATE POLICY emo_app_all ON "app".%I TO emo_app USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END $$;
