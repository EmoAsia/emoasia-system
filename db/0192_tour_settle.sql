-- Quyết toán tour (Kế toán chốt sau khi tour Hoàn tất): dùng lại booking.settled_at / settled_by_id có từ 0103.
-- Tour chưa hoàn tất mà còn dấu quyết toán của module cũ thì xoá dấu, không thì hoàn tất xong đã hiện "Đã quyết toán".
UPDATE "app"."booking" SET "settled_at" = NULL, "settled_by_id" = NULL WHERE "settled_at" IS NOT NULL AND "ops_status" <> 'COMPLETED';
