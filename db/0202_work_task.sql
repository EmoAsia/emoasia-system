-- Công việc (12/2026, docs/TASKS.md): việc giao tay hoặc ghi qua API / MCP. Khác "Việc cần làm" ở Dashboard (app tự tính, không lưu).
-- Không nạp vào db() (số dòng tăng mãi) nên không có trigger data_change. Chỉ thêm bảng, chạy lại được.
CREATE TABLE IF NOT EXISTS "app"."work_task" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "team" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "detail" TEXT,
  "status" TEXT NOT NULL DEFAULT 'TODO',
  "due_date" DATE,
  -- HH:MM, giờ Việt Nam
  "due_time" TEXT,
  "booking_id" UUID,
  "request_id" UUID,
  "link" TEXT,
  -- Mã do bên gọi API đặt: ghi lại cùng mã không tạo việc thứ hai
  "external_ref" TEXT,
  "created_by" UUID,
  "done_by" UUID,
  "done_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "work_task_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "work_task_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE SET NULL,
  CONSTRAINT "work_task_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE SET NULL,
  CONSTRAINT "work_task_created_fk" FOREIGN KEY ("created_by") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "work_task_done_fk" FOREIGN KEY ("done_by") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "work_task_chk" CHECK (
    "team" IN ('OPS', 'SALES') AND "status" IN ('TODO', 'DOING', 'DONE')
    AND length(btrim("title")) BETWEEN 1 AND 200 AND length("detail") <= 2000
    AND ("due_time" IS NULL OR ("due_date" IS NOT NULL AND "due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
    AND ("link" IS NULL OR "link" ~ '^https?://')
    AND ("status" = 'DONE') = ("done_at" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "work_task_external_ref_key" ON "app"."work_task"("external_ref");
CREATE INDEX IF NOT EXISTS "work_task_open_idx" ON "app"."work_task"("team", "due_date") WHERE "status" <> 'DONE';
CREATE INDEX IF NOT EXISTS "work_task_booking_idx" ON "app"."work_task"("booking_id") WHERE "booking_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "work_task_request_idx" ON "app"."work_task"("request_id") WHERE "request_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "work_task_updated_idx" ON "app"."work_task"("updated_at");

-- Người phụ trách: một việc nhiều người, trộn được sales và điều hành. Không có dòng nào = việc chung của team
CREATE TABLE IF NOT EXISTS "app"."work_task_assignee" (
  "task_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "work_task_assignee_pkey" PRIMARY KEY ("task_id", "user_id"),
  CONSTRAINT "work_task_assignee_task_fk" FOREIGN KEY ("task_id") REFERENCES "app"."work_task"("id") ON DELETE CASCADE,
  CONSTRAINT "work_task_assignee_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "work_task_assignee_user_idx" ON "app"."work_task_assignee"("user_id");

ALTER TABLE "app"."work_task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app"."work_task_assignee" ENABLE ROW LEVEL SECURITY;
-- Role của app chịu RLS: bật mà không có policy là đọc ra rỗng (db/0201). Local / test (PGlite) không có role này
DO $$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'emo_app') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['work_task', 'work_task_assignee'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = ('app.' || t)::regclass) THEN
      EXECUTE format('CREATE POLICY emo_app_all ON app.%I TO emo_app USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
END
$$;
