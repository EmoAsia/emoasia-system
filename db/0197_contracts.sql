-- Hợp đồng nhân viên (12/2026, docs/HR.md): mẫu có biến {{…}} sửa được trong app, hợp đồng từng người tự điền theo hồ sơ + quy định,
-- sửa riêng được, đóng băng khi ký. Thông tin công ty / giờ làm / mức nhắc nằm ở app.setting → "contract". Chỉ thêm cột / bảng, chạy lại được.

-- ---------- Hồ sơ nhân viên ----------
ALTER TABLE "app"."hr_employee"
  ADD COLUMN IF NOT EXISTS "birth_date" DATE,
  ADD COLUMN IF NOT EXISTS "gender" TEXT,
  ADD COLUMN IF NOT EXISTS "phone" TEXT,
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "tax_code" TEXT,
  ADD COLUMN IF NOT EXISTS "social_insurance_no" TEXT,
  ADD COLUMN IF NOT EXISTS "id_issued_on" DATE,
  -- Số CCCD, số tài khoản: mã hoá AES-256-GCM (src/lib/crypto.ts). Cột bank_account cũ chỉ còn để đọc dòng chưa mã hoá
  ADD COLUMN IF NOT EXISTS "id_number_enc" TEXT,
  ADD COLUMN IF NOT EXISTS "bank_account_enc" TEXT,
  ADD COLUMN IF NOT EXISTS "manager_id" UUID;
ALTER TABLE "app"."hr_employee" DROP CONSTRAINT IF EXISTS "hr_employee_gender_chk";
ALTER TABLE "app"."hr_employee" ADD CONSTRAINT "hr_employee_gender_chk" CHECK ("gender" IS NULL OR "gender" IN ('M', 'F'));
ALTER TABLE "app"."hr_employee" DROP CONSTRAINT IF EXISTS "hr_employee_manager_fk";
ALTER TABLE "app"."hr_employee" ADD CONSTRAINT "hr_employee_manager_fk" FOREIGN KEY ("manager_id") REFERENCES "app"."hr_employee"("id") ON DELETE SET NULL;

-- Phụ cấp gồm những gì (tiền ăn, điện thoại…) — ghi vào hợp đồng
ALTER TABLE "app"."hr_salary" ADD COLUMN IF NOT EXISTS "allowance_note" TEXT;

-- ---------- Mẫu hợp đồng ----------
CREATE TABLE IF NOT EXISTS "app"."hr_contract_template" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  -- [{id, title?, align?, body}]: từng điều khoản, xem src/lib/hr/contract.ts
  "sections" JSONB NOT NULL DEFAULT '[]',
  -- Phòng ban chọn sẵn mẫu này; rỗng = mọi phòng
  "departments" JSONB NOT NULL DEFAULT '[]',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort" INTEGER NOT NULL DEFAULT 100,
  "updated_by_id" UUID,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_contract_template_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_contract_template_user_fk" FOREIGN KEY ("updated_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_contract_template_chk" CHECK ("kind" IN ('PROBATION', 'LABOR', 'COMMISSION', 'OTHER') AND length(btrim("name")) > 0 AND jsonb_typeof("sections") = 'array' AND jsonb_typeof("departments") = 'array')
);
ALTER TABLE "app"."hr_contract_template" ENABLE ROW LEVEL SECURITY;

