-- Đổi ngày / số khách của booking lan tới chương trình và Booking form.
-- quote.dates_changed_at: ngày tour đổi sau khi khách đã xác nhận chương trình → link hỏi khách xác nhận lại ngày mới.
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "dates_changed_at" TIMESTAMPTZ;
-- Số khách lúc gửi mỗi bản Booking form: booking đổi số khách sau đó thì báo "chưa gửi" tới bản sau. Bản cũ để trống = không so.
ALTER TABLE "app"."booking_form_version" ADD COLUMN IF NOT EXISTS "adults" INTEGER;
ALTER TABLE "app"."booking_form_version" ADD COLUMN IF NOT EXISTS "children" INTEGER;
