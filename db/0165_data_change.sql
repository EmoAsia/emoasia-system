-- Nhật ký "bảng nào vừa đổi" (12/2026, tăng tốc): app giữ dữ liệu vận hành trong bộ nhớ server và chỉ đọc lại bảng có thay đổi
-- (src/lib/data/core-cache.ts). Mỗi giao dịch ghi 1 dòng cho mỗi bảng nó đụng tới; chỉ thêm dòng nên không khoá người ghi khác
-- (khác catalog_version: bảng vận hành có nhiều người ghi cùng lúc, tăng chung 1 dòng là chờ nhau / khoá chéo).
-- Phiên bản của bảng = số dòng + tổng id, nên giao dịch commit trễ vẫn làm phiên bản đổi. Cron hằng ngày xoá dòng cũ.
CREATE TABLE IF NOT EXISTS "app"."data_change" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "tbl" TEXT NOT NULL,
  "at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "app"."data_change" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION "app"."log_data_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text := 'emo.chg_' || TG_TABLE_NAME;
BEGIN
  -- Trong 1 giao dịch chỉ cần ghi 1 lần cho mỗi bảng (import hàng nghìn câu lệnh)
  IF coalesce(current_setting(k, true), '') <> '1' THEN
    INSERT INTO "app"."data_change" ("tbl") VALUES (TG_TABLE_NAME);
    PERFORM set_config(k, '1', true);
  END IF;
  RETURN NULL;
END
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_user','request','follow_up','document_link','booking','fin_txn','traveller','booking_flight','ops_service','fin_account','ops_log',
    'kpi_tier','setting','internal_note','customer','message_template','message_log','supplier','quote','quote_day','quote_line','content_block',
    'quote_block','supplier_request','resource','resource_assignment','customer_invoice','fin_category'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON app.%I', t || '_data_change', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON app.%I FOR EACH STATEMENT EXECUTE FUNCTION app.log_data_change()', t || '_data_change', t);
  END LOOP;
END
$$;
