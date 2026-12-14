-- D24 đợt 2: nguồn Itinerary theo từng revision — soạn trong app (BUILDER) hoặc link ngoài (LINK, vd. Drive).
-- Thay "chương trình chính" của booking (booking.program_doc_id): link được chép sang revision chính.
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "itinerary_source" TEXT NOT NULL DEFAULT 'BUILDER';
ALTER TABLE "app"."quote" ADD COLUMN IF NOT EXISTS "itinerary_url" TEXT;
DO $$ BEGIN
  ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_itinerary_source_check" CHECK ("itinerary_source" IN ('BUILDER', 'LINK'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Booking đang có link chương trình chính + revision chính: chép link sang revision đó.
-- Revision chưa có nội dung ngày nào → nguồn là link ngoài.
UPDATE app.quote q SET
  itinerary_url = dl.url,
  itinerary_source = CASE WHEN EXISTS (
    SELECT 1 FROM app.quote_day d WHERE d.quote_id = q.id AND (coalesce(d.title, '') <> '' OR coalesce(d.description_en, '') <> '')
  ) THEN q.itinerary_source ELSE 'LINK' END
FROM app.booking b JOIN app.document_link dl ON dl.id = b.program_doc_id
WHERE b.accepted_quote_id = q.id AND q.itinerary_url IS NULL;
