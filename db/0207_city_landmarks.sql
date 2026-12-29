-- Địa danh thuộc thành phố (cộng thêm vào app.city.aliases): vé, tour ghép chưa gắn thành phố được nhận ra theo tên
-- ("Vé Lăng Bác" → Hà Nội, "Moana" → Sa Pa) để bảng tính giá tự chọn đúng ngày. Không xoá, không đổi cách viết đã có.
UPDATE "app"."city" c
   SET "aliases" = (SELECT array_agg(x ORDER BY o) FROM (SELECT x, min(o) AS o FROM unnest(c."aliases" || v.a) WITH ORDINALITY t(x, o) GROUP BY x) u)
  FROM (VALUES
    ('Hà Nội', ARRAY['Lăng Bác','Ho Chi Minh Mausoleum','Văn Miếu','Temple of Literature','Hỏa Lò','Hoả Lò','Bảo tàng dân tộc học','Museum of Ethnology','Đường Tàu','Train Street','Quảng Phú Cầu','Làng Hương','Incense Village','Làng Nón']),
    ('Sa Pa', ARRAY['Moana','Thác Bạc','Silver Waterfall','Thác Tình Yêu','Love Waterfall','Hàm Rồng','Ham Rong','Ô Quy Hồ','O Quy Ho','Rồng Mây','Cầu Kính','Alpine Coaster','Bản Mòng']),
    ('Vịnh Hạ Long', ARRAY['Nữ Hoàng','Công Viên Rồng','Sung Sốt']),
    ('Huế', ARRAY['Minh Mạng','Khải Định','Tự Đức','Đại Nội','Imperial City','Thiên Mụ']),
    ('Đà Nẵng', ARRAY['Bana Hills','Động Âm Phủ','Linh Ứng','Champa','Sông Hàn','Han River','Golden Bridge']),
    ('Hội An', ARRAY['Sông Hoài','Ký Ức Hội An']),
    ('TP. Hồ Chí Minh', ARRAY['Chứng tích chiến tranh','War Remnants','Dinh Độc Lập','Independence Palace']),
    ('Phú Quốc', ARRAY['Rạch Vẹm'])
  ) AS v(n, a)
 WHERE c."name_vi" = v.n;
