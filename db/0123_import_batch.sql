-- D22 GĐ3 — Lần nhập danh mục theo mẫu xlsx (docs/CATALOG.md §3.9). Mỗi thay đổi ghi audit_log kèm batch_id trong detail.
CREATE TABLE IF NOT EXISTS "app"."import_batch" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- catalog
  "kind" TEXT NOT NULL DEFAULT 'catalog',
  "file_name" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Số tạo / sửa / không đổi / ngưng theo tab, số cảnh báo
  "summary" JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "import_batch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "import_batch_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "import_batch_created_idx" ON "app"."import_batch"("kind", "created_at" DESC);
