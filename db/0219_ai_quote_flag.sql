-- Cờ riêng cho báo giá trọn chuỗi bằng AI (Quản trị › Tính năng): đang dùng cùng cờ aiAssist nên giữ bật nếu aiAssist đang bật
UPDATE app.setting SET value = jsonb_set(value, '{features,aiQuote}', 'true')
 WHERE value #>> '{features,aiAssist}' = 'true' AND value #> '{features,aiQuote}' IS NULL;
