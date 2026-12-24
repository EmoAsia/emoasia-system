-- Tên revision do sales đặt để dễ nhận ("Bản 4 sao", "Có Hạ Long") — nội bộ, không hiện trên chương trình gửi khách.
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "rev_name" TEXT;
