-- Giá theo nhiều cỡ nhóm trên 1 báo giá (vd. 2 / 4 / 6 / 8 khách), ngoài nhóm đang báo (adults + children).
-- [{ pax, price, auto }]: price = giá land tour / khách (báo giá từ danh mục: USD; giá tay: đơn vị của báo giá);
-- auto = app tự tính từ danh mục lúc lưu (false = sales nhập / sửa tay). Lưu snapshot để bản đã gửi giữ đúng giá.
ALTER TABLE "app"."quote" ADD COLUMN "pax_tiers" JSONB NOT NULL DEFAULT '[]'::jsonb;
