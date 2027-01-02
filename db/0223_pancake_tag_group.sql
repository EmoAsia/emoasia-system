-- Nhóm của tag Pancake trong app (Pancake không có nhóm): thanh tag ở khung chat và bộ lọc chia theo nhóm.
-- Trống = app tự đoán theo tên (src/lib/domain/chat-tags.ts); Quản trị xếp lại ở Quản trị › Tích hợp.
ALTER TABLE "app"."pancake_tag" ADD COLUMN IF NOT EXISTS "grp" TEXT;
ALTER TABLE "app"."pancake_tag" DROP CONSTRAINT IF EXISTS "pancake_tag_grp_chk";
ALTER TABLE "app"."pancake_tag" ADD CONSTRAINT "pancake_tag_grp_chk" CHECK ("grp" IN ('STAGE', 'FOLLOW_UP', 'LOST', 'PROGRAM', 'LABEL'));
-- Thứ tự tag trên trang Pancake (thứ tự API trả về)
ALTER TABLE "app"."pancake_tag" ADD COLUMN IF NOT EXISTS "position" INTEGER;
-- Tải lại danh sách tag ngay lần mở trang kế tiếp để có thứ tự
UPDATE "app"."integration_channel" SET "tags_synced_at" = NULL;
