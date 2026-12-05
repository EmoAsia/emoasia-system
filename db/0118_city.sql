-- Điểm đến (thành phố) dùng chung: sản phẩm danh mục gắn thành phố (nhiều), mỗi ngày của báo giá / tour mẫu chọn 1 thành phố
-- (nơi nghỉ đêm) → lọc dịch vụ theo thành phố. Đợt 2 (sau): lộ trình theo điểm dừng.

CREATE TABLE "app"."city" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- Mã ổn định (HANOI, SAPA…)
  "code" TEXT NOT NULL,
  -- Tên hiện cho khách (chương trình: "Overnight: Hanoi")
  "name_en" TEXT NOT NULL,
  "name_vi" TEXT NOT NULL,
  -- NORTH, CENTRAL, SOUTH, PHU_QUOC, CAMBODIA, LAOS, THAILAND
  "region" TEXT,
  -- Cách viết khác / địa danh thuộc thành phố (để tự gắn sản phẩm theo tên, khớp chữ cũ)
  "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "sort" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "city_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "city_code_key" ON "app"."city"(upper("code"));

INSERT INTO "app"."city" ("code", "name_en", "name_vi", "region", "aliases", "sort") VALUES
  ('HANOI', 'Hanoi', 'Hà Nội', 'NORTH', ARRAY['Ha Noi', 'HN', 'Noi Bai', 'Nội Bài'], 10),
  ('NINH_BINH', 'Ninh Binh', 'Ninh Bình', 'NORTH', ARRAY['Tam Coc', 'Tam Cốc', 'Trang An', 'Tràng An', 'Hoa Lu', 'Hoa Lư', 'Bai Dinh', 'Bái Đính', 'Hang Mua', 'Hang Múa', 'Mua Cave'], 20),
  ('HA_LONG', 'Ha Long Bay', 'Vịnh Hạ Long', 'NORTH', ARRAY['Ha Long', 'Hạ Long', 'Halong', 'Halong Bay'], 30),
  ('LAN_HA', 'Lan Ha Bay', 'Vịnh Lan Hạ', 'NORTH', ARRAY['Lan Ha', 'Lan Hạ', 'Cat Ba', 'Cát Bà'], 40),
  ('SAPA', 'Sapa', 'Sa Pa', 'NORTH', ARRAY['Sa Pa', 'Lao Cai', 'Lào Cai', 'Fansipan', 'Cat Cat', 'Cát Cát', 'Muong Hoa', 'Mường Hoa', 'Ta Van', 'Tả Van', 'Lao Chai', 'Lao Chải'], 50),
  ('HA_GIANG', 'Ha Giang', 'Hà Giang', 'NORTH', ARRAY['Hà Giang', 'Dong Van', 'Đồng Văn', 'Ma Pi Leng'], 60),
  ('CAO_BANG', 'Cao Bang', 'Cao Bằng', 'NORTH', ARRAY['Cao Bằng', 'Ban Gioc', 'Bản Giốc', 'Ba Be', 'Ba Bể'], 70),
  ('MU_CANG_CHAI', 'Mu Cang Chai', 'Mù Cang Chải', 'NORTH', ARRAY['Mù Cang Chải', 'Tu Le', 'Tú Lệ'], 80),
  ('HUE', 'Hue', 'Huế', 'CENTRAL', ARRAY['Huế', 'Perfume River', 'Sông Hương'], 110),
  ('DA_NANG', 'Da Nang', 'Đà Nẵng', 'CENTRAL', ARRAY['Đà Nẵng', 'Danang', 'ĐN', 'DN', 'Ba Na', 'Bà Nà', 'Bana', 'Marble Mountain', 'Marble Mountains', 'Ngũ Hành Sơn', 'Son Tra', 'Sơn Trà', 'Monkey Mountain', 'Monkey Mountains'], 120),
  ('HOI_AN', 'Hoi An', 'Hội An', 'CENTRAL', ARRAY['Hội An', 'Hoian', 'My Son', 'Mỹ Sơn', 'Cam Thanh', 'Cẩm Thanh', 'Coconut', 'Rừng Dừa', 'Bay Mau', 'Bảy Mẫu', 'Cu Lao Cham', 'Cù Lao Chàm'], 130),
  ('NHA_TRANG', 'Nha Trang', 'Nha Trang', 'SOUTH', ARRAY[]::TEXT[], 210),
  ('DA_LAT', 'Da Lat', 'Đà Lạt', 'SOUTH', ARRAY['Đà Lạt', 'Dalat'], 220),
  ('MUI_NE', 'Mui Ne', 'Mũi Né', 'SOUTH', ARRAY['Mũi Né', 'Phan Thiet', 'Phan Thiết'], 230),
  ('SAIGON', 'Ho Chi Minh City', 'TP. Hồ Chí Minh', 'SOUTH', ARRAY['Saigon', 'Sài Gòn', 'Sai Gon', 'Ho Chi Minh', 'HCM', 'HCMC', 'Cu Chi', 'Củ Chi', 'Tay Ninh', 'Tây Ninh', 'Cao Dai', 'Cao Đài', 'Ba Den', 'Bà Đen'], 240),
  ('MEKONG', 'Mekong Delta', 'Miền Tây (Mekong)', 'SOUTH', ARRAY['Mekong', 'My Tho', 'Mỹ Tho', 'Ben Tre', 'Bến Tre', 'Can Tho', 'Cần Thơ', 'Cai Be', 'Cái Bè', 'Cai Rang', 'Cái Răng', 'Chau Doc', 'Châu Đốc', 'Tra Vinh', 'Trà Vinh'], 250),
  ('VUNG_TAU', 'Vung Tau', 'Vũng Tàu', 'SOUTH', ARRAY['Vũng Tàu'], 260),
  ('PHU_QUOC', 'Phu Quoc', 'Phú Quốc', 'PHU_QUOC', ARRAY['Phú Quốc', 'Hon Thom', 'Hòn Thơm', 'An Thoi', 'An Thới', 'Grand World', 'Vinwonder', 'Safari'], 310),
  ('SIEM_REAP', 'Siem Reap', 'Siem Reap', 'CAMBODIA', ARRAY['Angkor'], 410),
  ('PHNOM_PENH', 'Phnom Penh', 'Phnom Penh', 'CAMBODIA', ARRAY[]::TEXT[], 420),
  ('LUANG_PRABANG', 'Luang Prabang', 'Luang Prabang', 'LAOS', ARRAY[]::TEXT[], 510),
  ('BANGKOK', 'Bangkok', 'Bangkok', 'THAILAND', ARRAY[]::TEXT[], 610);

