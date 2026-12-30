-- Vé Alpine Coaster: ghi nơi chơi để khỏi xếp nhầm sang Cổng Trời (thừa vé cổng + chuyến xe). Không đổi giá.
WITH up AS (
  UPDATE app.product SET rule_note = 'Ở Bản Mòng, cách thị trấn Sapa khoảng 4 km: đi cùng chuyến xe Cát Cát / Bản Mòng, xếp chung buổi với Cát Cát; không cần vé Cổng Trời hay Cầu Kính. Khách hay gọi là go kart / downhill cart'
   WHERE name = 'Alpine Coaster' AND category = 'TICKET' AND rule_note IS NULL RETURNING id
)
INSERT INTO app.audit_log (entity, entity_id, action, detail) SELECT 'product', id, 'rule_note', jsonb_build_object('was', NULL, 'by', 'db/0216') FROM up;
