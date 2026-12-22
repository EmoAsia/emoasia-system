-- Phiếu điều tour: dịch vụ khách tự đặt (không đặt NCC, không tính tiền) + ghi chú việc còn lại của tour.
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "self_booked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "ops_todo" TEXT;
