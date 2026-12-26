-- Nền tảng (12/2026): 1) báo thay đổi chỉ khi có dòng đổi thật; 2) index khoá ngoại còn thiếu; 3) chặn dữ liệu vô lý ngay ở DB.
-- Cộng thêm, chạy lại nhiều lần được. Bản app cũ trên cùng database vẫn ghi được: chỉ chặn thứ bản cũ cũng không cho nhập ở form.

-- 1) Trigger theo câu lệnh chạy cả khi 0 dòng đổi (vd. xoá dòng báo giá kích khoá ngoại ON DELETE SET NULL sang ops_service),
--    làm mọi server đọc lại bảng đó. Bảng chuyển tiếp cho biết có dòng nào đổi không; mỗi loại câu lệnh phải là 1 trigger riêng.
CREATE OR REPLACE FUNCTION "app"."log_data_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text := 'emo.chg_' || TG_TABLE_NAME;
BEGIN
  -- Trong 1 giao dịch chỉ cần ghi 1 lần cho mỗi bảng (import hàng nghìn câu lệnh)
  IF coalesce(current_setting(k, true), '') = '1' THEN RETURN NULL; END IF;
  IF TG_NARGS > 0 AND TG_ARGV[0] = 'rows' THEN
    IF NOT EXISTS (SELECT 1 FROM changed) THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO "app"."data_change" ("tbl") VALUES (TG_TABLE_NAME);
  PERFORM set_config(k, '1', true);
  RETURN NULL;
END
$$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'app' AND g.tgname = c.relname || '_data_change' LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON app.%I', t || '_data_change', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON app.%I', t || '_data_change_ins', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON app.%I', t || '_data_change_upd', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON app.%I', t || '_data_change_del', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON app.%I REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.log_data_change(''rows'')', t || '_data_change_ins', t);
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON app.%I REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.log_data_change(''rows'')', t || '_data_change_upd', t);
    EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON app.%I REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION app.log_data_change(''rows'')', t || '_data_change_del', t);
    EXECUTE format('CREATE TRIGGER %I AFTER TRUNCATE ON app.%I FOR EACH STATEMENT EXECUTE FUNCTION app.log_data_change()', t || '_data_change', t);
  END LOOP;
END
$$;

-- 2) Khoá ngoại không có index: mỗi lần xoá / đổi dòng cha là quét cả bảng con (tự lưu báo giá xoá quote_line → quét ops_service theo từng dòng)
CREATE INDEX IF NOT EXISTS "ops_service_quote_line_idx" ON "app"."ops_service"("quote_line_id") WHERE "quote_line_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "ops_service_supplier_idx" ON "app"."ops_service"("supplier_id") WHERE "supplier_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "ops_service_supplier_request_idx" ON "app"."ops_service"("supplier_request_id") WHERE "supplier_request_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "booking_accepted_quote_idx" ON "app"."booking"("accepted_quote_id") WHERE "accepted_quote_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "document_link_request_idx" ON "app"."document_link"("request_id") WHERE "request_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "document_link_booking_idx" ON "app"."document_link"("booking_id") WHERE "booking_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "notification_request_idx" ON "app"."notification"("request_id") WHERE "request_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "notification_booking_idx" ON "app"."notification"("booking_id") WHERE "booking_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "notification_note_idx" ON "app"."notification"("note_id") WHERE "note_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "fin_txn_invoice_idx" ON "app"."fin_txn"("invoice_id") WHERE "invoice_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "fin_txn_payment_request_idx" ON "app"."fin_txn"("payment_request_id") WHERE "payment_request_id" IS NOT NULL;

