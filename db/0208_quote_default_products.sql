-- Bảng tính giá khớp sheet: dịch vụ tick sẵn ở báo giá mới (nước, phụ thu khác) + các dòng sheet có mà bảng chưa hiện.
ALTER TABLE "app"."product" ADD COLUMN IF NOT EXISTS "quote_default" BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN "app"."product"."quote_default" IS 'Tick sẵn khi tạo báo giá mới từ danh mục (như ô TRUE có sẵn trong sheet)';

-- Phần dưới chỉ có tác dụng ở danh mục đã nhập từ sheet (nhận bằng mã), chạy lại không nhân đôi
UPDATE "app"."product" SET "quote_default" = true WHERE "code" = 'WAT-0001';

-- Tuyến xe đang không hiện sẵn
UPDATE "app"."product" SET "quote_sort" = 555 WHERE "category" = 'TRANSPORT' AND "quote_sort" IS NULL AND "transport_route_id" IS NOT NULL AND "name" LIKE 'Hội An - Huế - city Huế - Đà Nẵng (3 ngày)%';
UPDATE "app"."product" SET "quote_sort" = 575 WHERE "category" = 'TRANSPORT' AND "quote_sort" IS NULL AND "transport_route_id" IS NOT NULL AND "name" LIKE 'Đà Nẵng - rừng dừa Bảy Mẫu - Hội An - Đà Nẵng%';

-- Kiss of the Sea: giá mới theo sheet từ 21/09/2026, giá cũ kết thúc hôm trước
UPDATE "app"."product" SET "quote_sort" = 2012 WHERE "code" = 'TKT-0129' AND "quote_sort" IS NULL;
UPDATE "app"."product_price" x SET "valid_to" = '2026-09-20' FROM "app"."product" p
 WHERE p."id" = x."product_id" AND p."code" = 'TKT-0129' AND x."supplier_id" IS NULL AND x."valid_from" < '2026-09-21' AND x."valid_to" > '2026-09-20';
INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "currency", "cost")
SELECT p."id", 'NORMAL', '2026-09-21', '2027-12-31', 'ALL', 'VND', 625000 FROM "app"."product" p
 WHERE p."code" = 'TKT-0129' AND NOT EXISTS (SELECT 1 FROM "app"."product_price" x WHERE x."product_id" = p."id" AND x."valid_from" = '2026-09-21');

-- Cáp treo Hòn Thơm: tách không buffet / gồm buffet như sheet
UPDATE "app"."product" SET "name" = 'Vé Cáp Treo Sun World Hòn Thơm Nature Park 2 Chiều + Cầu Hôn - không buffet' WHERE "code" = 'TKT-0128' AND "name" NOT LIKE '%buffet%';
INSERT INTO "app"."product" ("code", "service_code", "category", "region", "name", "unit", "quote_sort", "city_ids")
SELECT 'TKT-0128B', 'TKT-S116B', p."category", p."region", 'Vé Cáp Treo Sun World Hòn Thơm Nature Park 2 Chiều + Cầu Hôn - gồm buffet', p."unit", 2011, p."city_ids" FROM "app"."product" p
 WHERE p."code" = 'TKT-0128' AND NOT EXISTS (SELECT 1 FROM "app"."product" WHERE "code" = 'TKT-0128B');
INSERT INTO "app"."product" ("code", "service_code", "category", "name", "unit", "quote_sort", "quote_default")
SELECT 'SUR-0001', 'SUR-S001', 'SURCHARGE', 'Phụ thu khác', 'PAX', 2060, true FROM "app"."product" p
 WHERE p."code" = 'WAT-0001' AND NOT EXISTS (SELECT 1 FROM "app"."product" WHERE "code" = 'SUR-0001');
INSERT INTO "app"."product_price" ("product_id", "season", "valid_from", "valid_to", "day_type", "currency", "cost")
SELECT p."id", 'NORMAL', '2026-09-21', '2027-12-31', 'ALL', 'VND', v."cost" FROM "app"."product" p JOIN (VALUES ('TKT-0128B', 970000), ('SUR-0001', 40000)) AS v("code", "cost") ON v."code" = p."code"
 WHERE NOT EXISTS (SELECT 1 FROM "app"."product_price" x WHERE x."product_id" = p."id");

-- Tuyến xe sheet không có: không hiện sẵn nữa (vẫn trong danh mục, gõ tìm ra)
UPDATE "app"."product" SET "quote_sort" = NULL WHERE "category" = 'TRANSPORT' AND "quote_sort" IS NOT NULL AND (
  "name" LIKE 'City tour Hà Nội nửa ngày' OR "name" LIKE 'City tour Hà Nội nửa ngày — %' OR "name" LIKE 'Sapa: Thác Bạc + Cổng Trời (2 chiều)%' OR "name" LIKE 'Hội An - Mỹ Sơn - Hội An%'
  OR "name" LIKE 'Đà Nẵng - (Ngũ Hành Sơn) - rừng dừa → Hội An (kết thúc Hội An)%' OR "name" LIKE 'Đà Nẵng - Hội An - Đà Nẵng (1 ngày)%'
  OR "name" LIKE 'Phụ phí xe ngoài giờ (1 giờ) · miền Trung%' OR "name" LIKE 'Sài Gòn - địa đạo Củ Chi - Sài Gòn (nửa ngày)%');
