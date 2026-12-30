-- Tour ghép Sapa: khách có thể đổi cabin sang limousine (phụ thu riêng), tên khách đọc không ghi cứng loại xe
UPDATE app.product SET name_en = replace(name_en, 'cabin bus and 1 night', 'shared bus from Hanoi and 1 night')
 WHERE category = 'JOIN_TOUR' AND name_en LIKE 'Sapa 2-day tour:%cabin bus and 1 night%';
