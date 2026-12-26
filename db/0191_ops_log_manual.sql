-- Nhật ký điều hành: việc app tự ghi (gửi NCC, dời ngày, phân công…) nằm ở Activity log; Internal notes và Operation notes chỉ còn chữ người viết
ALTER TABLE "app"."ops_log" ADD COLUMN IF NOT EXISTS "manual" BOOLEAN NOT NULL DEFAULT false;
