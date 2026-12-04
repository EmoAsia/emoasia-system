-- Invoice linh hoạt (docs/INVOICE.md): nhiều invoice / booking (mỗi invoice cho 1 người trả / 1 phần), USD hoặc VND,
-- đợt thanh toán tuỳ ý (thay bảng payment_due), giảm trừ, người thanh toán, xuất Invoice / Receipt, phiên bản mỗi lần gửi.
ALTER TABLE "app"."customer_invoice"
  ADD COLUMN "title" TEXT,
  -- Người thanh toán khác khách chính: { name, email, phone, address }
  ADD COLUMN "bill_to" JSONB,
  -- [{ id, part: DEPOSIT | BALANCE, label, dueDate (null = ngày đến), amount (null = tự tính), settle }]
  ADD COLUMN "installments" JSONB NOT NULL DEFAULT '[]',
  -- [{ label, amount }] (âm = giảm trừ, vd. "Offered bank fee" -50)
  ADD COLUMN "adjustments" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "doc_mode" TEXT NOT NULL DEFAULT 'INVOICE',
  -- Bản đã gửi khách: [{ n, mode, sentAt, sentById, data }]
  ADD COLUMN "versions" JSONB NOT NULL DEFAULT '[]',
  ADD CONSTRAINT "customer_invoice_currency_chk" CHECK ("currency" IN ('USD', 'VND')),
  ADD CONSTRAINT "customer_invoice_mode_chk" CHECK ("doc_mode" IN ('INVOICE', 'RECEIPT'));

ALTER TABLE "app"."customer_invoice" DROP CONSTRAINT "customer_invoice_status_chk";
ALTER TABLE "app"."customer_invoice" ADD CONSTRAINT "customer_invoice_status_chk" CHECK ("status" IN ('DRAFT', 'SENT', 'VOID'));
ALTER TABLE "app"."customer_invoice" DROP COLUMN "show_received";

-- Tiền khách trả thuộc invoice nào (booking có nhiều invoice)
ALTER TABLE "app"."payment" ADD COLUMN "invoice_id" UUID;
ALTER TABLE "app"."payment" ADD CONSTRAINT "payment_invoice_fk" FOREIGN KEY ("invoice_id") REFERENCES "app"."customer_invoice"("id") ON DELETE SET NULL;
CREATE INDEX "payment_invoice_idx" ON "app"."payment"("invoice_id");

-- Lịch thanh toán nằm trong invoice
DROP TABLE "app"."payment_due";
