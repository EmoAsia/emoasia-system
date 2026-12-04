-- Thông tin đoàn trước khi giao điều hành (DESIGN.md D20):
-- chuyến bay có cấu trúc (mã chuyến, sân bay, ngày giờ địa phương) để sắp đón tiễn và nhắc việc; visa theo từng khách.
CREATE TABLE "app"."booking_flight" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  -- ARRIVAL: đến Việt Nam · DEPARTURE: rời Việt Nam · DOMESTIC: nội địa
  "direction" TEXT NOT NULL,
  -- Mã chuyến đã chuẩn hoá: viết hoa, không khoảng trắng (VN123, PR593, VJ1234)
  "flight_no" TEXT NOT NULL,
  -- Mã sân bay IATA 3 chữ cái
  "dep_airport" TEXT NOT NULL,
  "arr_airport" TEXT NOT NULL,
  -- Ngày giờ địa phương tại từng sân bay, đúng như trên vé (không quy đổi múi giờ)
  "dep_date" DATE NOT NULL,
  "dep_time" TEXT NOT NULL,
  "arr_date" DATE NOT NULL,
  "arr_time" TEXT NOT NULL,
  -- Khách bay chuyến này; rỗng = cả đoàn (kể cả khách thêm sau)
  "traveller_ids" JSONB NOT NULL DEFAULT '[]',
  -- CUSTOMER: khách tự đặt vé · COMPANY: công ty đặt vé
  "booked_by" TEXT NOT NULL DEFAULT 'CUSTOMER',
  "pnr" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "booking_flight_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_flight_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "booking_flight_direction_chk" CHECK ("direction" IN ('ARRIVAL', 'DEPARTURE', 'DOMESTIC')),
  CONSTRAINT "booking_flight_booked_by_chk" CHECK ("booked_by" IN ('CUSTOMER', 'COMPANY')),
  CONSTRAINT "booking_flight_no_chk" CHECK ("flight_no" ~ '^[A-Z0-9]{2}[0-9]{1,4}[A-Z]?$'),
  CONSTRAINT "booking_flight_airport_chk" CHECK ("dep_airport" ~ '^[A-Z]{3}$' AND "arr_airport" ~ '^[A-Z]{3}$'),
  CONSTRAINT "booking_flight_time_chk" CHECK ("dep_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "arr_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
CREATE INDEX "booking_flight_booking_idx" ON "app"."booking_flight"("booking_id");
CREATE INDEX "booking_flight_arr_date_idx" ON "app"."booking_flight"("arr_date");

-- Visa từng khách: EVISA_SELF khách tự làm e-visa · COMPANY công ty làm · EXEMPT miễn visa · HAVE đã có visa
ALTER TABLE "app"."traveller" ADD COLUMN "visa_status" TEXT,
  ADD CONSTRAINT "traveller_visa_status_chk" CHECK ("visa_status" IS NULL OR "visa_status" IN ('EVISA_SELF', 'COMPANY', 'EXEMPT', 'HAVE'));
