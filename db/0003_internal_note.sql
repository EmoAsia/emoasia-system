-- Internal note: trao đổi nội bộ dạng chat trên từng request / booking.
-- Bất biến: không sửa, không xoá (chặn bằng trigger ở tầng DB, không chỉ ở giao diện).
CREATE TABLE "app"."internal_note" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID,
  "booking_id" UUID,
  "author_id" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "internal_note_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "internal_note_target_chk" CHECK ("request_id" IS NOT NULL OR "booking_id" IS NOT NULL),
  CONSTRAINT "internal_note_body_chk" CHECK (length(btrim("body")) > 0 AND length("body") <= 5000),
  CONSTRAINT "internal_note_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE RESTRICT,
  CONSTRAINT "internal_note_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE RESTRICT,
  CONSTRAINT "internal_note_author_fk" FOREIGN KEY ("author_id") REFERENCES "app"."app_user"("id") ON DELETE RESTRICT
);
CREATE INDEX "internal_note_request_idx" ON "app"."internal_note"("request_id", "created_at");
CREATE INDEX "internal_note_booking_idx" ON "app"."internal_note"("booking_id", "created_at");

CREATE FUNCTION "app"."internal_note_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Ngoại lệ duy nhất: "Reset dữ liệu mẫu" ở môi trường DEMO (DEMO_SEED=1) đặt cờ này trong transaction
  IF TG_OP IN ('DELETE', 'TRUNCATE') AND current_setting('app.demo_reset', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NULL END;
  END IF;
  RAISE EXCEPTION 'internal_note is append-only (không sửa/xoá được)';
END $$;
CREATE TRIGGER "internal_note_no_update" BEFORE UPDATE OR DELETE ON "app"."internal_note"
  FOR EACH ROW EXECUTE FUNCTION "app"."internal_note_immutable"();
CREATE TRIGGER "internal_note_no_truncate" BEFORE TRUNCATE ON "app"."internal_note"
  FOR EACH STATEMENT EXECUTE FUNCTION "app"."internal_note_immutable"();
