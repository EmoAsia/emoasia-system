-- D24: Booking form = bản chụp dịch vụ (không có giá) sales soạn; mỗi lần "Gửi điều hành" / "Gửi cập nhật" lưu 1 bản v1, v2…
-- Điều hành chỉ làm theo bản đã gửi. Phiếu điều tour (ops_service) nối dòng Booking form qua form_item_id;
-- dòng đã đặt NCC bị đổi / bỏ ở bản mới → pending_action CHANGE / CANCEL (+ pending_detail = giá trị mới) chờ điều hành xử lý.
CREATE TABLE IF NOT EXISTS "app"."booking_form_item" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  "category" TEXT NOT NULL,
  "date" DATE,
  "check_out" DATE,
  "region" TEXT,
  "description" TEXT NOT NULL,
  "detail" TEXT,
  "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
  "note" TEXT,
  "quote_line_id" UUID,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "removed" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "booking_form_item_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "booking_form_item_booking_idx" ON "app"."booking_form_item"("booking_id");

CREATE TABLE IF NOT EXISTS "app"."booking_form_version" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL,
  "items" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "note" TEXT,
  "from_quote_id" UUID,
  "sent_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "sent_by_id" UUID,
  CONSTRAINT "booking_form_version_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "booking_form_version_key" ON "app"."booking_form_version"("booking_id", "version");

ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "form_note" TEXT;
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "form_item_id" UUID;
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "pending_action" TEXT;
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "pending_detail" JSONB;
DO $$ BEGIN
  ALTER TABLE "app"."ops_service" ADD CONSTRAINT "ops_service_pending_action_check" CHECK ("pending_action" IN ('CHANGE', 'CANCEL'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Dữ liệu đang có: mỗi dòng Phiếu điều tour (trừ phí huỷ / dòng đã huỷ) → 1 dòng Booking form cùng id;
-- booking đã gửi điều hành → bản v1 "đã gửi" chụp các dòng đó.
INSERT INTO app.booking_form_item (id, booking_id, category, date, check_out, region, description, detail, quantity, note, quote_line_id, sort)
SELECT o.id, o.booking_id, o.category, o.date, o.check_out, o.region, o.description, o.detail, o.quantity, o.note, o.quote_line_id,
       row_number() OVER (PARTITION BY o.booking_id ORDER BY o.date NULLS LAST, o.category, o.description)::int
  FROM app.ops_service o
 WHERE o.category <> 'CANCELLATION' AND o.status <> 'CANCELLED' AND o.form_item_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM app.booking_form_item f WHERE f.id = o.id);
UPDATE app.ops_service o SET form_item_id = o.id
 WHERE o.form_item_id IS NULL AND EXISTS (SELECT 1 FROM app.booking_form_item f WHERE f.id = o.id);
INSERT INTO app.booking_form_version (booking_id, version, items, sent_at)
SELECT b.id, 1,
       COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                   'id', f.id, 'category', f.category, 'date', f.date, 'checkOut', f.check_out, 'region', f.region,
                   'description', f.description, 'detail', f.detail, 'quantity', f.quantity, 'note', f.note,
                   'quoteLineId', f.quote_line_id, 'sort', f.sort)) ORDER BY f.sort)
                   FROM app.booking_form_item f WHERE f.booking_id = b.id AND NOT f.removed), '[]'::jsonb),
       COALESCE(b.sent_to_ops_at::timestamptz, now())
  FROM app.booking b
 WHERE b.ops_status <> 'NOT_SENT'
   AND NOT EXISTS (SELECT 1 FROM app.booking_form_version v WHERE v.booking_id = b.id);
