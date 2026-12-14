-- D26: Đề nghị thanh toán NCC / tạm ứng guide — điều hành đề nghị → Kế toán lập lệnh → (Quản lý duyệt trên ngân hàng) → Kế toán ghi Đã chi.
-- Một đề nghị = một NCC (hoặc một guide), gộp được nhiều booking; mỗi dòng biết booking + dịch vụ.
CREATE TABLE IF NOT EXISTS "app"."payment_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "supplier_id" UUID,
  "supplier_name" TEXT,
  "resource_id" UUID,
  "kind" TEXT NOT NULL DEFAULT 'FULL',
  "amount" DECIMAL(14,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'VND',
  "due_date" DATE,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "attachments" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "requested_by_id" UUID,
  "requested_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "ordered_by_id" UUID,
  "ordered_at" TIMESTAMPTZ,
  "paid_by_id" UUID,
  "paid_at" TIMESTAMPTZ,
  "paid_date" DATE,
  "paid_account_id" UUID,
  "reject_reason" TEXT,
  "rejected_by_id" UUID,
  "rejected_at" TIMESTAMPTZ,
  CONSTRAINT "payment_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_request_kind_check" CHECK ("kind" IN ('DEPOSIT', 'FULL', 'ADVANCE')),
  CONSTRAINT "payment_request_status_check" CHECK ("status" IN ('PENDING', 'ORDERED', 'PAID', 'REJECTED'))
);
CREATE INDEX IF NOT EXISTS "payment_request_status_idx" ON "app"."payment_request"("status");

CREATE TABLE IF NOT EXISTS "app"."payment_request_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID NOT NULL REFERENCES "app"."payment_request"("id") ON DELETE CASCADE,
  "booking_id" UUID NOT NULL REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  "ops_service_id" UUID,
  "amount" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "payment_request_line_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "payment_request_line_request_idx" ON "app"."payment_request_line"("request_id");
CREATE INDEX IF NOT EXISTS "payment_request_line_service_idx" ON "app"."payment_request_line"("ops_service_id");

ALTER TABLE "app"."fin_txn" ADD COLUMN IF NOT EXISTS "payment_request_id" UUID;
