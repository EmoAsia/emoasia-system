-- Chữ khách đọc trong chương trình (vòng thử AI 12/2026)
-- 1. Đoạn mẫu mặc định nói chung mọi miền: tour chỉ đi miền Nam vẫn ghi "north can be cool", vé bay nội địa chưa tính không được nhắc. Chỉ sửa khi còn nguyên câu cũ.
UPDATE app.content_block SET body_en = 'Northern Vietnam can be cool from November to March, especially in the mountains: bring a warm layer if you visit then. The centre and the south stay warm all year. Light clothes, a rain jacket and comfortable walking shoes are recommended.'
 WHERE title = 'Weather & packing' AND body_en LIKE 'The north can be cool from November to March%';
UPDATE app.content_block SET title = 'Flights', body_en = 'International and domestic flights and airport taxes, unless stated in your price.'
 WHERE title = 'International flights' AND body_en = 'International flights and airport taxes, unless stated in your price.';
UPDATE app.content_block SET body_en = 'Your passport must be valid for at least 6 months from your arrival date. Some nationalities can visit without a visa for a short stay; others need an e-visa, so please check and apply at least 2 weeks before travelling.'
 WHERE title = 'Passport & visa' AND body_en LIKE '%Most nationalities need an e-visa; please apply%';

-- 2. Tour mẫu: bỏ dòng nội bộ của NCC lẫn trong nội dung khách đọc (giá NET, phụ thu thẻ, chính sách trẻ em của NCC); giữ bản cũ ở audit_log
WITH hit AS (
  SELECT id, tour_product_id, day_no, description_en AS was,
         btrim(regexp_replace(regexp_replace(description_en, E'(^|\\n)[ \\t]*(Costs are \\$US NET|CHILDREN POLICY:)[^\\n]*', '', 'g'), E'\\s*Notes:\\s*$', ''), E' \n') AS now
    FROM app.tour_product_day WHERE description_en ~ '(Costs are \$US NET|CHILDREN POLICY:)'
), log AS (
  INSERT INTO app.audit_log (entity, entity_id, action, detail)
  SELECT 'tour_product', tour_product_id, 'clean_internal_text', jsonb_build_object('dayNo', day_no, 'was', was) FROM hit
)
UPDATE app.tour_product_day d SET description_en = hit.now FROM hit WHERE hit.id = d.id AND hit.now <> '';
