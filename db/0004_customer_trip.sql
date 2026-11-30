-- Đợt A1: Khách hàng (gộp trùng theo SĐT/email) + lịch thanh toán dự kiến.
-- "Chuyến đi" = request (gốc) + booking (nếu đã chốt) — quan hệ 1-1 đã có, không cần bảng mới.

CREATE TABLE "app"."customer" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  -- 9 chữ số cuối của SĐT để so trùng (bỏ mã quốc gia, dấu cách, +)
  "phone_key" TEXT,
  "nationality" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "customer_phone_key_idx" ON "app"."customer"("phone_key");
CREATE INDEX "customer_email_idx" ON "app"."customer"(lower("email"));

ALTER TABLE "app"."request" ADD COLUMN "customer_id" UUID;
ALTER TABLE "app"."request" ADD CONSTRAINT "request_customer_fk" FOREIGN KEY ("customer_id") REFERENCES "app"."customer"("id") ON DELETE SET NULL;
CREATE INDEX "request_customer_idx" ON "app"."request"("customer_id");

-- Lịch thanh toán dự kiến của booking (cọc, đợt 2, còn lại…). Tiền thực thu vẫn ở bảng payment.
CREATE TABLE "app"."payment_due" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "label" TEXT NOT NULL,
  "due_date" DATE NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_due_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_due_amount_chk" CHECK ("amount" > 0),
  CONSTRAINT "payment_due_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE
);
CREATE INDEX "payment_due_booking_idx" ON "app"."payment_due"("booking_id", "due_date");

-- Gán khách hàng cho các request đã có (gộp theo SĐT, rồi email)
DO $$
DECLARE r RECORD; k TEXT; e TEXT; cid UUID;
BEGIN
  FOR r IN SELECT * FROM "app"."request" ORDER BY "received_at", "created_at" LOOP
    k := NULLIF(right(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g'), 9), '');
    IF k IS NOT NULL AND length(k) < 7 THEN k := NULL; END IF;
    e := NULLIF(lower(btrim(coalesce(r.email, ''))), '');
    cid := NULL;
    IF k IS NOT NULL THEN SELECT id INTO cid FROM "app"."customer" WHERE phone_key = k LIMIT 1; END IF;
    IF cid IS NULL AND e IS NOT NULL THEN SELECT id INTO cid FROM "app"."customer" WHERE lower(email) = e LIMIT 1; END IF;
    IF cid IS NULL THEN
      INSERT INTO "app"."customer" (name, email, phone, phone_key, nationality)
      VALUES (r.customer_name, e, r.phone, k, r.nationality) RETURNING id INTO cid;
    END IF;
    UPDATE "app"."request" SET customer_id = cid WHERE id = r.id;
  END LOOP;
END $$;
