-- O1: Quy trình điều hành với nhà cung cấp, người phụ trách booking, danh sách kiểm tra trước khởi hành.

-- Trạng thái dịch vụ chi tiết (giữ nguyên PENDING / BOOKED / CANCELLED đã có):
-- PENDING (chưa đặt) · REQUESTED (đã gửi yêu cầu) · ON_HOLD (NCC giữ chỗ có hạn) · WAITLIST (chờ chỗ)
-- BOOKED (đã xác nhận) · DECLINED (NCC từ chối / hết chỗ) · CANCELLED (huỷ)
ALTER TABLE "app"."ops_service"
  ADD COLUMN "hold_until" DATE,
  ADD COLUMN "deposit_due" DATE,
  ADD COLUMN "requested_at" TIMESTAMPTZ,
  ADD COLUMN "confirmed_at" TIMESTAMPTZ,
  ADD COLUMN "supplier_note" TEXT,
  ADD COLUMN "supplier_request_id" UUID,
  ADD CONSTRAINT "ops_service_status_chk" CHECK ("status" IN ('PENDING', 'REQUESTED', 'ON_HOLD', 'WAITLIST', 'BOOKED', 'DECLINED', 'CANCELLED'));

-- Yêu cầu đặt dịch vụ gửi 1 nhà cung cấp cho 1 booking (gồm 1 hoặc nhiều dịch vụ).
-- NCC mở link /s/{token} (không cần tài khoản) để xác nhận / giữ chỗ / báo hết chỗ, nhập mã đặt chỗ.
CREATE TABLE "app"."supplier_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "supplier_id" UUID,
  "supplier_name" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "channel" TEXT,
  "message" TEXT NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "viewed_at" TIMESTAMPTZ,
  "responded_at" TIMESTAMPTZ,
  CONSTRAINT "supplier_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_request_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "supplier_request_supplier_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."supplier"("id") ON DELETE SET NULL,
  CONSTRAINT "supplier_request_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "supplier_request_token_key" ON "app"."supplier_request"("token");
CREATE INDEX "supplier_request_booking_idx" ON "app"."supplier_request"("booking_id");

ALTER TABLE "app"."ops_service"
  ADD CONSTRAINT "ops_service_supplier_request_fk" FOREIGN KEY ("supplier_request_id") REFERENCES "app"."supplier_request"("id") ON DELETE SET NULL;

-- Điều hành phụ trách booking; mốc đã gửi xác nhận cuối cho khách
ALTER TABLE "app"."booking"
  ADD COLUMN "ops_owner_id" UUID REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  ADD COLUMN "final_confirmation_at" TIMESTAMPTZ;

-- Thông báo khi NCC trả lời yêu cầu
ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED', 'SUPPLIER_REPLY'));
