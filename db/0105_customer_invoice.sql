-- Invoice thanh toán gửi khách (USD): dòng dịch vụ, % cọc, link riêng cho khách (/i/[token]) — xem docs/INVOICE.md
CREATE TABLE "app"."customer_invoice" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "invoice_no" TEXT NOT NULL,
  "issued_date" DATE NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "fx_rate" DECIMAL(14,2) NOT NULL,
  -- [{ group: PACKAGE | OTHER, description, pax, unitPrice }]
  "lines" JSONB NOT NULL DEFAULT '[]',
  "deposit_land_pct" DECIMAL(5,2) NOT NULL DEFAULT 20,
  "deposit_other_pct" DECIMAL(5,2) NOT NULL DEFAULT 100,
  "show_received" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "token" TEXT,
  "sent_at" TIMESTAMPTZ,
  "view_count" INTEGER NOT NULL DEFAULT 0,
  "first_viewed_at" TIMESTAMPTZ,
  "last_viewed_at" TIMESTAMPTZ,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "customer_invoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_invoice_status_chk" CHECK ("status" IN ('DRAFT', 'SENT')),
  CONSTRAINT "customer_invoice_pct_chk" CHECK ("deposit_land_pct" BETWEEN 0 AND 100 AND "deposit_other_pct" BETWEEN 0 AND 100),
  CONSTRAINT "customer_invoice_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE INDEX "customer_invoice_booking_idx" ON "app"."customer_invoice"("booking_id");
CREATE UNIQUE INDEX "customer_invoice_token_key" ON "app"."customer_invoice"("token") WHERE "token" IS NOT NULL;
CREATE UNIQUE INDEX "customer_invoice_no_key" ON "app"."customer_invoice"("invoice_no");
