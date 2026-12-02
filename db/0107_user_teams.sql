-- Team của người dùng (nhiều team / người): IT, ACCOUNTING, SALES, OPS, MARKETING.
-- Gửi điều hành bắt buộc chọn 1 người team OPS; người thuộc team OPS có quyền điều hành (xem + sửa phiếu điều tour).
ALTER TABLE "app"."app_user" ADD COLUMN "teams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Điền sẵn theo vai trò hiện tại; ai đang là điều hành phụ trách booking cũng vào team OPS
UPDATE "app"."app_user" SET "teams" = CASE "role"
  WHEN 'SALES' THEN ARRAY['SALES']
  WHEN 'SALES_MANAGER' THEN ARRAY['SALES']
  WHEN 'OPERATOR' THEN ARRAY['OPS']
  WHEN 'OPS_MANAGER' THEN ARRAY['OPS']
  WHEN 'ACCOUNTANT' THEN ARRAY['ACCOUNTING']
  WHEN 'MARKETING' THEN ARRAY['MARKETING']
  ELSE ARRAY[]::TEXT[] END;
UPDATE "app"."app_user" u SET "teams" = array_append(u."teams", 'OPS')
 WHERE NOT ('OPS' = ANY(u."teams")) AND EXISTS (SELECT 1 FROM "app"."booking" b WHERE b."ops_owner_id" = u."id");

ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED', 'SUPPLIER_REPLY', 'BOOKING_CHANGED', 'SETTLEMENT', 'OPS_ASSIGNED'));
