-- Tỷ lệ hoa hồng cũ của sales: mỗi dòng {before, solo, main, support} = tỷ lệ của booking chốt trước ngày `before`.
-- Trống = mọi booking theo rate_solo / rate_pair_main / rate_pair_sub. Đổi tỷ lệ không đổi booking đã chốt.
ALTER TABLE "app"."app_user" ADD COLUMN IF NOT EXISTS "rate_history" JSONB NOT NULL DEFAULT '[]'::jsonb;
