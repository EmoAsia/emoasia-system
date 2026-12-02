-- Quản trị "đăng nhập thay" người dùng: phiên của người dùng được tạo bởi quản trị (impersonator_id), hết hạn 1 giờ.
-- Không thông báo cho người dùng; mọi lần bắt đầu / kết thúc / thao tác ghi vào audit_log kèm id quản trị.
ALTER TABLE "app"."session" ADD COLUMN "impersonator_id" UUID;
ALTER TABLE "app"."session" ADD CONSTRAINT "session_impersonator_fk" FOREIGN KEY ("impersonator_id") REFERENCES "app"."app_user"("id") ON DELETE CASCADE;
