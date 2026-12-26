-- Phí thanh toán thu thêm khách theo phương thức (dòng Payment fee trên invoice): OnePay 3,5%, phương thức khác để trống.
-- Chỉ là giá trị ban đầu, sửa ở Thông số kinh doanh › Công ty & invoice. Đã có cấu hình thì giữ nguyên.
UPDATE "app"."setting" s SET "value" = s."value" || jsonb_build_object(
    'paymentMethods', CASE WHEN m."name" IS NULL THEN coalesce(s."value"->'paymentMethods', '[]'::jsonb) || '["OnePay"]'::jsonb ELSE s."value"->'paymentMethods' END,
    'paymentFees', jsonb_build_array(jsonb_build_object('method', coalesce(m."name", 'OnePay'), 'pct', 3.5, 'fixed', 0)),
    'invoiceFeeMethod', coalesce(m."name", 'OnePay'))
  FROM (SELECT (SELECT x FROM "app"."setting" t, jsonb_array_elements_text(coalesce(t."value"->'paymentMethods', '[]'::jsonb)) x WHERE t."id" = 1 AND lower(replace(x, ' ', '')) = 'onepay' LIMIT 1) AS "name") m
  WHERE s."id" = 1 AND NOT (s."value" ? 'paymentFees');