-- 3) Sửa dòng sai có sẵn trước khi thêm ràng buộc
UPDATE "app"."booking" SET "end_date" = "start_date" WHERE "end_date" < "start_date";
UPDATE "app"."booking" SET "adults" = greatest("adults", 0), "children" = greatest("children", 0) WHERE "adults" < 0 OR "children" < 0;
UPDATE "app"."booking" SET "land_tour_vn" = greatest("land_tour_vn", 0), "land_tour_intl" = greatest("land_tour_intl", 0), "airfare" = greatest("airfare", 0)
  WHERE "land_tour_vn" < 0 OR "land_tour_intl" < 0 OR "airfare" < 0;
UPDATE "app"."payment_request_line" l SET "ops_service_id" = NULL WHERE "ops_service_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "app"."ops_service" s WHERE s.id = l."ops_service_id");
UPDATE "app"."fin_txn" t SET "payment_request_id" = NULL WHERE "payment_request_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "app"."payment_request" p WHERE p.id = t."payment_request_id");
-- Request ↔ booking là 1-1: request nhiều booking thì giữ booking mà request đang trỏ tới (không có thì bản tạo trước), các bản khác bỏ nối
WITH x AS (
  SELECT b.id, row_number() OVER (PARTITION BY b."request_id" ORDER BY (r."booking_id" IS NOT DISTINCT FROM b.id) DESC, b."created_at", b.id) AS n
    FROM "app"."booking" b JOIN "app"."request" r ON r.id = b."request_id")
UPDATE "app"."booking" b SET "request_id" = NULL FROM x WHERE x.id = b.id AND x.n > 1;
WITH x AS (
  SELECT r.id, row_number() OVER (PARTITION BY r."booking_id" ORDER BY (b."request_id" IS NOT DISTINCT FROM r.id) DESC, r."received_at", r.id) AS n
    FROM "app"."request" r JOIN "app"."booking" b ON b.id = r."booking_id")
UPDATE "app"."request" r SET "booking_id" = NULL FROM x WHERE x.id = r.id AND x.n > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "booking_request_key" ON "app"."booking"("request_id") WHERE "request_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "request_booking_key" ON "app"."request"("booking_id") WHERE "booking_id" IS NOT NULL;

DO $$
DECLARE c text[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ['booking', 'booking_dates_chk', 'CHECK ("end_date" >= "start_date")'],
    ['booking', 'booking_guests_chk', 'CHECK ("adults" >= 0 AND "children" >= 0)'],
    ['booking', 'booking_price_chk', 'CHECK ("land_tour_vn" >= 0 AND "land_tour_intl" >= 0 AND "airfare" >= 0)'],
    ['booking', 'booking_ops_status_chk', 'CHECK ("ops_status" IN (''NOT_SENT'', ''IN_PROGRESS'', ''COMPLETED''))'],
    ['request', 'request_status_chk', 'CHECK ("status" IN (''NEW'', ''CONTACTED'', ''QUOTED'', ''FOLLOW_UP'', ''WON'', ''LOST''))'],
    ['ops_service', 'ops_service_status_chk', 'CHECK ("status" IN (''PENDING'', ''REQUESTED'', ''ON_HOLD'', ''WAITLIST'', ''BOOKED'', ''DECLINED'', ''CANCELLED''))'],
    ['ops_service', 'ops_service_amount_chk', 'CHECK ("quantity" >= 0 AND "unit_price" >= 0)'],
    ['payment_request_line', 'payment_request_line_amount_chk', 'CHECK ("amount" > 0)'],
    ['payment_request_line', 'payment_request_line_service_fk', 'FOREIGN KEY ("ops_service_id") REFERENCES "app"."ops_service"("id") ON DELETE SET NULL'],
    ['fin_txn', 'fin_txn_payment_request_fk', 'FOREIGN KEY ("payment_request_id") REFERENCES "app"."payment_request"("id") ON DELETE SET NULL']
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c[2]) THEN
      -- NOT VALID: chặn từ lần ghi sau; dòng cũ còn sai (nếu có) không làm hỏng migration
      EXECUTE format('ALTER TABLE app.%I ADD CONSTRAINT %I %s NOT VALID', c[1], c[2], c[3]);
    END IF;
  END LOOP;
END
$$;
