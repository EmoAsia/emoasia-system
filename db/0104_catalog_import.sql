-- Import danh mục NCC từ file "Tổng Hợp Báo Giá Ksan, Xe, Vé Thắng Cảnh, Guide" — xem docs/IMPORT-NCC.md
-- Đánh dấu dòng do import tạo để nhập lại không đè lên dữ liệu nhập tay.
ALTER TABLE "app"."supplier" ADD COLUMN "import_tag" TEXT;
ALTER TABLE "app"."product" ADD COLUMN "import_tag" TEXT;
ALTER TABLE "app"."resource" ADD COLUMN "import_tag" TEXT;
CREATE INDEX "supplier_import_tag_idx" ON "app"."supplier"("import_tag");
CREATE INDEX "product_import_tag_idx" ON "app"."product"("import_tag");
CREATE INDEX "resource_import_tag_idx" ON "app"."resource"("import_tag");
