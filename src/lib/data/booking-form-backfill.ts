/** Chép từ db/0143_booking_form.sql (phần chuyển dữ liệu) — dùng lại cho dữ liệu mẫu (seed chạy sau migration). */
export const FORM_BACKFILL_SQL = [
  `INSERT INTO app.booking_form_item (id, booking_id, category, date, check_out, region, description, detail, quantity, note, quote_line_id, sort)
SELECT o.id, o.booking_id, o.category, o.date, o.check_out, o.region, o.description, o.detail, o.quantity, o.note, o.quote_line_id,
       row_number() OVER (PARTITION BY o.booking_id ORDER BY o.date NULLS LAST, o.category, o.description)::int
  FROM app.ops_service o
 WHERE o.category <> 'CANCELLATION' AND o.status <> 'CANCELLED' AND o.form_item_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM app.booking_form_item f WHERE f.id = o.id)`,
  `UPDATE app.ops_service o SET form_item_id = o.id
 WHERE o.form_item_id IS NULL AND EXISTS (SELECT 1 FROM app.booking_form_item f WHERE f.id = o.id)`,
  `INSERT INTO app.booking_form_version (booking_id, version, items, sent_at)
SELECT b.id, 1,
       COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                   'id', f.id, 'category', f.category, 'date', f.date, 'checkOut', f.check_out, 'region', f.region,
                   'description', f.description, 'detail', f.detail, 'quantity', f.quantity, 'note', f.note,
                   'quoteLineId', f.quote_line_id, 'sort', f.sort)) ORDER BY f.sort)
                   FROM app.booking_form_item f WHERE f.booking_id = b.id AND NOT f.removed), '[]'::jsonb),
       COALESCE(b.sent_to_ops_at::timestamptz, now())
  FROM app.booking b
 WHERE b.ops_status <> 'NOT_SENT'
   AND NOT EXISTS (SELECT 1 FROM app.booking_form_version v WHERE v.booking_id = b.id)`,
];
