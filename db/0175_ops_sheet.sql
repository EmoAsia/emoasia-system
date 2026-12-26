-- Phiếu điều tour + giấy tờ gửi khách / guide / NCC (rà 12/2026)

-- 1. Giờ của dịch vụ (đón, khởi hành) — ở Booking form sales ghi, sang phiếu điều tour, in trên phiếu guide / yêu cầu NCC / xác nhận cuối
ALTER TABLE "app"."booking_form_item" ADD COLUMN IF NOT EXISTS "start_time" TEXT;
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "start_time" TEXT;
--    Lái xe của dòng xe (tên · SĐT · biển số): tách khỏi "Liên hệ" của nhà xe để in cho khách
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "driver_info" TEXT;
--    Lần gọi lại NCC trước ngày đi; đổi NCC / ngày / số lượng thì xoá
ALTER TABLE "app"."ops_service" ADD COLUMN IF NOT EXISTS "reconfirmed_at" TIMESTAMPTZ;

-- 2. Phiếu guide theo từng phân công: mỗi guide một link, chỉ thấy ngày của mình
ALTER TABLE "app"."resource_assignment" ADD COLUMN IF NOT EXISTS "guide_token" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "resource_assignment_guide_token_key" ON "app"."resource_assignment"("guide_token");

-- 3. Ghi chú tự sinh "Giá NCC … USD" lọt sang tin gửi NCC, phiếu guide → bỏ (giá đã quy đổi nằm ở đơn giá)
UPDATE "app"."ops_service" SET "note" = NULLIF(regexp_replace("note", '( · )?Giá NCC [0-9.,]+ USD$', ''), '') WHERE "note" ~ 'Giá NCC [0-9.,]+ USD$';

-- 4. Hạn chốt dịch vụ: booking tạo trong app trước đây không có → cảnh báo quá hạn không chạy
UPDATE "app"."booking" SET "cut_off_date" = GREATEST("start_date" - 7, CURRENT_DATE)
 WHERE "cut_off_date" IS NULL AND "status" = 'ACTIVE' AND "ops_status" <> 'COMPLETED' AND "start_date" >= CURRENT_DATE;

-- 5. Mẫu tin trước ngày đến: gửi link xác nhận cuối thay câu "Attached is…"
UPDATE "app"."message_template" SET "body" = replace("body", 'Attached is your final itinerary with hotel details and guide contact. Please check', 'Here is your final confirmation, with the day-by-day programme, hotel addresses, booking references and guide contact:
{{voucher_link}}

Please check') WHERE "stage" = 'OPS' AND "body" LIKE '%Attached is your final itinerary with hotel details and guide contact. Please check%';