-- ---------- Hợp đồng của từng nhân viên ----------
CREATE TABLE IF NOT EXISTS "app"."hr_contract" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  -- Phụ lục: kèm hợp đồng nào
  "parent_id" UUID,
  "doc_date" DATE NOT NULL,
  -- Nháp: trống = tự tính theo hồ sơ. Ký rồi thì là ngày trên bản đã ký
  "start_date" DATE,
  "end_date" DATE,
  -- Hợp đồng lao động: 0 = không xác định thời hạn, trống = tới end_date
  "term_months" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  -- Sửa riêng cho người này: {biến: giá trị}; CCCD / số tài khoản nằm ở vars_secret (mã hoá)
  "vars" JSONB NOT NULL DEFAULT '{}',
  "vars_secret" TEXT,
  -- Lời văn sửa riêng: {id điều khoản: {title, body, base}} — base = lời mẫu lúc sửa
  "edits" JSONB NOT NULL DEFAULT '{}',
  -- Bản chụp lúc ký: {sections, values}; CCCD / số tài khoản ở frozen_secret (mã hoá)
  "frozen" JSONB,
  "frozen_secret" TEXT,
  "signed_on" DATE,
  "scan_url" TEXT,
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_contract_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_contract_number_key" UNIQUE ("number"),
  CONSTRAINT "hr_contract_employee_fk" FOREIGN KEY ("employee_id") REFERENCES "app"."hr_employee"("id") ON DELETE CASCADE,
  CONSTRAINT "hr_contract_template_fk" FOREIGN KEY ("template_id") REFERENCES "app"."hr_contract_template"("id") ON DELETE RESTRICT,
  CONSTRAINT "hr_contract_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "app"."hr_contract"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_contract_user_fk" FOREIGN KEY ("created_by_id") REFERENCES "app"."app_user"("id") ON DELETE SET NULL,
  CONSTRAINT "hr_contract_kind_chk" CHECK ("kind" IN ('PROBATION', 'LABOR', 'COMMISSION', 'OTHER') AND "status" IN ('DRAFT', 'SIGNED', 'CANCELLED') AND length(btrim("number")) > 0),
  CONSTRAINT "hr_contract_term_chk" CHECK (("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date") AND ("term_months" IS NULL OR "term_months" BETWEEN 0 AND 36)),
  -- Đã ký thì phải có bản chụp
  CONSTRAINT "hr_contract_signed_chk" CHECK ("status" <> 'SIGNED' OR ("frozen" IS NOT NULL AND "signed_on" IS NOT NULL AND "start_date" IS NOT NULL))
);
ALTER TABLE "app"."hr_contract" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "hr_contract_employee_idx" ON "app"."hr_contract"("employee_id");