-- Sản phẩm thuộc 1 hay nhiều thành phố (xe Hà Nội – Sapa thuộc cả 2); rỗng = chưa gắn (lọc theo miền) / dịch vụ chung
ALTER TABLE "app"."product" ADD COLUMN "city_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

-- Thành phố của từng ngày (nơi nghỉ đêm) — ô "Điểm đến"
ALTER TABLE "app"."quote_day" ADD COLUMN "city_id" UUID;
ALTER TABLE "app"."quote_day" ADD CONSTRAINT "quote_day_city_fk" FOREIGN KEY ("city_id") REFERENCES "app"."city"("id") ON DELETE SET NULL;
ALTER TABLE "app"."tour_product_day" ADD COLUMN "city_id" UUID;
ALTER TABLE "app"."tour_product_day" ADD CONSTRAINT "tour_product_day_city_fk" FOREIGN KEY ("city_id") REFERENCES "app"."city"("id") ON DELETE SET NULL;

-- Ngày đã ghi nơi nghỉ (chữ) trùng tên / cách viết của thành phố → gắn thành phố
UPDATE "app"."quote_day" d SET "city_id" = c."id" FROM "app"."city" c
 WHERE d."city_id" IS NULL AND d."overnight" IS NOT NULL
   AND (lower(trim(d."overnight")) IN (lower(c."name_en"), lower(c."name_vi")) OR EXISTS (SELECT 1 FROM unnest(c."aliases") a WHERE lower(a) = lower(trim(d."overnight"))));
UPDATE "app"."tour_product_day" d SET "city_id" = c."id" FROM "app"."city" c
 WHERE d."city_id" IS NULL AND d."overnight" IS NOT NULL
   AND (lower(trim(d."overnight")) IN (lower(c."name_en"), lower(c."name_vi")) OR EXISTS (SELECT 1 FROM unnest(c."aliases") a WHERE lower(a) = lower(trim(d."overnight"))));
