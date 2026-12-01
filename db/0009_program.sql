-- D3: Chương trình gửi khách sinh từ báo giá (link riêng + PDF in từ cùng trang).

-- Thư viện đoạn nội dung dùng lại (tiếng Anh): bao gồm / không bao gồm / chuẩn bị / chính sách
CREATE TABLE "app"."content_block" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- INCLUDED, EXCLUDED, BEFORE_YOU_GO, POLICY
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body_en" TEXT NOT NULL,
  "sort" INTEGER NOT NULL DEFAULT 0,
  -- Tự gắn vào chương trình mới
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "content_block_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_block_kind_chk" CHECK ("kind" IN ('INCLUDED', 'EXCLUDED', 'BEFORE_YOU_GO', 'POLICY'))
);

-- Bản chụp các đoạn đã gắn vào 1 báo giá (sửa riêng cho khách này được)
CREATE TABLE "app"."quote_block" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quote_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body_en" TEXT NOT NULL,
  "sort" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "quote_block_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quote_block_quote_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE CASCADE,
  CONSTRAINT "quote_block_kind_chk" CHECK ("kind" IN ('INCLUDED', 'EXCLUDED', 'BEFORE_YOU_GO', 'POLICY'))
);
CREATE INDEX "quote_block_quote_idx" ON "app"."quote_block"("quote_id", "kind", "sort");

ALTER TABLE "app"."quote"
  ADD COLUMN "intro_en" TEXT,
  ADD COLUMN "cover_image_url" TEXT,
  ADD COLUMN "show_price" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "valid_until" DATE,
  -- Link chia sẻ: mã ngẫu nhiên, không đoán được; tắt link = share_token NULL
  ADD COLUMN "share_token" TEXT,
  ADD COLUMN "view_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "first_viewed_at" TIMESTAMPTZ,
  ADD COLUMN "last_viewed_at" TIMESTAMPTZ;
CREATE UNIQUE INDEX "quote_share_token_key" ON "app"."quote"("share_token") WHERE "share_token" IS NOT NULL;

-- Số WhatsApp của sales (hiện trên chương trình gửi khách)
ALTER TABLE "app"."app_user" ADD COLUMN "whatsapp" TEXT;

ALTER TABLE "app"."quote_day"
  ADD COLUMN "route" TEXT,
  ADD COLUMN "image_url" TEXT;

INSERT INTO "app"."content_block" ("kind", "title", "body_en", "sort", "is_default") VALUES
('INCLUDED', 'Accommodation', 'Hotel accommodation as listed, twin/double sharing, daily breakfast.', 10, true),
('INCLUDED', 'Transport', 'Private air-conditioned vehicle with driver for all transfers and sightseeing as per itinerary.', 20, true),
('INCLUDED', 'Guide', 'English-speaking local guide on sightseeing days.', 30, true),
('INCLUDED', 'Meals & tickets', 'Meals as mentioned in the itinerary (B = breakfast, L = lunch, D = dinner) and entrance fees for listed visits.', 40, true),
('INCLUDED', 'Water', 'Bottled water on the vehicle.', 50, true),
('EXCLUDED', 'International flights', 'International flights and airport taxes, unless stated in your price.', 10, true),
('EXCLUDED', 'Visa', 'Vietnam visa fees (we can assist with the e-visa).', 20, true),
('EXCLUDED', 'Insurance', 'Travel insurance — strongly recommended.', 30, true),
('EXCLUDED', 'Personal expenses', 'Drinks, tips, laundry and other personal expenses; meals not mentioned in the itinerary.', 40, true),
('BEFORE_YOU_GO', 'Passport & visa', 'Your passport must be valid for at least 6 months from your arrival date. Most nationalities need an e-visa; please apply at least 2 weeks before travelling.', 10, true),
('BEFORE_YOU_GO', 'Money', 'The local currency is the Vietnamese dong (VND). Cards are accepted in hotels and larger restaurants; carry some cash for markets and small shops.', 20, true),
('BEFORE_YOU_GO', 'Weather & packing', 'The north can be cool from November to March, especially in the mountains — bring a warm layer. Light clothes, rain jacket and comfortable walking shoes are recommended all year.', 30, true),
('POLICY', 'Booking & payment', 'A deposit is required to confirm the booking; the balance is paid on arrival unless agreed otherwise. Prices are subject to availability at the time of booking.', 10, true),
('POLICY', 'Children', 'Children under 2 travel free (no bed, no meals). Children 2–11 sharing a bed with parents receive a reduced rate; please ask your travel consultant.', 20, true),
('POLICY', 'Cancellation', 'Cancellation charges depend on the time before arrival and on supplier conditions. Your travel consultant will confirm the exact terms with your booking.', 30, true);

-- Thông báo cho sales khi khách mở chương trình lần đầu
ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED'));
ALTER TABLE "app"."notification" ADD COLUMN "quote_id" UUID REFERENCES "app"."quote"("id") ON DELETE CASCADE;
