-- Mẫu tin gửi khách (WhatsApp / email) và nhật ký tin đã gửi.
-- Biến dạng {{customer}}, {{code}}… được thay khi soạn tin trên trang Chuyến đi.
CREATE TABLE "app"."message_template" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  -- Giai đoạn chuyến đi gợi ý dùng mẫu này (LEAD, QUOTE, WON, OPS, TRAVELING, DONE) hoặc NULL = mọi lúc
  "stage" TEXT,
  "subject" TEXT,
  "body" TEXT NOT NULL,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "message_template_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_template_body_chk" CHECK (length(btrim("body")) > 0)
);

CREATE TABLE "app"."message_log" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID,
  "booking_id" UUID,
  "user_id" UUID NOT NULL,
  "template_id" UUID,
  "channel" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "message_log_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_log_channel_chk" CHECK ("channel" IN ('WHATSAPP', 'EMAIL', 'COPY')),
  CONSTRAINT "message_log_target_chk" CHECK ("request_id" IS NOT NULL OR "booking_id" IS NOT NULL),
  CONSTRAINT "message_log_request_fk" FOREIGN KEY ("request_id") REFERENCES "app"."request"("id") ON DELETE CASCADE,
  CONSTRAINT "message_log_booking_fk" FOREIGN KEY ("booking_id") REFERENCES "app"."booking"("id") ON DELETE CASCADE,
  CONSTRAINT "message_log_user_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_user"("id") ON DELETE RESTRICT,
  CONSTRAINT "message_log_template_fk" FOREIGN KEY ("template_id") REFERENCES "app"."message_template"("id") ON DELETE SET NULL
);
CREATE INDEX "message_log_request_idx" ON "app"."message_log"("request_id", "created_at");
CREATE INDEX "message_log_booking_idx" ON "app"."message_log"("booking_id", "created_at");

INSERT INTO "app"."message_template" ("name", "stage", "subject", "body", "sort") VALUES
('First contact', 'LEAD', 'Your Vietnam trip with EmoAsia Travel',
'Hi {{first_name}},

This is {{sales}} from EmoAsia Travel. Thank you for your interest in travelling to Vietnam with us!

To prepare the best itinerary for you, could you share:
- Your travel dates and number of travellers
- Places you would like to visit
- Hotel standard (3*, 4* or 5*)

I will send you a suggested program and quotation today.

Best regards,
{{sales}}', 10),
('Quotation sent', 'QUOTE', 'Your itinerary & quotation — {{code}}',
'Hi {{first_name}},

Please find attached your suggested itinerary and quotation for {{pax}} travellers ({{days}} days).

Feel free to tell me anything you would like to change — we can adjust hotels, activities and the route to fit you best.

Best regards,
{{sales}}', 20),
('Follow-up', 'QUOTE', 'Following up on your Vietnam trip',
'Hi {{first_name}},

I hope you are well! I am following up on the itinerary I sent you. Have you had a chance to look at it?

If you have any questions or would like some changes, I am happy to help.

Best regards,
{{sales}}', 30),
('Booking confirmed & deposit', 'WON', 'Booking confirmation — {{code}}',
'Hi {{first_name}},

Thank you for booking with EmoAsia Travel! Your tour {{code}} from {{start_date}} to {{end_date}} is confirmed.

To secure the services, please transfer the deposit of {{next_due_amount}} by {{next_due_date}}.
Total tour price: {{total}}.

Please also send us passport copies of all travellers and your flight details.

Best regards,
{{sales}}', 40),
('Payment reminder', NULL, 'Payment reminder — {{code}}',
'Hi {{first_name}},

This is a friendly reminder that the payment of {{next_due_amount}} for your tour {{code}} is due on {{next_due_date}}.

Paid so far: {{paid}} · Balance: {{balance}}.

Thank you!
{{sales}}', 50),
('Pre-departure', 'OPS', 'Getting ready for your trip — {{code}}',
'Hi {{first_name}},

Your trip starts on {{start_date}} — we are very excited to welcome you to Vietnam!

Attached is your final itinerary with hotel details and guide contact. Please check that everything is correct and let us know your flight arrival time.

Have a safe journey!
{{sales}}', 60),
('Thank you & review', 'DONE', 'Thank you for travelling with EmoAsia',
'Hi {{first_name}},

Thank you so much for travelling with EmoAsia Travel! We hope you had a wonderful time in Vietnam.

It would mean a lot to us if you could share your experience in a short review on Tripadvisor or Google.

Hope to see you again soon!
{{sales}}', 70);
