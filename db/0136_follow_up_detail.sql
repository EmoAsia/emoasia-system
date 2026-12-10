-- Follow-up: kênh liên hệ (Gọi / WhatsApp / Email / Chat / Khác) + cờ "khách không trả lời" (đếm số lần im lặng liên tiếp).
ALTER TABLE "app"."follow_up" ADD COLUMN IF NOT EXISTS "channel" TEXT;
ALTER TABLE "app"."follow_up" ADD COLUMN IF NOT EXISTS "no_reply" BOOLEAN NOT NULL DEFAULT false;
