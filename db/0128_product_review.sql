-- Lựa chọn dịch vụ tạo nhanh từ báo giá (sales gõ hạng phòng / loại xe chưa có) → cần Quản lý / Ops Manager rà lại (docs/CATALOG.md §8b)
ALTER TABLE "app"."product" ADD COLUMN IF NOT EXISTS "needs_review" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "product_needs_review_idx" ON "app"."product"("needs_review") WHERE "needs_review";
