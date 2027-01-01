-- Tỷ lệ hoa hồng theo ngày tour kết thúc (trước đây theo ngày chốt booking), như sheet Commission Rate.
-- app_user.rate_history giữ nguyên cấu trúc, `before` nay so với booking.end_date; tour đã có commission_snapshot không đổi.
COMMENT ON COLUMN "app"."app_user"."rate_history" IS 'Tỷ lệ cũ: {before, solo, main, support} = tỷ lệ của tour kết thúc trước ngày before';

-- Câu tương ứng trong mẫu phụ lục hoa hồng; mẫu đã sửa câu này thì giữ nguyên, hợp đồng đã ký không đổi.
UPDATE "app"."hr_contract_template"
   SET "sections" = replace("sections"::text, 'không áp dụng cho booking đã chốt trước đó.', 'chỉ áp dụng cho tour kết thúc từ ngày ghi trong phụ lục mới.')::jsonb
 WHERE "sections"::text LIKE '%không áp dụng cho booking đã chốt trước đó.%';
