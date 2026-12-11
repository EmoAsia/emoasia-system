-- Số booking cố định (booking_no): EA{YY}-{NNNN}, YY = năm khởi hành, NNNN đếm lại mỗi năm.
-- Cấp 1 lần khi tạo booking (trigger, mọi đường: app, import, dữ liệu mẫu), không bao giờ đổi — kể cả khi đổi ngày đi / huỷ.
-- Dùng cho khách (voucher, chương trình, invoice), Thu chi, khoá import. Code tour vẫn là nhãn nhận biết nhanh, đổi được.
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "booking_no" TEXT;

CREATE OR REPLACE FUNCTION "app"."booking_no_assign"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prefix TEXT;
  n INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Không đổi số đã cấp
    IF OLD."booking_no" IS NOT NULL THEN NEW."booking_no" := OLD."booking_no"; END IF;
    IF NEW."booking_no" IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  IF NEW."booking_no" IS NOT NULL AND btrim(NEW."booking_no") <> '' THEN
    NEW."booking_no" := upper(btrim(NEW."booking_no"));
    RETURN NEW;
  END IF;
  prefix := 'EA' || to_char(NEW."start_date", 'YY') || '-';
  -- Khoá theo năm để 2 booking tạo cùng lúc không lấy trùng số
  PERFORM pg_advisory_xact_lock(hashtext('app.booking_no.' || prefix));
  SELECT COALESCE(max(substr("booking_no", length(prefix) + 1)::INTEGER), 0) + 1 INTO n
    FROM "app"."booking"
    WHERE "booking_no" LIKE prefix || '%' AND substr("booking_no", length(prefix) + 1) ~ '^\d+$';
  NEW."booking_no" := prefix || lpad(n::TEXT, 4, '0');
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "booking_no_assign" ON "app"."booking";
CREATE TRIGGER "booking_no_assign" BEFORE INSERT OR UPDATE OF "booking_no" ON "app"."booking"
  FOR EACH ROW EXECUTE FUNCTION "app"."booking_no_assign"();

-- Cấp số cho booking đang có: theo năm khởi hành, thứ tự ngày chốt → ngày tạo
WITH x AS (
  SELECT "id", 'EA' || to_char("start_date", 'YY') || '-' ||
         lpad(row_number() OVER (PARTITION BY to_char("start_date", 'YY') ORDER BY "closed_at", "created_at", "id")::TEXT, 4, '0') AS no
  FROM "app"."booking" WHERE "booking_no" IS NULL
)
UPDATE "app"."booking" b SET "booking_no" = x.no FROM x WHERE b."id" = x."id";

ALTER TABLE "app"."booking" ALTER COLUMN "booking_no" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "booking_no_key" ON "app"."booking"("booking_no");

-- Code tour không trùng giữa các booking đang hoạt động — không phân biệt hoa thường / khoảng trắng đầu cuối
CREATE UNIQUE INDEX IF NOT EXISTS "booking_code_active_ci_key" ON "app"."booking"(upper(btrim("code"))) WHERE "status" <> 'CANCELLED';
