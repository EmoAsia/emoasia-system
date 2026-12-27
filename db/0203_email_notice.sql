-- Email thông báo app tự gửi từ địa chỉ chung (vd. @nhắc tên trong internal note) — thêm loại 'NOTICE' cho email_log
ALTER TABLE "app"."email_log" DROP CONSTRAINT IF EXISTS "email_log_kind_chk";
ALTER TABLE "app"."email_log" ADD CONSTRAINT "email_log_kind_chk" CHECK ("kind" IN ('CUSTOMER', 'SUPPLIER', 'TEST', 'TEAM', 'NOTICE'));
