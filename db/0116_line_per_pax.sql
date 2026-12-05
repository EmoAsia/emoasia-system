-- Quy tắc số lượng "1 đơn vị cho mỗi N khách" (vd. thuyền Tràng An 3 khách / thuyền, cano 18 chỗ):
-- per_pax = N → số lượng = ceil(số khách / N), tự đổi theo số khách. NULL = tự tính theo nhóm / đơn vị hoặc số cố định.
ALTER TABLE "app"."quote_line" ADD COLUMN "per_pax" INTEGER;
ALTER TABLE "app"."quote_line" ADD CONSTRAINT "quote_line_per_pax_chk" CHECK ("per_pax" IS NULL OR "per_pax" >= 1);
ALTER TABLE "app"."tour_product_line" ADD COLUMN "per_pax" INTEGER;
ALTER TABLE "app"."tour_product_line" ADD CONSTRAINT "tour_product_line_per_pax_chk" CHECK ("per_pax" IS NULL OR "per_pax" >= 1);
