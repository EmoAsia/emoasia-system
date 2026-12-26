-- Chính sách huỷ của NCC: [{"under": 14, "pct": 50}, {"under": 7, "pct": 100}] = huỷ khi còn dưới 14 ngày mất 50%, dưới 7 ngày mất 100% thành tiền.
-- Trống = chưa có chính sách, hộp huỷ dịch vụ điền số đã trả như trước.
ALTER TABLE "app"."supplier" ADD COLUMN IF NOT EXISTS "cancel_policy" JSONB;
