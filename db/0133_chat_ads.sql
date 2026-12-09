-- Khách đến từ quảng cáo Facebook: quảng cáo gần nhất của hội thoại (đính kèm `ad_click` trong tin), Ads ID của request,
-- và thông tin quảng cáo tra từ Pancake (tên quảng cáo / chiến dịch).
ALTER TABLE "app"."chat_conversation" ADD COLUMN "ad_id" TEXT;
ALTER TABLE "app"."chat_conversation" ADD COLUMN "ad_clicked_at" TIMESTAMPTZ;
ALTER TABLE "app"."request" ADD COLUMN "ad_id" TEXT;

CREATE TABLE "app"."pancake_ad" (
  "id" TEXT NOT NULL,
  "name" TEXT,
  "campaign_id" TEXT,
  "campaign_name" TEXT,
  "account_id" TEXT,
  "image_url" TEXT,
  -- Lần tra gần nhất (Pancake chưa có thông tin → name trống, tra lại sau)
  "fetched_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pancake_ad_pkey" PRIMARY KEY ("id")
);

-- Điền quảng cáo gần nhất của mỗi hội thoại từ tin đã lưu
UPDATE "app"."chat_conversation" c SET "ad_id" = x.ad_id, "ad_clicked_at" = x.sent_at
  FROM (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id, a->>'ad_id' AS ad_id, m.sent_at
      FROM "app"."chat_message" m,
           jsonb_array_elements(CASE WHEN jsonb_typeof(m.attachments) = 'array' THEN m.attachments ELSE '[]'::jsonb END) a
     WHERE a->>'type' = 'ad_click' AND COALESCE(a->>'ad_id', '') <> ''
     ORDER BY m.conversation_id, m.sent_at DESC
  ) x
 WHERE x.conversation_id = c.id;
