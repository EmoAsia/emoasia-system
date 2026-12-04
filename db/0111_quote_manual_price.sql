-- Báo giá "giá tay": chương trình soạn trong app nhưng giá do sales tự nhập (vd. tính trên Sheet),
-- hiện thành bảng giá trên chương trình gửi khách. Bản cũ giữ cách tính từ danh mục (CATALOG).
ALTER TABLE "app"."quote" ADD COLUMN "pricing_mode" TEXT NOT NULL DEFAULT 'CATALOG';
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_pricing_mode_chk" CHECK ("pricing_mode" IN ('CATALOG', 'MANUAL'));
-- Đơn vị tiền của bảng giá tay
ALTER TABLE "app"."quote" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_currency_chk" CHECK ("currency" IN ('USD', 'VND'));
-- Dòng giá tay: [{ category, label, price, per, quantity }]
ALTER TABLE "app"."quote" ADD COLUMN "price_lines" JSONB NOT NULL DEFAULT '[]'::jsonb;
