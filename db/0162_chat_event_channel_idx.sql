-- Trang Tích hợp đếm sự kiện hôm nay của từng kênh: trước đây quét cả bảng (tăng hơn 10 nghìn dòng / tuần)
CREATE INDEX IF NOT EXISTS "chat_event_channel_received_idx" ON "app"."chat_event" ("channel_id", "received_at");
