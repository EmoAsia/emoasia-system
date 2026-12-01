-- O2: Danh bạ guide / tài xế, phân công theo ngày (cảnh báo trùng lịch), thông báo thay đổi booking cho điều hành.

CREATE TABLE "app"."resource" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  -- GUIDE · DRIVER
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT,
  "region" TEXT,
  -- Guide: ngôn ngữ; tài xế: loại xe / biển số
  "languages" TEXT,
  "vehicle" TEXT,
  "daily_rate" DECIMAL(14,2),
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resource_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resource_kind_chk" CHECK ("kind" IN ('GUIDE', 'DRIVER')),
  CONSTRAINT "resource_name_chk" CHECK (length(btrim("name")) > 0)
);

CREATE TABLE "app"."resource_assignment" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resource_id" UUID NOT NULL,
  "booking_id" UUID NOT NULL,
  "date_from" DATE NOT NULL,
  "date_to" DATE NOT NULL,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resource_assignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resource_assignment_resource_fk" FOREIGN KEY ("resource_id") REFERENCES "app"."resource"("id") ON DELETE CASCADE,
  CONSTRAINT "resource_assignment_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "resource_assignment_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "resource_assignment_range_chk" CHECK ("date_to" >= "date_from")
);
CREATE INDEX "resource_assignment_resource_idx" ON "app"."resource_assignment"("resource_id", "date_from");
CREATE INDEX "resource_assignment_booking_idx" ON "app"."resource_assignment"("booking_id");

ALTER TABLE "app"."notification" DROP CONSTRAINT "notification_kind_chk";
ALTER TABLE "app"."notification" ADD CONSTRAINT "notification_kind_chk" CHECK ("kind" IN ('MENTION', 'QUOTE_VIEWED', 'QUOTE_CONFIRMED', 'SUPPLIER_REPLY', 'BOOKING_CHANGED'));
-- Nội dung ngắn của thông báo (vd. "Số khách 5 → 6")
ALTER TABLE "app"."notification" ADD COLUMN "text" TEXT;
