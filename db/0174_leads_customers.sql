-- Pancake Leads + hồ sơ khách (rà 12/2026)

-- 1. Khoá tra SĐT: 7 số cuối, bỏ "(0)" sau mã nước (src/lib/domain/customer.ts phoneKey) — nhiều nước SĐT chỉ có 8 số
UPDATE "app"."customer" SET "phone_key" = k.v
  FROM (SELECT "id", CASE WHEN length(d) >= 7 THEN right(d, 7) END AS v
          FROM (SELECT "id", regexp_replace(replace(coalesce("phone", ''), '(0)', ''), '\D', '', 'g') AS d FROM "app"."customer") x) k
 WHERE k."id" = "customer"."id" AND "customer"."phone" IS NOT NULL AND "customer"."phone_key" IS DISTINCT FROM k.v;

-- 2. Hội thoại
--    auto: tin trang gửi tự động (trả lời tức thì, bot) — chưa tính là đã trả lời khách
ALTER TABLE "app"."chat_message" ADD COLUMN IF NOT EXISTS "auto" BOOLEAN NOT NULL DEFAULT false;
--    first_customer_message_at: tin khách đầu tiên (đếm "mới hôm nay"); last_reply_at: lần cuối có người trả lời (hoặc đánh dấu không cần trả lời)
--    ignored_reason: vì sao bỏ qua; SPAM thì khách nhắn thêm cũng không đưa lại về Mới
ALTER TABLE "app"."chat_conversation" ADD COLUMN IF NOT EXISTS "first_customer_message_at" TIMESTAMPTZ;
ALTER TABLE "app"."chat_conversation" ADD COLUMN IF NOT EXISTS "last_reply_at" TIMESTAMPTZ;
ALTER TABLE "app"."chat_conversation" ADD COLUMN IF NOT EXISTS "ignored_reason" TEXT;
UPDATE "app"."chat_conversation" c SET "first_customer_message_at" = x.f, "last_reply_at" = x.r
  FROM (SELECT "conversation_id", min("sent_at") FILTER (WHERE "from_customer") AS f, max("sent_at") FILTER (WHERE NOT "from_customer" AND NOT "auto") AS r
          FROM "app"."chat_message" GROUP BY 1) x
 WHERE x."conversation_id" = c."id" AND c."first_customer_message_at" IS NULL;
CREATE INDEX IF NOT EXISTS "chat_conversation_person_idx" ON "app"."chat_conversation"("channel_id", "pancake_customer_id");
CREATE INDEX IF NOT EXISTS "chat_conversation_person_ext_idx" ON "app"."chat_conversation"("channel_id", "customer_ext_id");

-- 3. Mỗi khách chỉ có 1 hội thoại với 1 trang, dùng cho nhiều chuyến: chuyến đang làm = chat_conversation.request_id,
--    chuyến trước vẫn xem được đoạn chat của mình (tin trước "until")
CREATE TABLE IF NOT EXISTS "app"."chat_conversation_request" (
  "conversation_id" UUID NOT NULL REFERENCES "app"."chat_conversation"("id") ON DELETE CASCADE,
  "request_id" UUID NOT NULL REFERENCES "app"."request"("id") ON DELETE CASCADE,
  "linked_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "until" TIMESTAMPTZ,
  PRIMARY KEY ("conversation_id", "request_id")
);
CREATE INDEX IF NOT EXISTS "chat_conversation_request_request_idx" ON "app"."chat_conversation_request"("request_id");
ALTER TABLE "app"."chat_conversation_request" ENABLE ROW LEVEL SECURITY;
INSERT INTO "app"."chat_conversation_request" ("conversation_id", "request_id", "linked_at")
  SELECT "id", "request_id", coalesce("handled_at", "updated_at") FROM "app"."chat_conversation" WHERE "request_id" IS NOT NULL
  ON CONFLICT DO NOTHING;

-- 4. Xoá trang Pancake không được kéo theo hội thoại đã gắn chuyến đi (app chuyển sang Ngừng dùng)
ALTER TABLE "app"."chat_conversation" DROP CONSTRAINT IF EXISTS "chat_conversation_channel_fk";
ALTER TABLE "app"."chat_conversation" ADD CONSTRAINT "chat_conversation_channel_fk" FOREIGN KEY ("channel_id") REFERENCES "app"."integration_channel"("id") ON DELETE RESTRICT;
--    Bù tin khi webhook im lặng: lần gần nhất hỏi lại Pancake
ALTER TABLE "app"."integration_channel" ADD COLUMN IF NOT EXISTS "last_catchup_at" TIMESTAMPTZ;

-- 5. Tìm không dấu ở server ("nguyen van dat" ra "Nguyễn Văn Đạt")
CREATE OR REPLACE FUNCTION "app"."fold_text"(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower(normalize(coalesce(t, ''), NFC)), 'áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵäåçëïñöøüûîß', 'aaaaaaaaaaaaaaaaadeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyaaceinoouuis')
$$;

-- 6. Thông báo mở thẳng một địa chỉ trong app (hội thoại, trang Tích hợp…) thay vì chỉ request / booking
ALTER TABLE "app"."notification" ADD COLUMN IF NOT EXISTS "link" TEXT;
