-- Chương trình gửi khách: "Bao gồm" suy từ dịch vụ (chỉ lưu phần sales sửa / ẩn), khách nhắn từ link chương trình, mẫu tin không lộ code tour.

-- Dòng Bao gồm tự sinh mà sales đã sửa chữ hoặc ẩn: auto_key = nhóm dịch vụ, auto_text = chữ tự sinh lúc sửa (khác bây giờ = dịch vụ đã đổi)
ALTER TABLE "app"."quote_block"
  ADD COLUMN IF NOT EXISTS "auto_key" TEXT,
  ADD COLUMN IF NOT EXISTS "auto_text" TEXT,
  ADD COLUMN IF NOT EXISTS "hidden" BOOLEAN;
ALTER TABLE "app"."tour_product_block"
  ADD COLUMN IF NOT EXISTS "auto_key" TEXT,
  ADD COLUMN IF NOT EXISTS "auto_text" TEXT,
  ADD COLUMN IF NOT EXISTS "hidden" BOOLEAN;

-- Ghi chú không có tác giả = khách nhắn qua link chương trình
ALTER TABLE "app"."internal_note" ALTER COLUMN "author_id" DROP NOT NULL;

-- Thêm loại thông báo "khách nhắn" vào danh sách đang có (không ghi đè loại do migration khác thêm).
-- Danh sách cũ đọc được cả hai dạng Postgres in ra: ARRAY['A'::text, …] và '{A,…}'::text[]
DO $$
DECLARE kinds TEXT[];
BEGIN
  SELECT array_agg(DISTINCT m[1]) INTO kinds
    FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '[''{,]([A-Z_]+)(?=[''},])', 'g') m
   WHERE c.conname = 'notification_kind_chk' AND c.conrelid = 'app.notification'::regclass;
  IF kinds IS NOT NULL AND NOT ('QUOTE_MESSAGE' = ANY (kinds)) THEN
    ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
    EXECUTE format('ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN (%s))',
      (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds || 'QUOTE_MESSAGE'::text) k));
  END IF;
END $$;

-- Mẫu tin gửi khách: số booking thay code tour nội bộ (DESIGN 5.1b); trước khi chốt chưa có số booking nên tiêu đề không kèm mã
UPDATE "app"."message_template" SET "subject" = btrim(replace(replace("subject", ' — {{code}}', ''), '{{code}}', '')) WHERE "stage" IN ('LEAD', 'QUOTE') AND "subject" LIKE '%{{code}}%';
UPDATE "app"."message_template" SET "subject" = replace("subject", '{{code}}', '{{booking_no}}') WHERE "subject" LIKE '%{{code}}%';
UPDATE "app"."message_template" SET "body" = replace("body", '{{code}}', '{{booking_no}}') WHERE "body" LIKE '%{{code}}%';
-- Báo giá gửi bằng link, không phải file đính kèm
UPDATE "app"."message_template" SET "body" = 'Hi {{first_name}},

Here is your suggested itinerary and quotation for {{pax}} travellers ({{days}} days):
{{program_link}}

Price per person: {{price_per_pax}}, valid until {{valid_until}}.

Feel free to tell me anything you would like to change — we can adjust hotels, activities and the route to fit you best. When you are happy with it, just press "Confirm this trip" on the page.

Best regards,
{{sales}}'
WHERE "stage" = 'QUOTE' AND "body" LIKE '%Please find attached your suggested itinerary and quotation%';
UPDATE "app"."message_template" SET "body" = 'Hi {{first_name}},

Thank you for choosing EmoAsia Travel! Your booking number is {{booking_no}}, travelling from {{start_date}} to {{end_date}}.

To secure your hotels and services, please transfer the deposit of {{next_due_amount}} by {{next_due_date}}.
Total tour price: {{total}}.

Please also send us passport copies of all travellers and your flight details.

Best regards,
{{sales}}'
WHERE "stage" = 'WON' AND "body" LIKE '%To secure the services, please transfer the deposit of%';