-- ---------- Mẫu nạp sẵn ----------
INSERT INTO "app"."hr_contract_template" ("kind", "name", "sort", "sections")
SELECT v.k, v.n, v.s, v.x::jsonb FROM (VALUES
('PROBATION', 'Hợp đồng thử việc', 10, $doc$[
  {"id": "quoc-hieu", "align": "center", "body": "**CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM**\n**Độc lập – Tự do – Hạnh phúc**\nSố: {{contract_no}}"},
  {"id": "ngay-ky", "align": "right", "body": "{{sign_place}}, {{sign_date}}"},
  {"id": "ten", "align": "center", "title": "HỢP ĐỒNG THỬ VIỆC", "body": ""},
  {"id": "hai-ben", "body": "Căn cứ Bộ luật Lao động số 45/2019/QH14 và Nghị định 145/2020/NĐ-CP, hai bên thoả thuận ký hợp đồng thử việc với các điều khoản sau.\n| Bên A: Công ty | Bên B: Người lao động |\n| Tên công ty: {{company_name}} | Họ và tên: {{full_name}} |\n| Mã số doanh nghiệp: {{company_tax_code}} | Ngày sinh: {{birth_date}}. Giới tính: {{gender}} |\n| Địa chỉ: {{company_address}} | Số CCCD: {{id_number}}. Ngày cấp: {{id_issued_on}} |\n| Điện thoại: {{company_phone}} | Nơi cư trú: {{address}} |\n| Người đại diện: {{company_rep}} | Điện thoại: {{phone}}. Email: {{email}} |\n| Chức vụ: {{company_rep_title}} | Số tài khoản: {{bank_account}}. Ngân hàng: {{bank_name}} |"},
  {"id": "dieu-1", "title": "Điều 1. Công việc", "body": "1. Chức danh: {{title}}. Bộ phận: {{department}}. Người quản lý trực tiếp: {{manager}}.\n2. Công việc chính: theo bản mô tả công việc kèm hợp đồng này.\n3. Địa điểm làm việc: {{work_place}}."},
  {"id": "dieu-2", "title": "Điều 2. Thời gian thử việc", "body": "Thử việc {{probation_days}} ngày, từ ngày {{start_date}} đến hết ngày {{end_date}}."},
  {"id": "dieu-3", "title": "Điều 3. Tiền lương", "body": "1. Lương chính thức của vị trí: {{base_salary}} đồng/tháng.\n2. Lương thử việc bằng {{probation_pct}}% lương chính thức: {{probation_salary}} đồng/tháng.\n3. Lương tháng nhận = lương thử việc × số ngày công thực tế ÷ số ngày công chuẩn của tháng.\n4. Trả lương vào ngày {{pay_day}} của tháng sau, bằng chuyển khoản. Nếu ngày {{pay_day}} là ngày nghỉ thì trả vào ngày làm việc liền trước.\n5. Công ty khấu trừ thuế thu nhập cá nhân theo quy định. Khoản tiền tương đương mức đóng bảo hiểm (nếu có) thực hiện theo khoản 3 Điều 168 Bộ luật Lao động."},
  {"id": "dieu-4", "title": "Điều 4. Thời giờ làm việc, nghỉ ngơi", "body": "1. Làm việc từ thứ Hai đến thứ Sáu, từ {{work_from}} đến {{work_to}}, nghỉ trưa từ {{lunch_from}} đến {{lunch_to}}.\n2. Mỗi tháng nghỉ {{sat_off}} thứ Bảy, các thứ Bảy còn lại làm việc {{sat_shift}}. Bên B đăng ký các thứ Bảy đi làm của tháng sau trước ngày {{sat_deadline}} hằng tháng.\n3. Nghỉ Chủ nhật hằng tuần. Ngày lễ, Tết được nghỉ và hưởng nguyên lương theo quy định của Nhà nước và lịch nghỉ của Công ty.\n4. Trong thời gian thử việc {{probation_leave}}. Ngày nghỉ việc riêng không hưởng lương, trừ các trường hợp nghỉ hưởng nguyên lương theo Điều 115 Bộ luật Lao động."},
  {"id": "dieu-5", "title": "Điều 5. Quyền và nghĩa vụ của Bên B", "body": "1. Được hướng dẫn công việc, cấp tài khoản, thiết bị và phương tiện cần thiết để làm việc.\n2. Làm đúng công việc được giao, tuân thủ nội quy và sự phân công của Công ty.\n3. Giữ bí mật thông tin khách hàng, nhà cung cấp, giá, doanh thu và dữ liệu trong hệ thống của Công ty, kể cả sau khi thôi việc.\n4. Khi kết thúc hợp đồng, bàn giao công việc, dữ liệu, tài khoản, tài sản đang giữ."},
  {"id": "dieu-6", "title": "Điều 6. Quyền và nghĩa vụ của Bên A", "body": "1. Trả lương đủ, đúng hạn; bảo đảm điều kiện làm việc.\n2. Thông báo kết quả thử việc cho Bên B chậm nhất vào ngày cuối của thời gian thử việc.\n3. Nếu Bên B đạt yêu cầu, ký hợp đồng lao động, có hiệu lực ngay sau ngày kết thúc thử việc."},
  {"id": "dieu-7", "title": "Điều 7. Kết thúc thử việc", "body": "1. Trong thời gian thử việc, mỗi bên có quyền huỷ hợp đồng mà không cần báo trước và không phải bồi thường.\n2. Nếu Bên B không đạt yêu cầu, hợp đồng chấm dứt khi hết thời gian thử việc. Công ty trả đủ lương cho những ngày đã làm."},
  {"id": "dieu-8", "title": "Điều 8. Điều khoản chung", "body": "1. Những nội dung không ghi trong hợp đồng này thực hiện theo nội quy của Công ty và pháp luật lao động.\n2. Hợp đồng lập thành 2 bản có giá trị như nhau, mỗi bên giữ 1 bản."},
  {"id": "ky-ten", "body": "| Bên A | Bên B |\n| (Ký, ghi rõ họ tên, đóng dấu) | (Ký, ghi rõ họ tên) |\n| | |\n| {{company_rep}} | {{full_name}} |"}
]$doc$),
('LABOR', 'Hợp đồng lao động', 20, $doc$[
  {"id": "quoc-hieu", "align": "center", "body": "**CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM**\n**Độc lập – Tự do – Hạnh phúc**\nSố: {{contract_no}}"},
  {"id": "ngay-ky", "align": "right", "body": "{{sign_place}}, {{sign_date}}"},
  {"id": "ten", "align": "center", "title": "HỢP ĐỒNG LAO ĐỘNG", "body": ""},
  {"id": "hai-ben", "body": "Căn cứ Bộ luật Lao động số 45/2019/QH14 và Nghị định 145/2020/NĐ-CP, hai bên thoả thuận ký hợp đồng lao động với các điều khoản sau.\n| Bên A: Công ty | Bên B: Người lao động |\n| Tên công ty: {{company_name}} | Họ và tên: {{full_name}} |\n| Mã số doanh nghiệp: {{company_tax_code}} | Ngày sinh: {{birth_date}}. Giới tính: {{gender}} |\n| Địa chỉ: {{company_address}} | Số CCCD: {{id_number}}. Ngày cấp: {{id_issued_on}} |\n| Điện thoại: {{company_phone}} | Nơi cư trú: {{address}} |\n| Người đại diện: {{company_rep}} | Điện thoại: {{phone}}. Email: {{email}} |\n| Chức vụ: {{company_rep_title}} | Mã số thuế: {{tax_code}}. Số sổ BHXH: {{social_insurance_no}} |\n| Giấy uỷ quyền (nếu có): {{company_proxy}} | Số tài khoản: {{bank_account}}. Ngân hàng: {{bank_name}} |"},
  {"id": "dieu-1", "title": "Điều 1. Công việc và địa điểm làm việc", "body": "1. Chức danh: {{title}}. Bộ phận: {{department}}. Người quản lý trực tiếp: {{manager}}.\n2. Công việc chính: theo bản mô tả công việc kèm hợp đồng này.\n3. Địa điểm làm việc: {{work_place}}. Bên B có thể đi công tác theo phân công; công tác phí theo quy định của Công ty."},
  {"id": "dieu-2", "title": "Điều 2. Thời hạn hợp đồng", "body": "Hợp đồng {{term}}."},
  {"id": "dieu-3", "title": "Điều 3. Tiền lương, phụ cấp, thưởng", "body": "1. Mức lương theo chức danh: {{base_salary}} đồng/tháng.\n2. Mức lương làm căn cứ đóng bảo hiểm: {{insurance_base}} đồng/tháng.\n3. Phụ cấp cố định: {{allowance}}.\n4. Lương tháng nhận = (mức lương + phụ cấp) × số ngày công thực tế ÷ số ngày công chuẩn của tháng. Ngày công chuẩn gồm các ngày từ thứ Hai đến thứ Sáu và các thứ Bảy phải đi làm; ngày lễ rơi vào các ngày này vẫn được tính công.\n5. Hoa hồng và thưởng doanh số (nếu có) theo phụ lục kèm hợp đồng.\n6. Trả lương vào ngày {{pay_day}} của tháng sau, bằng chuyển khoản, kèm phiếu lương ghi rõ từng khoản. Nếu ngày {{pay_day}} là ngày nghỉ thì trả vào ngày làm việc liền trước.\n7. Xét nâng lương mỗi năm một lần theo kết quả công việc và tình hình kinh doanh."},
  {"id": "dieu-4", "title": "Điều 4. Thời giờ làm việc", "body": "1. Từ thứ Hai đến thứ Sáu, từ {{work_from}} đến {{work_to}}, nghỉ trưa từ {{lunch_from}} đến {{lunch_to}} ({{work_hours}} giờ/ngày).\n2. Mỗi tháng nghỉ {{sat_off}} thứ Bảy, các thứ Bảy còn lại làm việc {{sat_shift}} và tính {{sat_work}} ngày công. Bên B đăng ký các thứ Bảy đi làm của tháng sau trước ngày {{sat_deadline}} hằng tháng. Nếu không đăng ký, Công ty xếp lịch và thông báo cho Bên B.\n3. Nghỉ Chủ nhật hằng tuần.\n4. Làm thêm giờ, làm việc ngày nghỉ, ngày lễ phải được Bên B đồng ý và trả lương theo Điều 98 Bộ luật Lao động."},
  {"id": "dieu-5", "title": "Điều 5. Nghỉ lễ, phép năm", "body": "1. Ngày lễ, Tết nghỉ hưởng nguyên lương theo quy định của Nhà nước. Công ty công bố lịch nghỉ hằng năm.\n2. Phép năm {{leave_per_year}} ngày cho đủ 12 tháng làm việc. Mỗi tháng làm việc được cộng {{leave_per_month}} ngày, tính từ ngày hợp đồng này có hiệu lực. Nếu ngày bắt đầu sau ngày {{leave_cutoff}} thì cộng từ tháng kế tiếp.\n3. Bên B dùng số phép đã cộng đến thời điểm nghỉ. Ngày nghỉ vượt số phép đang có là nghỉ không hưởng lương.\n4. Phép chưa dùng trong năm được chuyển hết sang năm sau và dùng đến hết ngày {{leave_expiry}}.\n5. Cứ đủ {{seniority_years}} năm làm việc, phép năm tăng thêm 1 ngày.\n6. Nghỉ việc riêng, nghỉ ốm, thai sản theo Bộ luật Lao động và pháp luật về bảo hiểm xã hội.\n7. Bên B gửi đơn nghỉ trên hệ thống của Công ty trước ít nhất {{leave_notice}} ngày làm việc, trừ trường hợp đột xuất."},
  {"id": "dieu-6", "title": "Điều 6. Bảo hiểm và thuế", "body": "1. Hai bên đóng bảo hiểm xã hội, bảo hiểm y tế, bảo hiểm thất nghiệp theo tỷ lệ do pháp luật quy định tại từng thời điểm.\n2. Công ty khấu trừ phần đóng của Bên B và thuế thu nhập cá nhân trước khi trả lương."},
  {"id": "dieu-7", "title": "Điều 7. Trang bị, đào tạo", "body": "1. Công ty cấp thiết bị, tài khoản và phương tiện làm việc cần thiết cho vị trí.\n2. Công ty tổ chức đào tạo theo nhu cầu công việc. Khoá học có cam kết thời gian làm việc được lập thành thoả thuận riêng."},
  {"id": "dieu-8", "title": "Điều 8. Nghĩa vụ của Bên B", "body": "1. Hoàn thành công việc được giao, tuân thủ nội quy và quy trình của Công ty.\n2. Bảo quản tài sản, thiết bị, tài khoản được giao; không cho người khác dùng tài khoản của mình.\n3. Mọi khoản tiền thu của khách hoặc nhận của Công ty phải ghi nhận đúng và nộp, quyết toán đúng hạn."},
  {"id": "dieu-9", "title": "Điều 9. Bảo mật thông tin và dữ liệu cá nhân", "body": "1. Thông tin bảo mật gồm dữ liệu khách hàng, nhà cung cấp, giá, doanh thu, chương trình tour, tài liệu nội bộ và dữ liệu trong hệ thống của Công ty.\n2. Bên B chỉ dùng thông tin này cho công việc, không sao chép ra ngoài hoặc tiết lộ khi chưa được Công ty đồng ý bằng văn bản.\n3. Nghĩa vụ bảo mật kéo dài {{secrecy_months}} tháng sau khi chấm dứt hợp đồng.\n4. Hộ chiếu, giấy tờ và thông tin liên hệ của khách được xử lý theo pháp luật về bảo vệ dữ liệu cá nhân.\n5. Bên B bồi thường thiệt hại thực tế do vi phạm gây ra theo quy định của pháp luật."},
  {"id": "dieu-10", "title": "Điều 10. Chấm dứt hợp đồng", "body": "1. Hợp đồng chấm dứt khi hết hạn, khi hai bên thoả thuận hoặc theo các trường hợp tại Điều 34 Bộ luật Lao động.\n2. Bên đơn phương chấm dứt phải báo trước ít nhất 30 ngày với hợp đồng từ 12 đến 36 tháng, 45 ngày với hợp đồng không xác định thời hạn, 3 ngày làm việc với hợp đồng dưới 12 tháng, trừ trường hợp pháp luật cho phép không báo trước.\n3. Trước ngày làm việc cuối cùng, Bên B bàn giao danh sách khách, booking, chứng từ, tài khoản, thiết bị và các khoản tiền đang giữ.\n4. Trong 14 ngày làm việc kể từ ngày chấm dứt, hai bên thanh toán đủ các khoản liên quan, gồm lương, phép năm chưa nghỉ và khoản tạm ứng."},
  {"id": "dieu-11", "title": "Điều 11. Điều khoản thi hành", "body": "1. Thay đổi nội dung hợp đồng phải lập phụ lục hoặc ký hợp đồng mới.\n2. Tranh chấp được giải quyết bằng thương lượng, hoà giải; không thành thì đưa ra Toà án có thẩm quyền.\n3. Nội dung không ghi trong hợp đồng này thực hiện theo nội quy, thoả ước lao động (nếu có) và pháp luật lao động.\n4. Hợp đồng lập thành 2 bản có giá trị như nhau, mỗi bên giữ 1 bản, có hiệu lực từ ngày {{start_date}}."},
  {"id": "ky-ten", "body": "| Bên A | Bên B |\n| (Ký, ghi rõ họ tên, đóng dấu) | (Ký, ghi rõ họ tên) |\n| | |\n| {{company_rep}} | {{full_name}} |"}
]$doc$),
('COMMISSION', 'Phụ lục hoa hồng và thưởng doanh số', 30, $doc$[
  {"id": "ten", "align": "center", "title": "PHỤ LỤC HOA HỒNG VÀ THƯỞNG DOANH SỐ", "body": ""},
  {"id": "kem", "body": "Kèm hợp đồng lao động số {{parent_no}} ngày {{parent_date}}, áp dụng cho vị trí kinh doanh từ ngày {{start_date}}."},
  {"id": "muc-1", "title": "1. Hoa hồng tour", "body": "| Vai trò trong booking | Tỷ lệ trên lợi nhuận tour |\n| Sales chính, làm một mình | {{rate_solo}}% |\n| Sales chính, có sales hỗ trợ | {{rate_main}}% |\n| Sales hỗ trợ | {{rate_support}}% |\n1. Lợi nhuận tour = tiền tour thu của khách quy ra VND thực nhận − toàn bộ chi phí của tour ghi trên hệ thống.\n2. Hoa hồng được trả khi tour đã hoàn tất, trong kỳ lương ngày {{pay_day}} của tháng sau. Mỗi booking trả một lần.\n3. Nếu số liệu tour thay đổi sau khi đã trả, phần chênh lệch được bù trừ vào kỳ lương sau.\n4. Booking huỷ không tính hoa hồng."},
  {"id": "muc-2", "title": "2. Thưởng doanh số (KPI)", "body": "1. Doanh số tháng = giá bán land tour của các booking chốt trong tháng mà Bên B là sales chính, không gồm vé máy bay và phí thanh toán.\n2. Mức thưởng theo bảng KPI Công ty công bố, trả vào kỳ lương của tháng chốt booking.\n3. Booking huỷ trước khi trả thưởng thì trừ khỏi doanh số. Thưởng đã trả không thu lại."},
  {"id": "muc-3", "title": "3. Khi chuyển giao hoặc nghỉ việc", "body": "1. Booking chuyển sang sales khác trước khi tour hoàn tất: hoa hồng thuộc về người nhận, trừ khi Công ty có thoả thuận khác bằng văn bản.\n2. Tour Bên B đã chốt nhưng hoàn tất sau ngày nghỉ việc: hoa hồng trả bằng {{leaver_pct}}% mức ở mục 1, vào kỳ lương của tháng tour hoàn tất."},
  {"id": "muc-4", "title": "4. Áp dụng", "body": "Phụ lục là một phần của hợp đồng lao động, lập thành 2 bản, mỗi bên giữ 1 bản. Thay đổi tỷ lệ phải lập phụ lục mới và không áp dụng cho booking đã chốt trước đó."},
  {"id": "ky-ten", "body": "| Bên A | Bên B |\n| (Ký, ghi rõ họ tên, đóng dấu) | (Ký, ghi rõ họ tên) |\n| | |\n| {{company_rep}} | {{full_name}} |"}
]$doc$),
('OTHER', 'Phụ lục thay đổi hợp đồng', 40, $doc$[
  {"id": "quoc-hieu", "align": "center", "body": "**CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM**\n**Độc lập – Tự do – Hạnh phúc**\nSố: {{contract_no}}"},
  {"id": "ngay-ky", "align": "right", "body": "{{sign_place}}, {{sign_date}}"},
  {"id": "ten", "align": "center", "title": "PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG", "body": ""},
  {"id": "kem", "body": "Căn cứ hợp đồng lao động số {{parent_no}} ngày {{parent_date}} giữa {{company_name}} (Bên A) và {{full_name}} (Bên B), hai bên thoả thuận thay đổi như sau."},
  {"id": "muc-1", "title": "1. Nội dung thay đổi", "body": "Áp dụng từ ngày {{start_date}}:\n1. Chức danh: {{title}}. Bộ phận: {{department}}.\n2. Mức lương theo chức danh: {{base_salary}} đồng/tháng.\n3. Mức lương làm căn cứ đóng bảo hiểm: {{insurance_base}} đồng/tháng.\n4. Phụ cấp cố định: {{allowance}}."},
  {"id": "muc-2", "title": "2. Áp dụng", "body": "Các nội dung khác của hợp đồng giữ nguyên. Phụ lục là một phần của hợp đồng lao động, lập thành 2 bản, mỗi bên giữ 1 bản."},
  {"id": "ky-ten", "body": "| Bên A | Bên B |\n| (Ký, ghi rõ họ tên, đóng dấu) | (Ký, ghi rõ họ tên) |\n| | |\n| {{company_rep}} | {{full_name}} |"}
]$doc$)
) AS v(k, n, s, x) WHERE NOT EXISTS (SELECT 1 FROM "app"."hr_contract_template");
