-- Nhà xe ưu tiên của miền giữ ưu tiên qua nhiều kỳ biểu giá (bảng giá 2027, 2028…): bỏ ràng buộc "1 biểu giá ưu tiên / miền".
-- Còn 1 nhà xe ưu tiên / miền: saveTariff bỏ ưu tiên của nhà xe khác, supplier_product vẫn chỉ 1 NCC ưu tiên / dịch vụ.
DROP INDEX IF EXISTS "app"."transport_tariff_preferred_key";
