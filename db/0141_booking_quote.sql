-- Chương trình thuộc về booking (độc lập với request): quote có 1 chủ — request (lịch sử chào giá) HOẶC booking.
-- Lúc chốt, bản được chọn ở request được CHÉP thành chương trình của booking (cùng số RV); sau đó chỉ sửa ở booking.
-- booking.accepted_quote_id = bản chính hiện hành (luôn là quote của chính booking).
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "booking_id" UUID;
DO $$ BEGIN
  ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "app"."quote" ALTER COLUMN "request_id" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "quote_booking_revision_key" ON "app"."quote"("booking_id", "revision") WHERE "booking_id" IS NOT NULL;

-- Dữ liệu đang có: bản sửa sau chốt (tạo trong booking) chuyển sang booking; bản chốt chép thành chương trình của booking
DO $$
DECLARE
  b RECORD;
  acc RECORD;
  nq UUID;
BEGIN
  FOR b IN SELECT id, request_id, accepted_quote_id, closed_at FROM app.booking WHERE request_id IS NOT NULL LOOP
    SELECT id, revision INTO acc FROM app.quote WHERE id = b.accepted_quote_id AND request_id = b.request_id;
    UPDATE app.quote SET booking_id = b.id, request_id = NULL
     WHERE request_id = b.request_id AND booking_id IS NULL
       AND (CASE WHEN acc.id IS NOT NULL THEN revision > acc.revision ELSE created_at::date >= b.closed_at END);
    IF acc.id IS NULL THEN CONTINUE; END IF;
    nq := gen_random_uuid();
    CREATE TEMP TABLE _q ON COMMIT DROP AS SELECT * FROM app.quote WHERE id = acc.id;
    UPDATE _q SET id = nq, request_id = NULL, booking_id = b.id, share_token = NULL, view_count = 0, first_viewed_at = NULL, last_viewed_at = NULL;
    INSERT INTO app.quote SELECT * FROM _q;
    CREATE TEMP TABLE _d ON COMMIT DROP AS SELECT * FROM app.quote_day WHERE quote_id = acc.id;
    UPDATE _d SET id = gen_random_uuid(), quote_id = nq;
    INSERT INTO app.quote_day SELECT * FROM _d;
    CREATE TEMP TABLE _bl ON COMMIT DROP AS SELECT * FROM app.quote_block WHERE quote_id = acc.id;
    UPDATE _bl SET id = gen_random_uuid(), quote_id = nq;
    INSERT INTO app.quote_block SELECT * FROM _bl;
    CREATE TEMP TABLE _m ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM app.quote_line WHERE quote_id = acc.id;
    CREATE TEMP TABLE _l ON COMMIT DROP AS SELECT * FROM app.quote_line WHERE quote_id = acc.id;
    UPDATE _l SET id = _m.new_id, quote_id = nq FROM _m WHERE _l.id = _m.old_id;
    INSERT INTO app.quote_line SELECT * FROM _l;
    UPDATE app.ops_service s SET quote_line_id = _m.new_id FROM _m WHERE s.quote_line_id = _m.old_id AND s.booking_id = b.id;
    UPDATE app.booking SET accepted_quote_id = nq WHERE id = b.id;
    DROP TABLE _q; DROP TABLE _d; DROP TABLE _bl; DROP TABLE _m; DROP TABLE _l;
  END LOOP;
END $$;

DO $$ BEGIN
  ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_owner_chk" CHECK (("request_id" IS NULL) <> ("booking_id" IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
