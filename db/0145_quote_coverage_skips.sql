-- Bảng tick: ô "chương trình cần mà chưa có dịch vụ" sales đánh dấu Không cần ({s: nhóm, d: ngày, note, by}).
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "coverage_skips" JSONB NOT NULL DEFAULT '[]'::jsonb;
