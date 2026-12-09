-- Pancake: nhân viên của trang (người được gán hội thoại) + ghép với người dùng app; người đang được gán của từng hội thoại.
CREATE TABLE "app"."pancake_staff" (
  -- UUID nhân viên phía Pancake (trùng với assignee_ids của hội thoại)
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "fb_id" TEXT,
  -- Đã bị tắt trên trang Pancake
  "disabled" BOOLEAN NOT NULL DEFAULT false,
  -- Người dùng app tương ứng (Quản trị ghép; tự gợi ý theo tên khi tải danh sách)
  "user_id" UUID,
  "synced_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pancake_staff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pancake_staff_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL
);
CREATE INDEX "pancake_staff_user_idx" ON "app"."pancake_staff"("user_id");

-- Mảng UUID nhân viên Pancake đang được gán (theo sự kiện webhook gần nhất có thông tin gán)
ALTER TABLE "app"."chat_conversation" ADD COLUMN "assignee_ids" JSONB;

-- Điền từ sự kiện webhook đã nhận (mỗi hội thoại lấy sự kiện mới nhất có assignee_ids)
UPDATE "app"."chat_conversation" c SET "assignee_ids" = x.a
  FROM (
    SELECT DISTINCT ON (e.channel_id, e.payload->'data'->'conversation'->>'id')
           e.channel_id, e.payload->'data'->'conversation'->>'id' AS conv, e.payload->'data'->'conversation'->'assignee_ids' AS a
      FROM "app"."chat_event" e
     WHERE jsonb_typeof(e.payload->'data'->'conversation'->'assignee_ids') = 'array'
     ORDER BY e.channel_id, e.payload->'data'->'conversation'->>'id', e.received_at DESC
  ) x
 WHERE x.channel_id = c.channel_id AND x.conv = c.external_id;
