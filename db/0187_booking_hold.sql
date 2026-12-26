-- Giữ chỗ (12/2026): điều hành giữ phòng / tàu trước khi khách cọc. `hold_until` có giá trị = booking đang giữ chỗ, chưa phải booking chốt:
-- không tính doanh số, KPI, tỷ lệ chốt, công nợ quá hạn. Có tiền khách đã xác nhận hoặc bấm Chốt thì xoá về NULL và ghi `closed_at`.
-- Booking huỷ lúc đang giữ vẫn để nguyên ngày này: khôi phục thì trở lại giữ chỗ.
ALTER TABLE "app"."booking" ADD COLUMN IF NOT EXISTS "hold_until" DATE;
