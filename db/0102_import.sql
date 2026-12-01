-- Import dữ liệu thật từ Google Sheets (Phase B): đánh dấu dòng do import tạo,
-- để có thể xoá phần đã import và nhập lại khi sheet được sửa (trước khi chạy thật).
ALTER TABLE "app"."customer" ADD COLUMN "import_tag" TEXT;
ALTER TABLE "app"."request" ADD COLUMN "import_tag" TEXT;
ALTER TABLE "app"."booking" ADD COLUMN "import_tag" TEXT;
CREATE INDEX "request_import_tag_idx" ON "app"."request"("import_tag") WHERE "import_tag" IS NOT NULL;
CREATE INDEX "booking_import_tag_idx" ON "app"."booking"("import_tag") WHERE "import_tag" IS NOT NULL;
