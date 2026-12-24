-- Số khách ở phòng đơn của báo giá: cộng (mức phụ thu / khách × số khách này) vào tổng đoàn, giá booking, invoice.
-- 0 = không ai ở riêng: mức phụ thu chỉ để tham khảo trên chương trình gửi khách.
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "single_guests" INTEGER NOT NULL DEFAULT 0;
