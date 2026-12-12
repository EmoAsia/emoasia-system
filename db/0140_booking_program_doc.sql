-- Chương trình chính của booking là file ngoài (link ở Tài liệu): booking.program_doc_id trỏ tới 1 document_link.
-- Chỉ cộng thêm cột; xoá link thì tự bỏ đánh dấu.
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "program_doc_id" UUID;
DO $$ BEGIN
  ALTER TABLE "app"."booking" ADD CONSTRAINT "booking_program_doc_fk" FOREIGN KEY ("program_doc_id") REFERENCES "app"."document_link"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
