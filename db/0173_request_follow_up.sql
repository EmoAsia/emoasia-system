-- Request: lý do không chốt theo nhóm (thống kê được), cờ ưu tiên, số khách dạng khoảng "4–6" (12/2026)
ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "lost_code" TEXT;
ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "lost_at" DATE;
ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "priority" BOOLEAN NOT NULL DEFAULT false;
-- pax = số ít nhất, pax_max = số nhiều nhất (chỉ có khi khách nói một khoảng)
ALTER TABLE "app"."request" ADD COLUMN IF NOT EXISTS "pax_max" INTEGER;

DO $$ BEGIN
  ALTER TABLE "app"."request" ADD CONSTRAINT "request_lost_code_check"
    CHECK ("lost_code" IS NULL OR "lost_code" IN ('PRICE','COMPETITOR','NO_REPLY','POSTPONED','NOT_FIT','JUNK','OTHER'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "app"."request" ADD CONSTRAINT "request_pax_max_check" CHECK ("pax_max" IS NULL OR ("pax" IS NOT NULL AND "pax_max" > "pax"));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Lý do cũ là chữ tự do: xếp vào nhóm theo từ khoá, chữ cũ giữ làm ghi chú
UPDATE "app"."request" SET "lost_code" = CASE
    WHEN "lost_reason" ~* '(spam|trùng|duplicate)' THEN 'JUNK'
    WHEN "lost_reason" ~* '(công ty khác|bên khác|others|competitor)' THEN 'COMPETITOR'
    WHEN "lost_reason" ~* '(giá cao|đắt|expensive|budget|vượt ngân sách)' THEN 'PRICE'
    WHEN "lost_reason" ~* '(không phản hồi|không trả lời|no ?reply|không có hoạt động|không hoạt động)' THEN 'NO_REPLY'
    WHEN "lost_reason" ~* '(hoãn|dời|đổi kế hoạch|huỷ chuyến|postpone|đã qua ngày đi)' THEN 'POSTPONED'
    ELSE 'OTHER' END
  WHERE "status" = 'LOST' AND "lost_code" IS NULL;

-- Hoàn tác một lần thao tác (có thể gồm nhiều request): tra nhật ký theo mã lô
CREATE INDEX IF NOT EXISTS "audit_log_batch_idx" ON "app"."audit_log" (("detail"->>'batch')) WHERE "detail" ? 'batch';
