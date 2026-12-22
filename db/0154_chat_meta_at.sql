-- Pancake gửi webhook không theo thứ tự (~4% sự kiện đến sau sự kiện mới hơn). Người được gán / tag của hội thoại
-- chỉ ghi đè khi sự kiện mới hơn lần ghi trước: lưu thời điểm sự kiện (payload.timestamp) đã đặt các giá trị này.
ALTER TABLE "app"."chat_conversation" ADD COLUMN "meta_at" TIMESTAMPTZ;

-- Điền lại theo sự kiện mới nhất theo thời điểm của Pancake (trước đây lấy theo thời điểm nhận)
WITH ev AS (
  SELECT e.channel_id, e.payload->'data'->'conversation'->>'id' AS conv,
         to_timestamp((e.payload->>'timestamp')::bigint) AS at,
         e.payload->'data'->'conversation'->'assignee_ids' AS a,
         e.payload->'data'->'conversation'->'tags' AS t
    FROM "app"."chat_event" e
   WHERE e.payload->'data' ? 'conversation' AND jsonb_typeof(e.payload->'timestamp') = 'number'
),
a AS (
  SELECT DISTINCT ON (channel_id, conv) channel_id, conv, a, at FROM ev
   WHERE jsonb_typeof(a) = 'array' ORDER BY channel_id, conv, at DESC
),
t AS (
  SELECT DISTINCT ON (channel_id, conv) channel_id, conv, t, at FROM ev
   WHERE jsonb_typeof(t) = 'array' ORDER BY channel_id, conv, at DESC
)
UPDATE "app"."chat_conversation" c
   SET "assignee_ids" = COALESCE(a.a, c."assignee_ids"),
       "tag_ids" = COALESCE(t.t, c."tag_ids"),
       "meta_at" = GREATEST(a.at, t.at)
  FROM a FULL JOIN t ON t.channel_id = a.channel_id AND t.conv = a.conv
 WHERE c.channel_id = COALESCE(a.channel_id, t.channel_id) AND c.external_id = COALESCE(a.conv, t.conv);
