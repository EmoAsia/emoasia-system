-- Pancake: tag của hội thoại. Webhook chỉ gửi mã tag (số) trong data.conversation.tags; tên / màu lấy qua API
-- GET /v1/pages/{page_id}/tags, lưu theo trang (mã tag chỉ duy nhất trong 1 trang).
CREATE TABLE "app"."pancake_tag" (
  "channel_id" UUID NOT NULL,
  "id" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  "color" TEXT,
  -- Không còn trong danh sách tag của trang (đã xoá / tắt trên Pancake)
  "removed" BOOLEAN NOT NULL DEFAULT false,
  "synced_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pancake_tag_pkey" PRIMARY KEY ("channel_id", "id"),
  CONSTRAINT "pancake_tag_channel_fk" FOREIGN KEY ("channel_id") REFERENCES "app"."integration_channel"("id") ON DELETE CASCADE
);

-- Lần tải danh sách tag gần nhất của trang (để không gọi API mỗi lần mở trang)
ALTER TABLE "app"."integration_channel" ADD COLUMN "tags_synced_at" TIMESTAMPTZ;

-- Mảng mã tag đang gắn của hội thoại (theo sự kiện webhook gần nhất)
ALTER TABLE "app"."chat_conversation" ADD COLUMN "tag_ids" JSONB;

-- Điền từ sự kiện webhook đã nhận (mỗi hội thoại lấy sự kiện mới nhất có tags)
UPDATE "app"."chat_conversation" c SET "tag_ids" = x.t
  FROM (
    SELECT DISTINCT ON (e.channel_id, e.payload->'data'->'conversation'->>'id')
           e.channel_id, e.payload->'data'->'conversation'->>'id' AS conv, e.payload->'data'->'conversation'->'tags' AS t
      FROM "app"."chat_event" e
     WHERE jsonb_typeof(e.payload->'data'->'conversation'->'tags') = 'array'
     ORDER BY e.channel_id, e.payload->'data'->'conversation'->>'id', e.received_at DESC
  ) x
 WHERE x.channel_id = c.channel_id AND x.conv = c.external_id;
