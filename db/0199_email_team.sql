-- Thư nội bộ gửi cho team qua MCP (tool send_team_email) — thêm loại 'TEAM' cho email_log
ALTER TABLE "app"."email_log" DROP CONSTRAINT IF EXISTS "email_log_kind_chk";
ALTER TABLE "app"."email_log" ADD CONSTRAINT "email_log_kind_chk" CHECK ("kind" IN ('CUSTOMER', 'SUPPLIER', 'TEST', 'TEAM'));
