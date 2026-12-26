-- Invoice gửi khách (12/2026).
-- 1) Mỗi invoice có sẵn link khách (/i/<mã>) từ lúc tạo: tin nhắc nợ điền được link, không còn bước "Tạo link".
--    Đã gửi hay chưa tính theo phiên bản đã lưu (versions), không theo việc có mã hay không.
UPDATE "app"."customer_invoice" SET "token" = substr(replace(gen_random_uuid()::text, '-', ''), 1, 24) WHERE "token" IS NULL;
ALTER TABLE "app"."customer_invoice"
  ALTER COLUMN "token" SET DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 24),
  ALTER COLUMN "token" SET NOT NULL;

-- 2) Mẫu tin gửi khách: số booking thay code tour (code là nhãn nội bộ, đổi được); chưa có booking thì bỏ hẳn.
UPDATE "app"."message_template" SET "subject" = replace("subject", ' — {{code}}', '') WHERE "stage" IN ('LEAD', 'QUOTE') AND "subject" LIKE '% — {{code}}%';
UPDATE "app"."message_template" SET "subject" = replace("subject", '{{code}}', '{{booking_no}}'), "body" = replace("body", 'Your tour {{code}} from', 'Your booking {{booking_no}} from')
 WHERE "name" = 'Booking confirmed & deposit';
UPDATE "app"."message_template" SET "subject" = replace("subject", '{{code}}', '{{booking_no}}'), "body" = replace("body", 'for your tour {{code}} is due', 'for your booking {{booking_no}} is due')
 WHERE "name" = 'Payment reminder';
UPDATE "app"."message_template" SET "subject" = replace("subject", '{{code}}', '{{booking_no}}') WHERE "name" = 'Pre-departure';

-- 3) Tin xin cọc / nhắc trả tiền kèm link invoice (chỉ mẫu còn đúng câu gốc)
UPDATE "app"."message_template" SET "body" = replace("body", 'Total tour price: {{total}}.', E'Total tour price: {{total}}.\nInvoice: {{invoice_link}}')
 WHERE "name" = 'Booking confirmed & deposit' AND "body" NOT LIKE '%{{invoice_link}}%';
UPDATE "app"."message_template" SET "body" = replace("body", 'Paid so far: {{paid}} · Balance: {{balance}}.', E'Paid so far: {{paid}} · Balance: {{balance}}.\nInvoice: {{invoice_link}}')
 WHERE "name" = 'Payment reminder' AND "body" NOT LIKE '%{{invoice_link}}%';
