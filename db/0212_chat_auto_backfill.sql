-- Tin trang gửi tự động trước khi có cờ `chat_message.auto` (db/0174) vẫn được coi là "đã có người trả lời khách".
-- Đọc lại webhook gốc: tin không có nhân viên gửi (uid / admin_id / admin_name) là tự động — cùng quy tắc parseChatMessage.
-- Hội thoại khách nhắn trong 7 ngày: tính lại last_reply_at. Cũ hơn thì giữ nguyên: Facebook không cho nhắn tiếp, hiện ra chỉ làm đầy danh sách chờ.
-- Hoàn tác: audit_log action 'chat_auto_backfill' giữ last_reply_at cũ + mã tin đã đổi. Chạy lại nhiều lần không đổi thêm gì.
CREATE TEMP TABLE "_chat_sender" ON COMMIT DROP AS
SELECT e."channel_id", x."from_id", bool_or(x."staff") AS "staff", bool_or(x."bot") AS "bot"
  FROM "app"."chat_event" e
 CROSS JOIN LATERAL (
   SELECT e."payload"#>>'{data,message,id}' AS "from_id",
          coalesce(e."payload"#>>'{data,message,from,uid}', '') <> '' OR coalesce(e."payload"#>>'{data,message,from,admin_id}', '') <> ''
            OR coalesce(e."payload"#>>'{data,message,from,admin_name}', '') <> '' AS "staff",
          coalesce(e."payload"#>>'{data,message,from,is_automated}', '') = 'true' OR coalesce(e."payload"#>>'{data,message,from,ai_generated}', '') = 'true' AS "bot"
 ) x
 WHERE x."from_id" IS NOT NULL
 GROUP BY 1, 2;

CREATE TEMP TABLE "_chat_auto" ON COMMIT DROP AS
SELECT m."id", m."conversation_id", m."sent_at", (s."bot" OR NOT s."staff") AS "auto"
  FROM "app"."chat_message" m
  JOIN "app"."chat_conversation" c ON c."id" = m."conversation_id"
  JOIN "_chat_sender" s ON s."channel_id" = c."channel_id" AND s."from_id" = m."external_id"
 WHERE NOT m."from_customer" AND m."sent_by_id" IS NULL AND m."auto" <> (s."bot" OR NOT s."staff");

UPDATE "app"."chat_message" m SET "auto" = a."auto" FROM "_chat_auto" a WHERE m."id" = a."id";

-- Chỉ tính lại khi last_reply_at đúng là lúc gửi 1 tin vừa đổi cờ: "Đã trả lời" bấm tay thì giữ nguyên
CREATE TEMP TABLE "_chat_reply" ON COMMIT DROP AS
SELECT c."id", c."last_reply_at" AS "old", r."at" AS "new"
  FROM "app"."chat_conversation" c
 CROSS JOIN LATERAL (SELECT max(m."sent_at") AS "at" FROM "app"."chat_message" m WHERE m."conversation_id" = c."id" AND NOT m."from_customer" AND NOT m."auto") r
 WHERE (c."last_customer_message_at" > now() - interval '7 days'
        AND EXISTS (SELECT 1 FROM "_chat_auto" a WHERE a."conversation_id" = c."id" AND a."auto" AND a."sent_at" = c."last_reply_at"))
    OR (EXISTS (SELECT 1 FROM "_chat_auto" a WHERE a."conversation_id" = c."id" AND NOT a."auto") AND r."at" > coalesce(c."last_reply_at", '-infinity'));

UPDATE "app"."chat_conversation" c SET "last_reply_at" = r."new" FROM "_chat_reply" r WHERE c."id" = r."id" AND c."last_reply_at" IS DISTINCT FROM r."new";

INSERT INTO "app"."audit_log" ("entity", "action", "detail")
SELECT 'chat', 'chat_auto_backfill', jsonb_build_object(
  'toAuto', (SELECT coalesce(jsonb_agg("id"), '[]') FROM "_chat_auto" WHERE "auto"),
  'toStaff', (SELECT coalesce(jsonb_agg("id"), '[]') FROM "_chat_auto" WHERE NOT "auto"),
  'lastReply', (SELECT coalesce(jsonb_object_agg("id", "old"), '{}') FROM "_chat_reply"))
 WHERE EXISTS (SELECT 1 FROM "_chat_auto");
