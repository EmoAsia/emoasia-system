-- D4: Khách xác nhận chương trình; báo giá chốt → booking + Phiếu điều tour; so vốn báo giá ↔ vốn thực.

ALTER TABLE "app"."quote"
  ADD COLUMN "customer_confirmed_at" TIMESTAMPTZ,
  ADD COLUMN "customer_confirm_name" TEXT,
  ADD COLUMN "customer_confirm_note" TEXT;

ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED'));

-- Dịch vụ điều hành sinh từ dòng báo giá (cột đã có sẵn từ MVP)
ALTER TABLE "app"."ops_service"
  ADD CONSTRAINT "ops_service_quote_line_fk" FOREIGN KEY ("quote_line_id") REFERENCES "app"."quote_line"("id") ON DELETE SET NULL;
