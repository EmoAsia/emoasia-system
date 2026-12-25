-- Tiền khách vào (12/2026).
-- 1) Quỹ nhận gợi ý theo phương thức thanh toán (Wise → quỹ Wise, OnePay → quỹ OnePay…) khi ghi / xác nhận tiền khách.
-- Trống = không gợi ý. Sửa ở Tài chính › Quỹ & danh mục.
ALTER TABLE "app"."fin_account" ADD COLUMN IF NOT EXISTS "methods" TEXT[] NOT NULL DEFAULT '{}';

UPDATE "app"."fin_account" a SET "methods" = ARRAY[m.method]
  FROM (VALUES ('tiền mặt văn phòng', 'Tiền mặt'), ('tiền mặt', 'Tiền mặt'), ('tk công ty vnd', 'Bank Transfer (cty)'), ('tk công ty usd', 'Bank Transfer (cty)'),
               ('tk cá nhân', 'Bank Transfer (cá nhân)'), ('onepay', 'OnePay'), ('9pay', '9pay'), ('wise', 'Wise'), ('western union', 'Western Union')) AS m(fund, method)
 WHERE lower(a."name") = m.fund AND a."methods" = '{}';

-- 2) Danh mục Phí ngân hàng: app tự ghi khi tiền về thiếu do phí mà công ty chịu
UPDATE "app"."fin_category" SET "system_key" = 'BANK_FEE' WHERE lower("name") = 'phí ngân hàng' AND "system_key" IS NULL
   AND NOT EXISTS (SELECT 1 FROM "app"."fin_category" WHERE "system_key" = 'BANK_FEE');
INSERT INTO "app"."fin_category" ("name", "direction", "pl_group", "ledger_code", "sort", "system_key")
SELECT 'Phí ngân hàng', 'OUT', 'ADMIN', '6427', 170, 'BANK_FEE' WHERE NOT EXISTS (SELECT 1 FROM "app"."fin_category" WHERE "system_key" = 'BANK_FEE' OR lower("name") = 'phí ngân hàng');

-- 3) Tiền khách chưa gán invoice của booking chỉ có 1 invoice còn hiệu lực: gán vào invoice đó
UPDATE "app"."fin_txn" t SET "invoice_id" = i.id
  FROM (SELECT "booking_id", min("id"::text)::uuid AS id FROM "app"."customer_invoice" WHERE "status" <> 'VOID' GROUP BY "booking_id" HAVING count(*) = 1) i
 WHERE t."booking_id" = i."booking_id" AND t."kind" IN ('CUSTOMER_IN', 'CUSTOMER_REFUND') AND t."invoice_id" IS NULL AND t."voided_at" IS NULL;
