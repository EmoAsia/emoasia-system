-- O3: Rooming list, xác nhận cuối / voucher cho khách, phiếu guide, trả nhà cung cấp gộp + hoá đơn.

-- Phòng của từng khách trong đoàn (vd. "R1 DBL") để in rooming list gửi khách sạn
ALTER TABLE "app"."traveller" ADD COLUMN "room" TEXT;

-- Hoá đơn của NCC cho từng dịch vụ
ALTER TABLE "app"."ops_service"
  ADD COLUMN "invoice_no" TEXT,
  ADD COLUMN "invoice_received_at" DATE;

-- Thanh toán NCC: phương thức, người ghi, gom theo đợt trả nhiều dịch vụ một lần
ALTER TABLE "app"."supplier_payment"
  ADD COLUMN "method" TEXT,
  ADD COLUMN "batch_id" UUID,
  ADD COLUMN "created_by_id" UUID REFERENCES "app"."app_user"("id") ON DELETE SET NULL;
CREATE INDEX "supplier_payment_batch_idx" ON "app"."supplier_payment"("batch_id");

-- Link riêng (không cần đăng nhập): xác nhận cuối / voucher cho khách, phiếu cho guide
ALTER TABLE "app"."booking"
  ADD COLUMN "voucher_token" TEXT,
  ADD COLUMN "guide_token" TEXT;
CREATE UNIQUE INDEX "booking_voucher_token_key" ON "app"."booking"("voucher_token") WHERE "voucher_token" IS NOT NULL;
CREATE UNIQUE INDEX "booking_guide_token_key" ON "app"."booking"("guide_token") WHERE "guide_token" IS NOT NULL;
