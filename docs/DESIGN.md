# EmoAsia System — Thiết kế & Kiến trúc (v0.8)

Mục tiêu: thay bộ Google Sheets trong Drive bằng một webapp nội bộ, giữ đúng quy trình và công thức
đang dùng, nhưng dữ liệu chỉ nằm ở một chỗ, có phân quyền và có lịch sử thay đổi.

## 0. Các quyết định đã chốt

| # | Quyết định |
|---|---|
| D1 | Đăng nhập bằng **Google Workspace** *hoặc* **email + mật khẩu** (cho người không dùng Workspace) |
| D2 | Kiến trúc **cách A**: Next.js (giao diện + server trong 1 codebase) + **Supabase** làm PostgreSQL & lưu file. Trình duyệt không truy cập DB trực tiếp |
| D3 | Hosting **Vercel + Supabase**, cùng vùng **Singapore**. Supabase Free khi phát triển, **Pro** khi chạy thật |
| D4 | **Bỏ cột "phát sinh"** — đã kiểm tra ≈1.700 booking, cột Ngày/Số tiền phát sinh hoàn toàn trống |
| D5 | **Doanh thu KPI** tính theo **tháng chốt booking**; **hoa hồng** tính theo **tháng tour kết thúc** |
| D6 | **Bảng tính giá & chương trình** giữ trên Drive, app lưu **URL**. **Chi phí** lấy từ **Phiếu điều tour** trong app |
| D7 | Import cả **[OLD] Manage Requests** (dữ liệu 2025) |
| D8 | **Không dùng `code` làm khoá quan hệ.** Mọi bảng có `id` (UUID) riêng; khoá ngoại luôn trỏ `id`. `code` chỉ là thuộc tính hiển thị, đổi được, mỗi lần đổi đều ghi lịch sử |
| D9 | **Giá vốn vé máy bay** do điều hành nhập trong Phiếu điều tour như một dịch vụ (loại *Vé máy bay / tàu*) |
| D10 | **Không có tỷ lệ cọc chuẩn.** Mỗi booking nhập số tiền khách đã cọc / đã trả thực tế (bảng `payment`) |
| D11 | **LN & hoa hồng luôn tính theo chi phí đang có trong Phiếu điều tour**, không dùng số dự kiến thay thế. Margin cao bất thường chính là tín hiệu chi phí chưa nhập đủ. Thêm **trạng thái điều hành** để biết ops đã điều xong chưa |
| D12 | **Bỏ prototype riêng, làm thẳng frontend thật** bằng **shadcn/ui**, chạy trên **dữ liệu giả** trước (FE-first), team góp ý trên bản deploy thử rồi mới nối Supabase (mục 9a) |
| D13 | **Báo giá (tính giá) và Chương trình tour** nằm trong phạm vi, làm **sau MVP** (giai đoạn 6–8). Mô hình dữ liệu MVP thiết kế sẵn để nối vào, không phải làm lại |
| D14 | Thêm vai trò **Sales Manager**: duy nhất được quản lý danh mục sản phẩm, giá, mẫu tour, khối điều khoản |
| D15 | Chương trình gửi khách: **tiếng Anh** (thiết kế sẵn để thêm ngôn ngữ), **bố cục mới** (mục 6.1), gửi bằng **link web** hoặc **PDF** |
| D16 | (12/2026) Thêm vai trò **Ops Manager** (`OPS_MANAGER`): tạm thời cùng quyền với Quản lý (kể cả được gán làm điều hành phụ trách, nhân sự, cài đặt); sẽ thu hẹp khi chốt phạm vi |
| D17 | (12/2026) **Team** của người dùng (nhiều team / người: IT, Accounting, Sales, Ops, Marketing; `app_user.teams`). Team chỉ để **phân nhóm, không cấp quyền** — quyền chỉ theo Vai trò (sửa 12/2026). Team dùng cho "ai thuộc ban nào": dropdown chọn sales (team Sales) / điều hành (team Ops), báo cáo theo sales, người nhận tin (điều hành, quyết toán → team Kế toán); người trong dropdown phải thuộc team **và** vai trò làm được việc đó. Team **Ops** = có trong danh sách chọn điều hành phụ trách / nhận tin khi chưa phân công, với điều kiện vai trò có quyền `ops.edit`. **Gửi điều hành bắt buộc chọn 1 người team Ops**; người được gán (khi gửi hoặc khi đổi người phụ trách) nhận thông báo `OPS_ASSIGNED` |
| D18 | (12/2026, tách 12/2026) **Request và booking là 2 trang riêng**: request `/requests/<id>` là hồ sơ lead — Tổng quan · `/quotes` Chương trình & báo giá (toàn bộ lịch sử chào giá, trang soạn `…/quotes/<rv>`) · `/follow-up` · `/chat` · `/docs`; **sau khi chốt vẫn mở được, vẫn sửa được** (có dải "Đã chốt thành booking … → Mở booking", không tự chuyển). Booking `/bookings/<id>` chỉ có nghiệp vụ sau chốt, gom nhóm (nhóm nhiều trang có hàng mục con): Tổng quan (gồm **Nguồn gốc** → request gốc, bản chốt RVn, và **Tài liệu** của booking) · **Chương trình** `/quotes` (bản đã chốt + bản sửa sau chốt — tạo / sửa chương trình sau chốt chỉ ở đây; trang soạn `/bookings/<id>/quotes/<rv>`) · **Khách & phòng** (`/travellers`, `/rooming`) · **Điều hành** (`/services` Yêu cầu dịch vụ; sau khi gửi mở thẳng `/ops` Phiếu điều tour) · **Tài chính** (`/payments` gồm invoice, trang soạn `/invoices/<id>`; Quyết toán cũ đã gỡ 12/2026) · Chat (Pancake, cả 2 trang). Thanh chuyến đi có link sang phía bên kia (Request gốc ↔ Booking). **Nhật ký tách riêng**: request = trước khi chốt (+ mốc "Chốt thành booking"), booking = từ lúc chốt (gồm báo giá tạo / gửi sau mốc chốt). `requestUrl` = nơi đang làm việc (đã chốt → booking, trừ follow-up / tài liệu), `leadUrl` = luôn là hồ sơ request; `/bookings/<id>/follow-up` → request, `/bookings/<id>/docs` → Tổng quan. Booking cũ không có request: Thanh toán / Tài liệu là trang riêng, không có Chương trình / Chat. Không gộp bảng request / booking |
| D20 | (12/2026) **Phối hợp sales ↔ điều hành** (điều hành không liên hệ khách — sales là cầu nối): tab **Danh sách khách** `/bookings/<id>/travellers` (danh sách đoàn + chuyến bay / visa / ăn uống) và **Rooming** có ngay khi chốt, sales / quản lý / điều hành cùng sửa. Sau khi gửi điều hành: chỉ **code + ngày chốt** khoá với sales (quản lý sửa; điều hành đổi code ở Phiếu điều tour); **giá bán** (chủ app mở 26/12/2026: Sửa booking, cập nhật theo RV, Dùng làm revision chính), ngày, số khách, liên hệ, danh sách khách sales vẫn sửa và **điều hành phụ trách được báo** (thông báo danh sách khách gom trong 30 phút). Huỷ / khôi phục booking, chương trình mới gửi / được xác nhận sau khi chốt, sales ghi Operation notes → báo điều hành. NCC hết chỗ / chờ chỗ, đặt xong toàn bộ dịch vụ, Điều xong → báo sales; mở lại phiếu → báo Quản lý. **Xác nhận cuối** do sales gửi và đánh dấu. "Gửi điều hành" hiện danh sách bàn giao (cọc, dịch vụ / chương trình, khách, chuyến bay) — chỉ cảnh báo. Phiếu điều tour hiện **Chương trình đã chốt** theo ngày (báo giá giá tay không sinh dòng dịch vụ). Dùng lại loại thông báo có sẵn (`BOOKING_CHANGED`, `SUPPLIER_REPLY`). **Thông tin giao điều hành theo Booking Form trên sheet** (db/0114): **chuyến bay có cấu trúc** `app.booking_flight` (Đến VN / Rời VN / Nội địa, mã chuyến chuẩn hoá, sân bay IATA, ngày giờ địa phương như trên vé, khách trên chuyến — rỗng = cả đoàn, ai đặt vé, PNR; sai dạng → chặn lưu, lệch ngày tour / khách chưa có chuyến → chỉ cảnh báo; `src/lib/domain/flights.ts`) dùng cho checklist, Hôm nay (đón / tiễn bay hôm nay + ngày mai cho điều hành), Bảng điều hành, phiếu guide, voucher; ô chữ cũ thành *ghi chú chuyến bay*. **Visa từng khách** `traveller.visa_status`. **Lưu ý khác** sales sửa. Tab **Yêu cầu dịch vụ** `/bookings/<id>/services`: sales ghi cần đặt gì (dòng `ops_service` PENDING: loại, vùng, ngày / check-in-out, **số lượng tính sẵn** — khách sạn = số phòng × số đêm, tour ghép / vé = số khách (mặc định số khách booking), xe = số xe, guide = số ngày (`requestQuantity`) — hạng phòng / loại xe, ghi chú); ở Phiếu điều tour, *Chọn từ danh mục* không xoá chữ sales (nội dung cũ chuyển vào ghi chú, giữ chi tiết + số lượng), điều hành điền NCC / giá / tình trạng; sales chỉ sửa / bỏ dòng chưa gửi NCC, chưa trả tiền NCC (`serviceRequestLock`) |
| D21 | (12/2026) **Tour / chương trình mẫu** (tour product, `/tours`, bật cùng `features.quotes`) là entity độc lập: lịch trình theo ngày, Includes / Excludes, dịch vụ danh mục (tuỳ chọn, số lượng tự tính). Ô **Ref package** của request chọn tour (`request.tour_product_id`, vẫn giữ chữ tự do cho dữ liệu cũ); báo giá đầu tiên chép (snapshot) từ tour (`quote.source_tour_product_id`). Tour ½ ngày / 1 ngày chèn vào 1 ngày của báo giá. Sales trở lên sửa; mọi vai trò trừ Marketing xem. Không import tab "SẢN PHẨM" của sheet — tạo tay hoặc "Lưu thành tour mẫu" từ báo giá |
| D23 | (12/2026) **Chương trình thuộc về booking, độc lập với request**: `quote` có đúng 1 chủ — request (lịch sử chào giá) **hoặc** booking (`quote.booking_id`, db/0141; số RV đánh theo từng chủ). Lúc chốt, bản được chọn ở request được **chép** thành chương trình của booking (giữ số RV, trạng thái, xác nhận của khách; link khách vẫn của bản gốc) — chỉ là điền sẵn; sau đó chương trình, giá bán, dịch vụ, invoice của booking sửa riêng, request giữ nguyên lịch sử (báo giá của request đã chốt chỉ xem). Booking tạo tay / import (kể cả không có request) soạn chương trình ngay trong booking. `booking.accepted_quote_id` = **bản chính** (lịch trình điều hành làm theo: phiếu điều tour, phiếu guide, voucher, checklist bàn giao); nút **Đặt làm bản chính** khoá bản đó, báo điều hành, **không tự đổi giá / dịch vụ** — chỉ khi tick: cập nhật giá bán (cần quyền sửa giá) / thêm dịch vụ vào phiếu điều tour (chỉ khi phiếu đang trống). Gửi khách / khách xác nhận bản của booking → báo sales + điều hành, không đụng follow-up của request. Chương trình làm ngoài app: đánh dấu link Tài liệu là chương trình chính (`booking.program_doc_id`) |
| D24 | (12/2026, mockup duyệt 14/12) **Itinerary & Pricing + Booking form dạng bản chụp có phiên bản**: tab "Chương trình" của request / booking đổi thành **Itinerary & Pricing** — chọn revision, 2 tab cấp 1 *Itinerary* (builder hoặc link ngoài) / *Pricing* (từ danh mục: Theo ngày · Bảng tick, hoặc tính tay). Bỏ "chương trình chính" (`booking.program_doc_id`) — chỉ còn **revision chính**. **Booking form** = bản chụp dịch vụ từ revision chính lúc chốt, **không có giá**, sales sửa không kéo theo Pricing; "Gửi điều hành" / "Gửi cập nhật" tạo bản v1, v2… — điều hành chỉ làm theo bản đã gửi; dòng đã đặt NCC bị đổi / bỏ → **Cần đổi / Cần huỷ** ở Phiếu điều tour. Chi tiết + kế hoạch: mục "D24" cuối file |
| D25 | (12/2026) **Giao diện gọn, ít nút**: nền trắng ngà, chữ gần đen, 1 màu nhấn (teal) chỉ cho nút chính / link; trạng thái = chấm màu + chữ (không badge nền); mỗi màn **1 nút chính**, thao tác hiếm vào menu "···"; việc lặp lại app tự làm (tự lưu, tự điền); không emoji, không viền màu bên trái thẻ, không lồng thẻ trong thẻ; giữ shadcn/ui, chỉ đổi token + component dùng chung. Chi tiết: mục "D25" cuối file |
| D26 | (12/2026, mockup 14/12) **Phạm vi release + luồng tiền có người xác nhận**: release chỉ gồm **Leads · Requests · Bookings** (mọi vai trò) + **Thu chi** (Kế toán, Quản lý). Chi NCC / tạm ứng guide: điều hành lập **đề nghị thanh toán** ở Phiếu điều tour → kế toán **Đã lập lệnh** (lệnh ngân hàng) → Quản lý duyệt **trên ngân hàng** → kế toán **Đã chi** (lúc này mới ghi `fin_txn`). Tiền khách: sales ghi → kế toán **xác nhận tiền về**; kế toán ghi thì tính luôn. Chi tiết: mục "D26" cuối file |

---

## 1. Hiện trạng (đọc từ Drive)

### 1.1 Folder vận hành
| Nhóm | File / tab | Vai trò |
|---|---|---|
| **Manager** | `Manage Requests` (All Requests ≈6.000 dòng, Follow up 2026, 1 tab/sales), `[OLD] Manage Requests` | Toàn bộ lead |
| | `Manage Bookings` (Dashboard, All Bookings ≈1.700, Commission Rate, 1 tab/sales) | Doanh thu, LN, hoa hồng |
| | `Manage Tour Operation` (lịch tour theo ngày), `Manage Users`, `Manage Notes`, `Manage Tasks` | |
| **Sales** | `sales_1…9`, `sales_ani`, các file sales riêng theo người, file Marketing | Dashboard KPI, KPI & Bonus, List Requests, List Follow up (FL1–FL10), List Bookings, Guideline |
| **Tour Operation** | `LIST OF BOOKINGS` + ~90 file tour `DDMMYY-Sx-NAME-xD-yP` | "Phiếu điều tour" copy từ `Tour_code_01_template` (Operation + Name list) |

### 1.2 Folder bảng tính & chương trình (mỗi sales → năm → tháng → folder code tour)
| Loại file | Nội dung thực tế |
|---|---|
| **Bảng tính giá** (copy từ `Bảng tính giá template - Updated in Aug`) | Danh mục dịch vụ có ô tick: Vận chuyển/Tour ghép (miền Bắc, Trung, Nam, Phú Quốc), Khách sạn (số đêm × giá, single supplement), Hướng dẫn viên, Bữa ăn, Vé thắng cảnh, Nước, Bảo hiểm, eVisa, Tips, Phụ thu; Vé máy bay nội địa/quốc tế; Tour Cam/Lào/Thái. Markup: land **15%**, vé MB **8%**, tour nước ngoài **10%**; ra giá/người VND & USD, deposit **20%** land + 100% vé |
| **Chương trình** (Google Docs / .docx) | Thông tin khách, Brief itinerary, Detailed itinerary theo ngày (khách sạn, chuyến bay), Giá USD/người, Accommodation, Inclusion/Exclusion, Children/Booking/Cancellation policy. Revision đặt tên `RV1`, `RV2`… |
| **Invoice** (Google Sheets) | Mỗi revision 1 tab (`RV6`, `RV7`, `30/11 RV7`): dịch vụ, số pax, đơn giá USD, tổng, deposit, balance |
| **Tariff / HIGH SEASON …** | Bảng giá sản phẩm chuẩn theo tuyến |

### 1.3 Vấn đề nhận thấy
1. **Dữ liệu lặp ở nhiều nơi, nối với nhau bằng code** (QUERY / tên file) → đổi code là đứt liên kết. Ví dụ Dashboard điều hành `061126-S2-CINDY` ≠ file `041126-S2-CINDY`; code sai định dạng `240127-FELIX-S5`, `111126-S3 ANNA`, `NA02/0427-S4-RITA`, `NA0427-S7-ANNIE-6/7D-7P`.
2. **Không phân quyền thật**: `Manage Users` lưu mật khẩu dạng chữ thường.
3. **Tiền ghi dạng chữ** ("457 USD/ Jul 31 - tkhoan cty"), ngày thành số serial (`46217`).
4. **Tỷ lệ cọc không thống nhất**: Guideline 30%, bảng tính giá 20%, invoice mẫu 15%.
5. **Chương trình copy sửa tay dễ sai**: một file chương trình 7 ngày ghi "Dec 24–30" ở đầu nhưng chi tiết lại "7th–14th May" và có "Day 8".
6. Follow-up giới hạn 10 cột; công thức ARRAYFORMULA phụ thuộc `TODAY()`; không có lịch sử sửa.

---

## 2. Phạm vi

**Có:** Request + follow-up · Booking + thanh toán · Phiếu điều tour (đoàn, KS, xe, guide, tour ghép, vé, chi phí NCC) · Dashboard Sales / Quản lý / Điều hành · Hoa hồng & KPI · Task · Ghi chú · Import dữ liệu cũ · Export Excel.

**Sau MVP (D13):** Danh mục sản phẩm & bảng giá theo thời kỳ · Báo giá (thay bảng tính giá) · Mẫu tour & soạn chương trình · Xuất PDF chương trình & invoice · Báo giá chốt → tự tạo Phiếu điều tour. Trong MVP vẫn dùng file Drive, app lưu link theo từng revision.

**Chưa làm:** gửi email/Zalo cho khách, form lead tự động từ website/FB Ads.

---

## 3. Vai trò & phân quyền

| Quyền | Admin / Quản lý | Sales Manager | Sales | Điều hành (OM) | Marketing |
|---|---|---|---|---|---|
| Tạo request & chia sales | ✅ | ✅ | ✅ (của mình) | – | ✅ |
| Xem request | Tất cả | Tất cả | Của mình | – | Tất cả (không xem tiền) |
| Tạo / sửa booking | ✅ | Tất cả | Của mình; khoá code & ngày chốt sau khi gửi điều hành (giá bán, ngày, số khách… vẫn sửa, điều hành được báo — D20) | Xem mọi booking, **chỉ sửa booking mình phụ trách** (12/2026; không xem request); đổi code booking mình phụ trách | – |
| Phiếu điều tour (chi phí NCC) | ✅ | Xem | Xem; danh sách đoàn, chuyến bay / visa, Operation notes, đánh dấu xác nhận cuối | ✅ toàn quyền với booking mình phụ trách (trừ xác nhận cuối) | – |
| Xem LN / hoa hồng | Tất cả | Cả team sales | Của mình | – | – |
| Báo giá & chương trình *(sau MVP)* | ✅ | Tất cả; **duyệt** báo giá dưới mức LN tối thiểu | Của mình | Xem báo giá đã chốt | – |
| **Danh mục sản phẩm, giá, mẫu tour, khối điều khoản** *(sau MVP)* | Xem | ✅ **duy nhất được sửa** | Xem | Xem | – |
| Dashboard công ty, hoa hồng, cài đặt | ✅ | Dashboard & KPI team sales | – | Lịch tour | Nguồn lead |

**Ops Manager** (12/2026): ngang cấp Sales Manager, nhánh điều hành, quản lý role Ops — xem + điều hành **mọi** booking, phân công điều hành phụ trách, sửa nhà cung cấp; xem mọi request (không sửa, không chia sales, không liên hệ khách); xem lợi nhuận / tài chính booking (như Sales Manager); duyệt đơn nghỉ phòng Điều hành. Không có: sửa phần bán, ghi thu, duyệt quyết toán, danh mục & giá, cài đặt, hoa hồng, dashboard công ty.

**Đăng nhập (D1)** — 2 cách, cùng một tài khoản `app_user`:

| | Google Workspace | Email + mật khẩu |
|---|---|---|
| Dùng cho | Nhân viên có email @emoasiatravel.com | Người không dùng Workspace (sales8/sales9 @gmail.com, cộng tác viên, đối tác) |
| Tạo tài khoản | Admin tạo user với email + vai trò; lần đầu bấm "Đăng nhập bằng Google" | Admin tạo user + mật khẩu tạm; **bắt buộc đổi mật khẩu** lần đầu |
| Mật khẩu | Google quản lý | Lưu **băm** (argon2/bcrypt), không bao giờ lưu dạng chữ; tối thiểu 10 ký tự |
| Quên mật khẩu | Google | Link đặt lại qua email (hết hạn 30 phút); hoặc admin đặt lại |
| Bảo vệ | 2FA của Google | Tạm khoá 15 phút sau 5 lần sai, đếm theo email + nơi đăng nhập (kèm mức cao hơn cho cả IP và cả email, `app.rate_limit`), Quản trị được báo; câu trả lời như nhau với mọi email; giai đoạn sau thêm 2FA (TOTP) |

- Admin chọn cho từng user cách đăng nhập được phép (Google / mật khẩu / cả hai).
- Chỉ email có trong bảng `app_user` và đang *active* mới vào được; email lạ bị từ chối dù cùng domain.
- Nghỉ việc: bỏ tick *active* → mọi phiên đăng nhập của người đó hết hiệu lực ngay (kiểm tra mỗi request).
- **Thiết bị (12/2026):** phiên sống 14 ngày, 7 ngày không mở app thì hết hạn (`session.last_seen_at`). Menu avatar › *Mật khẩu & thiết bị* (`/account`): xem, đăng xuất từng thiết bị. Quản trị › Người dùng › nút chìa khoá: mật khẩu tạm hoặc *Đăng xuất mọi thiết bị*; cả hai ngắt luôn kết nối AI.
- **Nhật ký (12/2026):** Quản trị › Nhật ký (`/admin/log`, `src/lib/domain/audit-log.ts`): đăng nhập, tài khoản & quyền, đăng nhập thay, cài đặt, xuất / nhập dữ liệu, ngân hàng NCC, link công khai, AI. Lương không đưa vào đây. Việc nhạy cảm mới: ghi `audit()` rồi thêm câu chữ ở file đó.
- **Đăng nhập thay (12/2026):** Quản trị bấm "Đăng nhập thay" ở Quản trị › Người dùng để vào app với đúng quyền của người dùng, không cần mật khẩu (kể cả tài khoản chỉ dùng Google). Không áp dụng cho Quản trị khác; phiên hết hạn sau 1 giờ (`app.session.impersonator_id`, phiên gốc của quản trị giữ trong cookie riêng); luôn có thanh cảnh báo + nút Thoát; không đổi được mật khẩu / người dùng / cài đặt trong lúc đăng nhập thay. Người dùng không nhận thông báo; audit_log ghi bắt đầu / kết thúc / từng server action (kèm id quản trị), các bản ghi audit khác thêm `impersonatedBy`; xem ở Quản trị › Nhật ký, loại Đăng nhập thay.
- **Email theo vị trí đổi người giữ** (`sales4@` giao cho người kế tiếp, 12/2026): mỗi người một tài khoản app; email và mã sales chỉ là "ghế". Quản trị › Người dùng › *Đổi người giữ email* (`src/app/actions/account-handover.ts`): khoá tài khoản cũ, đổi mã thành `sales_4_Ten` + email `…@emoasiatravel.invalid`, tạo tài khoản mới nhận email + mã; tuỳ chọn giao request đang mở và ghép lại nhân viên Pancake. Booking giữ sales chính cũ (hoa hồng). **Làm trong app trước, rồi mới giao mật khẩu Google** — app nhận người bằng email nên không tự biết email đã đổi chủ. Không sửa tên tài khoản cũ thành người mới.
- Ghi log đăng nhập (thời điểm, cách đăng nhập, IP) vào `audit_log`.
- Phân quyền kiểm tra ở **server** cho mọi truy vấn; Supabase bật RLS "deny all" cho client làm lớp bảo vệ thứ hai.

---

## 4. Mô hình dữ liệu

### 4.1 Nguyên tắc định danh (D8)
- Khoá chính: `id UUID` cho **mọi** bảng. Khoá ngoại: luôn `…_id UUID`.
- `code` là cột văn bản trên `request` và `booking`: hiển thị, tìm kiếm, đặt tên file. Đổi được; booking giữ **unique khi đang hoạt động** để tránh trùng nhầm.
- Mỗi lần đổi `code` → ghi `audit_log` (cũ → mới), tìm kiếm theo code cũ vẫn ra.
- URL trong app dùng `id` (`/bookings/3f2a…`), không dùng code.
- Import: map code → id **một lần** lúc chuyển dữ liệu; sau đó không còn phụ thuộc code.

### 4.2 Sơ đồ

```mermaid
erDiagram
  app_user ||--o{ request : "phụ trách"
  app_user ||--o{ booking : "sales chính"
  app_user ||--o{ booking : "sales hỗ trợ"
  request ||--o{ follow_up : có
  request |o--o| booking : "chuyển thành"
  request ||--o{ document_link : "báo giá RVx"
  booking ||--o{ document_link : "chương trình, bảng giá, invoice"
  booking ||--o{ payment : "khách trả"
  booking ||--o{ traveller : "danh sách đoàn"
  booking ||--o{ ops_service : "dịch vụ điều hành"
  supplier ||--o{ ops_service : "cung cấp"
  ops_service ||--o{ supplier_payment : "trả NCC"
  booking ||--o{ booking_note : "ghi chú"
  booking ||--o{ ops_log : "operation notes"
  app_user ||--o{ audit_log : "ai sửa"
```

### 4.3 Bảng chính
| Bảng | Trường (map từ sheet) |
|---|---|
| **app_user** | id, email, tên, vai trò, cách đăng nhập được phép, password_hash (nếu có), bắt buộc đổi mật khẩu, số lần sai / khoá đến, mã sales (`sales_5`), ký hiệu code (`S5`, `AN`), tỷ lệ hoa hồng solo / cặp-chính / cặp-phụ + tỷ lệ cũ theo ngày tour kết thúc (`rate_history`), KPI tháng, active |
| **request** | id, code, sales_id, tên khách, email, phone, ref package, ngày đi (chữ tự do + ngày cụ thể nếu có), loại khách, ngày nhận, số khách, số ngày, hạng sao, notes khách, notes lead, nguồn, ad-id, trực page, ngày gửi báo giá, trạng thái, ngày follow-up tiếp theo, lý do không chốt, `legacy_source` (OLD/2026) |
| **follow_up** | id, request_id, ngày, feedback, người thực hiện (không giới hạn số lần) |
| **document_link** | id, request_id / booking_id, loại (Bảng tính giá / Chương trình / Invoice / Folder / Khác), nhãn revision (`RV1`), URL, giá báo (USD/người, tuỳ chọn), ngày tạo |
| **booking** | id, code, request_id, sales_id, support_sales_id, khách, phone, email, quốc tịch, người lớn, trẻ em, ngày chốt, ngày đến, ngày đi, trạng thái, Land tour VN, Land tour nước ngoài, Vé máy bay (giá bán), ghi chú; phần điều hành: **trạng thái điều hành** (xem 5.3), người & thời điểm xác nhận điều xong, trạng thái BKK, cut-off date, VAT, chế độ ăn, visa, lưu ý khác, `sent_to_ops_at` (mốc khoá code & giá) |
| **payment** | id, booking_id, ngày, số tiền VND, ngoại tệ + số tiền gốc + tỷ giá (nếu trả USD), phương thức (Wise, 9pay, Western Union, Bank Transfer cty / cá nhân…), loại (cọc / còn lại / hoàn tiền), file bank slip |
| **traveller** | id, booking_id, tên, giới tính, ngày sinh, hộ chiếu, quốc tịch, ngày cấp/hết hạn, ghi chú (tour leader, sinh nhật…) |
| **ops_service** | id, booking_id, supplier_id, loại (Khách sạn/tàu ngủ đêm · Xe riêng · Guide · Tour ghép · **Vé máy bay/tàu (giá vốn)** · Vé thắng cảnh · Khác), ngày / check-in / check-out, vùng, nội dung, SL + hạng phòng / loại xe, tình trạng (Pending/Đã đặt/Huỷ), code booking NCC, liên hệ lái xe/guide, đơn giá, số lượng, thành tiền, VAT |
| **supplier_payment** | id, ops_service_id, ngày, số tiền, thông tin CK, trạng thái |
| **supplier** | id, tên, loại, vùng, liên hệ, tài khoản ngân hàng — danh bạ dùng lại |
| **notification** | Thông báo trong app cho từng người (hiện có loại MENTION khi bị @nhắc tên trong internal note): người gây ra, note, chuyến đi, thời điểm, đã đọc lúc nào |
| **internal_note** | Trao đổi nội bộ dạng chat trên request / booking: người gửi, thời điểm, nội dung. **Không sửa, không xoá** (trigger ở DB). Note của request hiện tiếp ở booking (cùng chuyến đi). Thay cho "Note From Manager" |
| **ops_log** | Operation notes theo ngày (điều hành) |
| **task** | id, parent_id, tiêu đề, nhóm, ưu tiên, người phụ trách, hạn, trạng thái |
| **kpi_tier, setting** | 14 bậc thưởng KPI; tỷ giá, biên LN tối thiểu, ngưỡng cảnh báo margin cao |
| **audit_log** | id, user_id, bảng, record_id, trường, cũ → mới, thời điểm |

Tiền lưu `numeric(14,2)` VND; ngày lưu `date` (không giờ) để tránh lệch múi giờ.

### 4.4 Mở rộng sau MVP: Báo giá & Chương trình (D13)

```mermaid
erDiagram
  product_category ||--o{ product : gồm
  product ||--o{ product_price : "giá theo thời kỳ"
  supplier ||--o{ product : "cung cấp"
  tour_template ||--o{ template_day : gồm
  template_day }o--o{ product : "dịch vụ mặc định"
  request ||--o{ quote : "RV1, RV2…"
  quote ||--o{ quote_day : "lịch trình"
  quote ||--o{ quote_line : "dịch vụ + giá"
  quote_line }o--o| product : "lấy từ danh mục"
  quote ||--o{ quote_block : "inclusion, policy…"
  booking |o--o| quote : "báo giá được chốt"
  quote_line ||--o| ops_service : "chuyển sang điều hành"
```

| Bảng | Trường chính |
|---|---|
| **product** | id, nhóm (Xe · Tour ghép · Khách sạn · Guide · Bữa ăn · Vé thắng cảnh · Nước · Bảo hiểm · eVisa · Tips · Phụ thu · Vé MB · Tour nước ngoài), vùng (Bắc/Trung/Nam/Phú Quốc/Cam/Lào/Thái), tên, **đơn vị tính** (xe/chuyến · khách · phòng/đêm · ngày · bữa · vé), loại xe/chỗ, km, NCC, ghi chú quy tắc (vd. Sapa chỉ xe ≤16 chỗ) |
| **product_price** | id, product_id, giá vốn, hiệu lực từ/đến, mùa (thường / cao điểm / Tết), cuối tuần |
| **tour_template** | id, tên tuyến (7D miền Bắc, 3D Pu Luông…), số ngày, mô tả, giá tham khảo |
| **template_day** | id, template_id, ngày thứ n, tiêu đề, mô tả tiếng Anh, bữa ăn, nơi ở, dịch vụ mặc định |
| **quote** | id, request_id, revision (RV1…), trạng thái (Nháp / Đã gửi / Khách chốt / Huỷ), ngày đến, người lớn, trẻ em, số phòng, % lợi nhuận land / vé MB / tour nước ngoài, tỷ giá, tổng vốn, tổng bán, giá/người VND & USD, phụ thu phòng đơn, **đã khoá** khi gửi khách |
| **quote_day** | id, quote_id, ngày thứ n, ngày thực (tự tính từ ngày đến), tiêu đề, mô tả, bữa ăn, nơi ở, chuyến bay |
| **quote_line** | id, quote_id, quote_day_id, product_id (tuỳ chọn), **snapshot** tên + đơn giá lúc báo, số lượng, số đêm/ngày, thành tiền vốn |
| **content_block** / **quote_block** | Đoạn dùng lại: Inclusion, Exclusion, chính sách trẻ em, booking process, cancellation, lưu ý chuẩn bị |

Móc nối đã chuẩn bị sẵn trong MVP:
- `booking.accepted_quote_id` (để trống trong MVP).
- `ops_service.product_id`, `ops_service.quote_line_id` (để trống trong MVP).
- `document_link` vẫn dùng cho file Drive cũ và PDF xuất từ app.

Quy tắc chính khi làm:
- Giá trong báo giá là **snapshot**: đổi giá danh mục không làm thay đổi báo giá đã gửi.
- Mức lợi nhuận mặc định: land 17% (B2C) / 15% (≥10 pax) / 12% (>20 pax), vé MB 8%, tour nước ngoài 10% — sửa được từng báo giá, cảnh báo khi thấp hơn chuẩn.
- Đổi ngày đến → toàn bộ ngày trong lịch trình tự cập nhật (tránh lỗi lệch ngày như ví dụ ở mục 1.3).
- Khách chốt → tạo booking (giá bán lấy từ báo giá) + tự sinh các dòng Phiếu điều tour từ `quote_line`; điều hành xác nhận NCC & giá thực. LN/hoa hồng vẫn theo chi phí Phiếu điều tour (D11); app hiển thị thêm **chênh lệch vốn báo giá ↔ vốn thực**.
- Chương trình gửi khách theo bố cục mới (mục 6.1) bằng link web hoặc PDF; invoice PDF theo mẫu Invoice.
- Nội dung mô tả lưu theo ngôn ngữ (`lang`, hiện chỉ `en`) để sau này thêm ngôn ngữ khác không phải đổi cấu trúc.
- Mỗi sản phẩm / điểm đến có **ảnh** (thư viện ảnh do Sales Manager quản lý) dùng cho chương trình.

---

## 5. Quy tắc nghiệp vụ

### 5.1 Code tour
```
{DDMMYY ngày đến | NA+MMYY nếu chưa rõ ngày}{S5|AN}{TÊN}      (từ 31/12/2026, viết liền)
vd: 081226S5ALICE, NA0227S2BELLA
Kiểu cũ vẫn hợp lệ: 081226-S5-ALICE-6D-7P
```
- Tên = từ đầu của tên khách, bỏ danh xưng / dấu. **Trùng code thì không cho lưu** (`codeTakenError`): so với mọi request và booking khác, trừ chuyến đã huỷ; người dùng gõ thêm (vd. họ). Code trùng có từ trước giữ nguyên, chỉ kiểm khi đổi code; import request vẫn chỉ cảnh báo.
- **Request không bắt buộc có code**: chưa rõ ngày đến thì app để trống (`autoTourCode`), sales cần (đặt tên thư mục Drive) thì tự gõ `NA0427S7…`.
- **Code `NA…` chỉ dùng cho request**: booking phải có ngày đến rõ trong code (`bookingCodeError`); form chốt booking tự đổi `NA…` sang code có ngày. Code đã có không tự đổi; code kiểu cũ do app sinh (chưa sửa tay) thành kiểu mới khi chốt booking hoặc chuyển sales (`isAutoTourCode`).
- App gợi ý code tự động; kiểm tra đúng định dạng khi lưu.
- Sửa tự do khi còn là request / booking chưa gửi điều hành. Sau `sent_to_ops_at` chỉ Quản lý/Điều hành đổi được (Guideline: "KHÔNG ĐỔI CODE SAU KHI ĐÃ gửi mail cho điều hành"). Vì liên kết dùng `id` nên đổi code không làm mất dữ liệu.
- Code tour là **nhãn nhận biết nhanh** cho sales / điều hành / NCC / guide — đổi được, nên **không** dùng làm mã cho khách, số chứng từ hay khoá tra cứu. Booking đang chạy không trùng code (không phân biệt hoa thường, unique index `booking_code_active_ci_key`); request kiểm ở server action.

### 5.1b Số booking (`booking.booking_no`, 12/2026)
```
EA{YY năm khởi hành}-{NNNN đếm lại mỗi năm}    vd: EA26-0142
```
- DB cấp **1 lần** khi tạo booking (trigger `booking_no_assign`, db/0137 — mọi đường: chốt từ request, tạo trực tiếp, import, dữ liệu mẫu), **không bao giờ đổi** (kể cả đổi ngày đi sang năm khác, huỷ). Request không có số riêng: phía request hiện số của booking đã nối.
- Dùng cho: khách (chương trình `/p` sau khi chốt, voucher, email / mẫu tin `{{booking_no}}`), **số invoice** `EA26-0142-INV1` (invoice tạo trước 12/2026 giữ số cũ), Thu chi (ô booking nhận số booking hoặc code), gắn chat, tìm nhanh, **khoá import** (`booking_no` ở BOOKINGS / PAYMENTS / COSTS).
- Tra chuỗi người dùng nhập: `findBookingByRef` / `findRequestByRef` (`src/lib/domain/code.ts`) — số booking trước, rồi code; code trùng → báo, không chọn bừa.

### 5.2 Tài chính booking
| Chỉ số | Công thức |
|---|---|
| Tổng giá bán | Land tour VN + Land tour nước ngoài + Vé máy bay |
| **Chi phí** (D6, D9, D11) | Σ thành tiền `ops_service` (không tính dịch vụ Huỷ) trong Phiếu điều tour, **gồm cả giá vốn vé máy bay**. Chưa nhập gì → chi phí = 0 |
| Lợi nhuận | Tổng giá bán + chênh tỷ giá của phần tiền khách đã về (`settings.profitRate`, mặc định theo VND thực nhận — 26/12/2026) + phí thanh toán đã thu − Chi phí (gồm phí ngân hàng). Chi tiết: `ACCOUNTING-BASIC.md` |
| Tỷ suất LN | LN / Tổng giá bán × 100 → cảnh báo **thấp** nếu < 17% (B2C), < 15% (≥10 pax), < 12% (>20 pax); cảnh báo **cao bất thường** nếu > ngưỡng cấu hình (mặc định 40%) khi booking *Đang điều*, hoặc tour đã kết thúc mà chưa *Điều xong* (booking chưa gửi điều hành thì chi phí = 0 là bình thường) |
| Đã thu / Còn phải thu (D10) | Σ payment khách đã trả (nhập theo số tiền thực tế) / Tổng giá bán − Đã thu |
| Còn giữ của khách | Đã thu − Vé máy bay (tour chưa kết thúc) |
| Chi phí còn phải chi NCC | Chi phí − Σ supplier_payment |

### 5.3 Hoa hồng (theo tháng tour kết thúc — D5)
- Sales chính: LN × (tỷ lệ **cặp-chính** nếu có sales hỗ trợ, ngược lại **solo**).
- Sales hỗ trợ: LN × tỷ lệ **cặp-phụ** của người hỗ trợ.
- Tháng nhận = tháng của **ngày đi**.
- Luôn tính theo LN hiện tại (chi phí đang có trong Phiếu điều tour) — không thay bằng số dự kiến (D11).
- Nhãn hiển thị:
  - **Tạm tính**: tour chưa kết thúc *hoặc* điều hành chưa xác nhận điều xong.
  - **Chốt**: tour đã kết thúc **và** trạng thái điều hành = *Điều xong*. Số tiền & tỷ lệ được lưu lại (snapshot) tại thời điểm chốt.
- Kế toán **Quyết toán tour** sau khi hoàn tất → chụp lại lãi và số tiền hoa hồng theo tiền thực về, giữ tỷ lệ lúc chốt; đã trả lương rồi thì phần chênh bù trừ kỳ sau.
- Sửa chi phí sau khi đã chốt → booking quay về *Tạm tính*, ghi audit log, báo Quản lý.
- Tỷ lệ hiện tại: sales_2…9 = 8% / 5% / 3%; sales_ani = 3%; sales_1 = 0%. Tỷ lệ theo **ngày tour kết thúc** (01/2027, trước đó theo ngày chốt booking): sửa ở một bảng chung *Hoa hồng & KPI › Tỷ lệ hoa hồng* (Quản trị), mỗi dòng một giai đoạn Từ ngày – Đến ngày, không được chồng ngày; ngày không có dòng nào thì không có hoa hồng (sales nghỉ việc: điền Đến ngày). Tour đã Hoàn tất giữ số đã chụp.

### 5.3b Trạng thái điều hành (D11)
| Trạng thái | Ý nghĩa | Ai chuyển |
|---|---|---|
| **Chưa nhận** | Sales chưa gửi điều hành | – |
| **Đang điều** | Sales đã gửi (khoá code); điều hành đang đặt dịch vụ, nhập chi phí | Sales bấm "Gửi điều hành" |
| **Điều xong** | Đã đặt & nhập **đủ** chi phí (KS, xe, guide, vé MB…) | Điều hành xác nhận (ghi người + thời điểm) |
| **Mở lại** | Có thay đổi dịch vụ/chi phí sau khi điều xong → quay về *Đang điều* | Điều hành / Quản lý |

Trạng thái BKK cũ ("Booked") và trạng thái từng dịch vụ (Pending / Đã đặt / Huỷ) vẫn giữ. Không cho xác nhận *Điều xong* nếu còn dịch vụ *Pending*.

Báo cáo hoa hồng và Dashboard Quản lý có cột **Trạng thái điều hành** và bộ lọc "margin cao + chưa điều xong" để biết booking nào cần điều chỉnh.

### 5.4 KPI & thưởng (theo tháng chốt booking — D5)
- Doanh thu KPI tháng M = Σ giá bán **land tour (VN + quốc tế)** các booking có **ngày chốt** thuộc M — **không tính vé máy bay**, trừ booking Cancelled.
- Bậc: < 120tr không đạt; 120–150tr: 200k; 150–200tr: 300k; … ; 900tr–1 tỷ: 7tr; > 1 tỷ: 1% doanh thu.
- Điều kiện nhận thưởng (khách completed, không major complaint, công nợ thu đủ, markup không âm, không phá giá) → Quản lý tick xác nhận trong báo cáo tháng.

### 5.5 Follow-up & nhắc việc
- Mỗi request có "ngày follow-up tiếp theo" → *Quá hạn / Hôm nay / Chưa đặt lịch* (thay cột "Follow-up Alert").
- Nhắc theo Guideline: chưa gửi báo giá sau 15 tiếng · tour còn 7 ngày chưa gửi email remind · booking sát ngày chưa đủ cọc · dịch vụ điều hành còn Pending khi tour sắp chạy.

---

## 6. Luồng & màn hình

```mermaid
flowchart LR
  MKT[Marketing nhập lead] --> R[Request: Mới]
  R -->|liên hệ 1–2h| C[Đã liên hệ]
  C -->|trong ngày ≤15h, lưu link bảng giá + chương trình RV1| Q[Đã gửi báo giá]
  Q --> F[Follow up FL1..n, RV2..]
  F -->|khách confirm| B[Booking: Pending]
  F -->|từ chối| L[Không chốt + lý do]
  B -->|nhận cọc| BR[Received]
  BR -->|gửi điều hành → khoá code| OP[Phiếu điều tour: đặt DV, nhập chi phí]
  OP -->|đủ chi phí → Điều xong| FC[Final confirmation]
  FC -->|tour kết thúc| D[Done → chốt LN, hoa hồng]
```

| Màn hình | Nội dung |
|---|---|
| **Dashboard Sales** | Tháng/năm: số request, booking chốt, tỷ lệ chốt, doanh thu KPI (theo ngày chốt) vs mức 120tr + bậc thưởng, hoa hồng tháng (theo ngày đi) ước tính / chốt, follow-up hôm nay & quá hạn. 12/2026: tất cả nằm ở Dashboard `/`, khối *của tôi* (ô Doanh thu KPI, Hoa hồng tháng); `/overview` không còn bản cho sales / điều hành |
| **Dashboard Quản lý** | Lọc tháng/năm/sales: booking, pax, doanh thu, vé MB, chi phí, LN, tỷ suất TB, đã thu, còn phải thu, còn phải chi NCC; số booking chưa điều xong & margin bất thường; bảng theo sales; biểu đồ 12 tháng; request theo nguồn & tỷ lệ chốt. 12/2026: Dashboard `/` = tháng này + việc cần xử lý, Tổng quan `/overview` = một tháng bất kỳ (so cùng kỳ), *Doanh thu theo tháng về* 5 tháng trước → 6 tháng tới, phễu, nguồn, theo sales |
| **Requests** | Bảng lọc + "Today's requests"; form nhanh; chi tiết có timeline follow-up, danh sách link báo giá theo revision, nút **Chuyển thành booking** |
| **Follow-up** (lọc trong Hôm nay, `/?k=follow_up`) | Quá hạn / hôm nay; bấm vào để ghi feedback + đặt lịch tiếp ở mục Follow-up của request |
| **Bookings** | Bảng có dòng tổng; chi tiết: tài chính, thanh toán, link tài liệu, hoa hồng, ghi chú |
| **Điều hành** | Danh sách tour theo trạng thái điều hành / BKK; **lịch tháng dạng Gantt**; **Phiếu điều tour** theo đúng các khối của template; in Rooming list / Phiếu điều tour PDF |
| **Hoa hồng & KPI** | Bảng tháng × sales, mỗi dòng có nhãn Tạm tính / Chốt và trạng thái điều hành; xác nhận điều kiện; xuất Excel cho kế toán |
| **Quản trị** (chỉ Quản trị) · **Thông số kinh doanh** (Quản trị + Quản lý) | Quản trị: người dùng & tỷ lệ, tính năng, tích hợp, import · Thông số kinh doanh (tab): giá & báo giá + quy tắc xe, công ty / invoice, danh mục chọn · bậc KPI sửa ở Hoa hồng & KPI |

Giao diện tiếng Việt, dùng tốt trên laptop và điện thoại.

### 6.1 Chương trình gửi khách — đề xuất bố cục mới *(sau MVP)*

Hiện tại: file Word dài, chữ dày, phần quan trọng (giá, khách sạn) nằm giữa và sau lịch trình, điều khoản & lưu ý chiếm nửa tài liệu, dễ sai ngày khi copy. Đề xuất: **một mẫu duy nhất** sinh từ dữ liệu báo giá, xuất ra **2 dạng cùng nội dung**:

| | Link web | PDF |
|---|---|---|
| Đường dẫn | `emoasia…/trip/{mã ngẫu nhiên}` — không đoán được, không index Google, có thể đặt hết hạn | `EmoAsia Travel - {Tên tour} - {Code} - RV{n}.pdf` |
| Ưu điểm | Mở đẹp trên điện thoại (khách chủ yếu xem qua WhatsApp/Messenger), luôn là bản mới nhất, **sales biết khách đã mở chưa** (gợi ý follow-up), nút tải PDF | Gửi email, in, lưu trữ |
| Revision | Link hiển thị revision hiện tại; bản cũ vẫn xem được kèm nhãn "Superseded" | Mỗi revision 1 file |
| Dữ liệu cá nhân | Chỉ tên khách, không có hộ chiếu/ngày sinh | Như link |

**Cấu trúc (thứ tự theo điều khách quan tâm nhất)**

1. **Cover** — ảnh lớn điểm đến chính, tên tour, "Prepared for Ms. Alice", ngày đi, số khách, code, logo EmoAsia, tên & WhatsApp sales.
2. **Trip at a glance** — bản đồ tuyến (Hanoi → Sapa → Ha Long → Hanoi), các con số nhanh (7 days · 6 nights · 3 destinations · 3★ hotels · private guide), 3–5 điểm nổi bật có ảnh nhỏ.
3. **Your price** — giá/người, có/không vé máy bay, trẻ em, phụ thu phòng đơn, **lịch thanh toán** (cọc bao nhiêu, hạn ngày nào; còn lại trả khi nào), hiệu lực báo giá. Đưa lên sớm thay vì cuối tài liệu.
4. **Day by day** — mỗi ngày 1 thẻ: "Day 3 · Sat 26 Dec", tiêu đề, chip tuyến (Hanoi → Sapa · 5h by limousine), mốc giờ dạng timeline, biểu tượng bữa ăn **B / L / D**, khách sạn đêm đó, chuyến bay (nếu có), ô *Good to know* cho lưu ý, 1 ảnh. Ngày tự sinh từ ngày đến → không lệch ngày.
5. **Where you'll stay** — bảng theo thành phố: số đêm, khách sạn, hạng phòng, ảnh, link website.
6. **Flights** — chặng, giờ, hành lý (nếu có).
7. **What's included / not included** — 2 cột có biểu tượng ✓ / ✕.
8. **Before you go** — chuẩn bị, sức khoẻ, tiền, văn hoá: rút gọn thành các thẻ ngắn (trên link: thu gọn/mở rộng).
9. **Policies** — trẻ em, booking process, huỷ tour, điều khoản: dạng phụ lục (PDF trang cuối; link: thu gọn).
10. **Next step** — nút **"Confirm this itinerary"** (báo cho sales qua app) và **"Chat on WhatsApp"**; thông tin công ty.

**Phong cách**
- Màu & logo theo nhận diện EmoAsia (lấy từ website/brand guide), 1 màu chủ đạo + 1 màu nhấn; nền sáng, nhiều khoảng trắng.
- Chữ: tiêu đề serif thanh lịch, nội dung sans-serif dễ đọc; cỡ chữ lớn trên điện thoại.
- Ảnh thật của điểm đến/khách sạn từ thư viện ảnh; biểu tượng thống nhất cho bữa ăn, xe, tàu, máy bay, khách sạn, guide.
- PDF khổ A4: header/footer có logo, code, số trang; mỗi ngày không bị cắt ngang trang.

**Kỹ thuật:** một template HTML/React → link web render trực tiếp; PDF in từ cùng template bằng headless Chromium, nên 2 dạng luôn giống nhau.

---

## 7. Kiến trúc kỹ thuật (cách A)

```mermaid
flowchart TB
  B[Trình duyệt / điện thoại] -->|HTTPS| V
  subgraph V["Vercel – Next.js (Singapore)"]
    UI[React Server Components + form]
    SA[Server Actions / Route Handlers]
    AUTH[Auth.js – Google + email/mật khẩu]
    RBAC[Kiểm tra quyền + lọc cột theo vai trò]
    DOM[lib/domain – code tour, tài chính, hoa hồng, KPI]
    AUD[Ghi audit_log]
  end
  subgraph S["Supabase (Singapore)"]
    DB[(PostgreSQL – RLS deny-all cho client)]
    ST[(Storage – bank slip, passport, private bucket)]
  end
  UI --> SA --> RBAC --> DB
  SA --> DOM
  SA --> AUD --> DB
  SA -->|signed URL| ST
  SA -.->|import 1 lần| G[Google Sheets API]
```

| Lớp | Lựa chọn | Ghi chú |
|---|---|---|
| Framework | Next.js 15 (App Router) + TypeScript | 1 codebase cả giao diện và server |
| Truy cập DB | Prisma ORM → Supabase Postgres (connection pooler) | Không gắn chặt vào Supabase, đổi nhà cung cấp chỉ cần đổi connection string |
| Đăng nhập | Tự triển khai (không dùng Auth.js): Google OAuth 2.0/OIDC (code + PKCE) và email/mật khẩu (scrypt); chỉ email có trong `app_user`; phiên lưu bảng `app.session` (cookie chứa token ngẫu nhiên, DB lưu SHA-256) → thu hồi tức thì | Quên mật khẩu: quản trị đặt mật khẩu tạm (bắt buộc đổi). Gửi link qua email: sau |
| File | Supabase Storage bucket private, truy cập bằng signed URL có hạn | Ảnh passport, bank slip |
| Logic | `src/lib/domain/*` thuần TypeScript, **unit test đối chiếu số liệu thật** từ sheet | |
| Giao diện | Tailwind CSS, bảng có lọc/sắp xếp/dòng tổng | |
| Sao lưu | Supabase Pro backup hằng ngày + export CSV định kỳ lên Drive | |
| Môi trường | `dev` (local / Supabase Free) → `production` (Supabase Pro) | |

Cấu trúc thư mục:
```
prisma/schema.prisma          mô hình dữ liệu (UUID id)
src/lib/domain/code.ts        sinh & kiểm tra code tour
src/lib/domain/finance.ts     tổng giá, chi phí, LN, công nợ
src/lib/domain/commission.ts  hoa hồng, KPI
src/lib/auth.ts, rbac.ts      đăng nhập, phân quyền
src/lib/audit.ts              ghi lịch sử
src/app/(app)/dashboard       dashboard theo vai trò
src/app/(app)/requests        request + follow-up
src/app/(app)/bookings        booking + thanh toán
src/app/(app)/operations      lịch tour + phiếu điều tour
src/app/(app)/reports         hoa hồng & KPI
src/app/(app)/settings        thông số kinh doanh (giá & margin, công ty / invoice, danh mục chọn, bậc KPI)
src/app/(app)/admin           quản trị: người dùng & phân quyền, tính năng, tích hợp, import
scripts/import/               import từ Google Sheets
tests/                        test công thức với dữ liệu mẫu
```

---

## 8. Chuyển đổi dữ liệu

| Nguồn | Đích |
|---|---|
| `[OLD] Manage Requests` + `Manage Requests` → All Requests, Follow up 2026, tab sales | `request`, `follow_up` (`legacy_source` = OLD / 2026) |
| `Manage Bookings` → All Bookings, Commission Rate | `booking`, `payment` (cọc), `app_user` (tỷ lệ) |
| `LIST OF BOOKINGS` | `booking.ops_status`, cut-off, ghi chú |
| ~90 file Phiếu điều tour (Operation + Name list) | `traveller`, `ops_service`, `ops_log`, `booking` (visa, ăn uống…) |
| Folder bảng tính / chương trình / invoice | `document_link` (khớp theo tên folder = code) |
| `Manage Notes`, `Manage Tasks` | `booking_note`, `task` |

Quy trình:
1. Script đọc Google Sheets API, chuẩn hoá số `1.234.567,89`, ngày `dd/mm/yyyy` + serial, map `sales_x` → user.
2. Ghép request ↔ booking ↔ phiếu điều tour bằng code **chỉ trong lúc import**; code lệch/sai định dạng đưa vào **báo cáo lỗi** cho người phụ trách xác nhận thủ công.
3. Đối chiếu tổng doanh thu, LN, hoa hồng theo tháng & theo sales giữa app và sheet.
4. Chạy song song 2–4 tuần (sheet chỉ xem) → chuyển hẳn.

Lưu ý: booking cũ không có Phiếu điều tour chi tiết → import "Chi phí chuẩn" từ sheet thành **1 dòng dịch vụ "Chi phí chuẩn (import)"** trong Phiếu điều tour, để vẫn đúng quy tắc D11 và LN/hoa hồng lịch sử giữ nguyên. Booking đã kết thúc khi import được đặt trạng thái *Điều xong*.

---

## 9a. Frontend-first thay cho prototype (D12)

Thay vì làm prototype rồi bỏ đi, làm **giao diện thật** ngay từ đầu, chạy trên lớp dữ liệu giả:

```
UI (shadcn/ui)  →  Server Actions  →  Repository interface  →  MockRepository (giai đoạn FE)
                                                         └→  PrismaRepository (Supabase, giai đoạn sau)
```

- Logic nghiệp vụ (`lib/domain`: code tour, tài chính, hoa hồng, KPI) và phân quyền (`lib/rbac`) viết thật + có test ngay từ đầu — đổi sang DB thật không phải viết lại.
- Dữ liệu giả (không dùng thông tin khách thật): ~30 request, ~15 booking, vài phiếu điều tour, đủ vai trò.
- Đăng nhập giả: chọn người dùng / vai trò để xem đúng quyền; thay bằng Auth.js khi nối backend.
- Deploy bản xem thử lên Vercel (preview) để team bấm thử trên laptop và điện thoại, góp ý 1–2 vòng.

**UI stack**

| Thành phần | Dùng |
|---|---|
| Component | **shadcn/ui** (Radix + Tailwind v4), icon **lucide-react** |
| Bảng dữ liệu | **TanStack Table** (lọc, sắp xếp, ẩn/hiện cột, dòng tổng, ghim cột) |
| Form | **react-hook-form + zod** (chung schema validate với server) |
| Biểu đồ | shadcn Charts (Recharts) |
| Ngày | date-fns, `Calendar`/`Popover` của shadcn |
| Thông báo | `sonner` |
| Bố cục | shadcn `Sidebar` thu gọn được, `Sheet` cho điện thoại, `Command` (Ctrl+K) tìm nhanh theo code/tên khách |

Ưu: không làm 2 lần, team góp ý trên đúng sản phẩm sẽ dùng. Nhược: sửa theo góp ý đụng vào code thật — chấp nhận được vì shadcn/ui sửa giao diện nhanh và logic đã tách riêng.

## 9. Lộ trình

| Giai đoạn | Nội dung | Ước tính |
|---|---|---|
| 1. FE nền tảng | Next.js + shadcn/ui, layout, đăng nhập giả & phân quyền, `lib/domain` + test, dữ liệu giả | 1 tuần |
| 2. FE Sales | Request, follow-up, link tài liệu, booking, thanh toán, dashboard sales, KPI | 1–1,5 tuần |
| 3. FE Điều hành & Quản lý | Phiếu điều tour, NCC, lịch Gantt, dashboard công ty, hoa hồng — **deploy thử, team góp ý** | 1,5–2 tuần |
| 4. Backend | Supabase + Prisma, Auth.js (Google + mật khẩu), audit log, file, xuất Excel/PDF | 1–1,5 tuần |
| 5. Chuyển đổi | Script import, báo cáo lỗi, đối chiếu, chạy song song | 1 tuần |
| **MVP xong — thay được bộ sheet vận hành** | | **5,5–7 tuần** |
| 6. Danh mục & Báo giá | Danh mục sản phẩm, giá theo thời kỳ, import từ bảng tính giá template, màn báo giá, revision | 3–4 tuần |
| 7. Chương trình & PDF | Mẫu tour, soạn lịch trình, khối điều khoản, PDF chương trình & invoice | 2–3 tuần |
| 8. Nối liền | Báo giá chốt → booking + Phiếu điều tour; chênh lệch vốn báo giá ↔ thực | 1 tuần |
| **Tổng** | | **11,5–15 tuần** |
| 9. Sau đó | Nhắc việc email/Zalo, Gmail, form lead từ website/FB Ads, 2FA | – |

### 9.1 Tiến độ thực tế & lộ trình tiếp (v0.8)

Giai đoạn 1–4 đã xong (đang chạy trên Vercel + Supabase, đăng nhập thật). Phần tiếp chia thành các phase:

| Phase | Nội dung | Trạng thái |
|---|---|---|
| **A1** | Khách hàng (gộp theo SĐT/email), lịch thanh toán theo đợt, **trang Chuyến đi** hợp nhất request → booking → điều hành với dòng thời gian Hoạt động | Xong |
| **A2** | Trang **Hôm nay** theo vai trò (việc gấp / trong ngày / sắp tới), **Pipeline** (12/2026 chuyển thành view Board của Requests / Bookings) dạng Kanban theo giai đoạn chuyến đi, **Ctrl+K** tìm nhanh (bỏ dấu, theo SĐT), **@nhắc tên** trong ghi chú nội bộ + **Thông báo** | Xong |
| B | Import từ Sheets (cả OLD requests), gộp khách trùng, đối chiếu số liệu, chạy song song; tách database cho bản preview trước khi import | **Hoãn** — làm khi chủ sản phẩm quyết định |
| **C** | Năng suất & tự động: request tự sang "Đã liên hệ" khi gửi tin đầu; **mẫu tin WhatsApp/email** (bấm gửi, tự ghi vào Hoạt động; Sales Manager quản lý mẫu); **Tài chính** (công nợ theo tuổi nợ, phải trả NCC, dòng tiền 8 tuần); **cài như app** (PWA); **lưu bộ lọc** bảng | Xong |
| **D1** | Danh mục: nhà cung cấp, sản phẩm/dịch vụ (nhóm, vùng, đơn vị tính, loại xe), **giá vốn theo thời kỳ** (mùa Thường/Cao điểm/Tết, ngày thường/cuối tuần, khoảng số khách), lịch giá, cảnh báo dòng chồng/thiếu giá, chép giá sang năm sau, tra giá theo ngày; chọn từ danh mục trong Phiếu điều tour | Xong |
| **D2** | **Báo giá** theo bản RV1, RV2… trên từng request: lịch trình theo ngày (ngày thực tự tính từ ngày đến; chèn/bỏ ngày tự dồn), dịch vụ chọn từ danh mục (giá vốn theo ngày + số khách, snapshot) hoặc tự nhập, dịch vụ chung cả tour; % lợi nhuận land / vé MB / tour nước ngoài; giá/khách VND & USD; gửi khách thì khoá; tạo RV mới chép từ bản cũ | Xong |
| **D3** | **Chương trình gửi khách** theo bố cục mục 6.1, sinh từ báo giá: bìa, tóm tắt, giá & điều kiện thanh toán, từng ngày (tuyến, mô tả, Good to know, bữa, nơi nghỉ, ảnh), nơi ở, bao gồm/không bao gồm, chuẩn bị, chính sách, liên hệ. **Link riêng** (mã ngẫu nhiên, không index) + **PDF A4** in từ cùng trang; sales nhận thông báo khi khách mở lần đầu; thư viện đoạn nội dung (Sales Manager / Admin) | Xong |
| **D4** | Khách bấm **Confirm this itinerary** trên link (ghi tên + lời nhắn, báo sales, việc "Khách xác nhận" ở Hôm nay); **"Khách chốt RVn → tạo booking"** điền sẵn giá bán theo nhóm, ngày, số khách từ báo giá, báo giá thành "Khách chốt", bản đã gửi khác thành "Không dùng", **tự sinh dòng Phiếu điều tour** (Pending, giá vốn lúc báo, NCC từ danh mục); thẻ **So với báo giá** (vốn báo giá ↔ chi phí thực, từng dòng + dịch vụ ngoài báo giá) | Xong |
| **D2b** | **Giá tay**: báo giá chọn *Cách tính giá* — **Từ danh mục** (như D2) hoặc **Giá tay** (chương trình vẫn soạn trong app, sales tự nhập bảng giá: hạng mục, mô tả tiếng Anh, giá, / khách hoặc / đoàn, số lượng; USD hoặc VND). Vẫn RV1, RV2…, gửi khách thì khoá. Chương trình gửi khách dùng **chung một bảng giá** cho cả 2 cách. **Chốt booking** chọn được: theo báo giá đã gửi, hoặc không theo báo giá (tự nhập giá); nút "Chốt booking" có ngay từ giai đoạn Lead | Xong |
| **O1** | Điều hành: trạng thái dịch vụ chi tiết (Chưa đặt → Đã gửi yêu cầu → NCC giữ chỗ / Chờ chỗ / NCC từ chối → Đã xác nhận), hạn giữ chỗ & hạn cọc NCC; **gửi yêu cầu đặt dịch vụ cho NCC** (tin soạn sẵn tiếng Việt qua Zalo / WhatsApp / email) kèm **link để NCC tự xác nhận, nhập mã đặt chỗ** (không cần tài khoản; đã xác nhận rồi thì link chỉ bổ sung mã / ghi chú, đổi ý phải gọi điều hành); **điều hành phụ trách** từng booking; **checklist trước khởi hành**; nhắc trên Hôm nay (giữ chỗ sắp hết hạn, hạn cọc NCC, checklist, chưa phân công) | Xong |
| **O2** | **Điều hành hôm nay / ngày mai** (trang `/operations/board` đã gỡ 12/2026; mọi đoàn đang trong tour: đến/về, chuyến bay, dịch vụ trong ngày + trạng thái, guide/tài xế + bấm gọi, nơi nghỉ đêm nay, trả phòng, cảnh báo; lọc "đoàn của tôi"); **danh bạ guide / tài xế** + lịch 14 ngày (đỏ = trùng); **phân công** theo ngày trên Phiếu điều tour, cảnh báo trùng lịch; **dời ngày cả tour**; **báo điều hành khi booking đã gửi bị sửa** (số khách, ngày, ghi chú) | Xong |
| **O3** | **Rooming list** (xếp phòng cho đoàn, in / tải CSV theo từng khách sạn); **xác nhận cuối cho khách** (link `/v/…`, tiếng Anh: lịch từng ngày, khách sạn + mã đặt, guide / tài xế, liên hệ khẩn, số tiền còn lại, tải PDF); **phiếu guide / tài xế** (link `/g/…`, tiếng Việt, xem trên điện thoại: danh sách đoàn + phòng, chuyến bay, ăn uống, dịch vụ từng ngày + SĐT NCC, mã đặt); link tự hết hạn sau ngày về: phiếu guide 7 ngày, xác nhận cuối 30 ngày (`docLinkUntil`); **Trả NCC gộp** theo nhà cung cấp, nhiều booking một lần; **hoá đơn NCC** từng dịch vụ | Xong |
| **D22** | **NCC & Danh mục thiết kế lại**: NCC có mã, liên hệ, ngân hàng (xác minh), hợp đồng, điều khoản thanh toán; dịch vụ có mã + lựa chọn; **một bảng giá** (giá chuẩn + giá NCC, NCC ưu tiên); phiếu điều tour bắt buộc chọn NCC; import / xuất theo **mẫu xlsx chuẩn** — [`docs/CATALOG.md`](CATALOG.md) | GĐ1 (NCC chuẩn), GĐ2 (dịch vụ & giá NCC), GĐ3 (import / xuất theo mẫu xlsx), GĐ4 (công nợ & cảnh báo) xong |
| E | Tích hợp: thông báo email, Gmail, WhatsApp Business API, lead tự động từ website/FB Ads, Zalo OA, 2FA, sao lưu định kỳ | Sau |

Ghi chú O3:
- Link xác nhận cuối / phiếu guide: mã 24 ký tự, không index, tắt được; không có giá vốn. Xác nhận cuối có hiện số tiền khách còn phải trả.
- Nội dung dịch vụ hiện đúng như điều hành nhập (đang là tiếng Việt) — xác nhận cuối gửi khách nên nhập mô tả dịch vụ bằng tiếng Anh, hoặc lấy từ báo giá / danh mục (để sau).
- Trả NCC gộp: không cho trả quá số còn lại của từng dịch vụ; mỗi dịch vụ một dòng thanh toán, cùng `batch_id`; ghi Nhật ký điều hành từng booking.
- Tên file CSV bỏ dấu để mọi trình duyệt giữ đúng tên.
- Migration 0013.

Ghi chú O2:
- Trùng lịch guide / tài xế chỉ cảnh báo, vẫn cho lưu (2 đoàn ghép là chuyện có thật).
- Đổi ngày tour (Sửa booking của sales và Dời ngày tour của điều hành) dùng chung `applyTripChange` (`src/lib/data/trip-change.ts`, kế hoạch thuần ở `src/lib/domain/trip-change.ts`):
  - dời ngày dịch vụ, trả phòng, giữ chỗ, hạn cọc NCC, Booking form (nháp + bản đã gửi gần nhất), phân công, chương trình (bản chính + bản nháp đang đúng ngày cũ), hạn chốt dịch vụ, đợt thu đúng ngày đến cũ; dịch vụ đã gửi / giữ chỗ / đã xác nhận về "Chưa đặt" kèm mã cũ; bỏ đánh dấu xác nhận cuối; báo cả sales và điều hành;
  - chỉ đổi ngày đến, giữ ngày về = khách đến sớm / muộn: mặc định giữ ngày dịch vụ, hộp thoại có ô tick để dời; dòng nằm ngoài ngày tour cũ mà đúng ngày mới thì giữ;
  - khách đã xác nhận chương trình theo ngày cũ: link sang ngày mới và hỏi xác nhận lại (`quote.dates_changed_at`);
  - hộp thoại (`src/components/change-impact.tsx`) báo hậu quả trước khi lưu, tính bằng chính kế hoạch sẽ áp.
  - đơn giá đang đúng giá danh mục (giá chuẩn hoặc giá riêng của NCC) ngày cũ thì lấy giá ngày mới (khác mùa); giá điều hành tự nhập, dòng đã trả tiền / đang chờ chi giữ nguyên;
  - import sửa ngày / số khách / giá booking đi cùng hàm; đổi giá bán theo RV (`setMainQuote`, `pushQuoteToOps`, `resolvePriceDrift`) cũng vậy nên invoice nháp luôn theo giá booking.
- Lịch phân công guide đi theo dòng Guide ở mọi đường: sửa trên phiếu, Gửi cập nhật Booking form, bấm Đã đổi (`moveGuideAssignment`, `src/lib/data/guide-assign.ts`).
- Đổi số khách: dịch vụ tính theo đầu khách đang đúng số khách cũ đổi theo ở nháp Booking form (đã gửi điều hành thì chờ Gửi cập nhật); số phòng, loại xe, giá bán, chương trình chính chỉ nhắc. Bản Booking form ghi số khách lúc gửi (`booking_form_version.adults / children`) để báo "Số khách 2 → 5, chưa gửi". Chương trình chính lệch ngày / số khách: *Tạo RV theo booking* (`createQuote` tự tính lại theo chuyến hiện tại).
- Dịch vụ ngoài ngày tour (`outOfTour`, trừ đêm liền trước / sau, visa, bay đêm) hoặc còn Cần đổi / Cần huỷ thì tình trạng ở đầu trang, Tổng quan, checklist không xanh (`serviceHealth`).
- Sửa booking đã gửi điều hành → thông báo kèm nội dung thay đổi cho điều hành phụ trách (chưa phân công thì mọi điều hành) + Nhật ký điều hành.
- Migration 0012: `resource`, `resource_assignment`, thông báo `BOOKING_CHANGED` + cột `notification.text`.

Ghi chú O1:
- Link NCC `/s/{mã 24 ký tự}`: NCC thấy đoàn, ngày, số lượng, danh sách tên khách và ăn uống — **không có giá bán**; trả lời từng dịch vụ (Xác nhận + mã / Giữ chỗ đến ngày / Chờ chỗ / Từ chối + ghi chú + người xác nhận). Mỗi trả lời ghi Nhật ký điều hành và báo điều hành phụ trách (chưa phân công thì báo người gửi).
- "Điều xong" chỉ được khi mọi dịch vụ (trừ huỷ) đã ở trạng thái Đã xác nhận.
- Hôm nay của điều hành: booking đã phân công cho người khác không hiện với vai trò Điều hành (Quản lý / Admin vẫn thấy hết).
- Checklist: đủ tên khách; đủ hộ chiếu nếu có vé / tàu; có chuyến bay; mọi dịch vụ đã xác nhận; không có giữ chỗ / hạn cọc NCC sắp hết; đã nhận cọc; đã gửi xác nhận cuối (đánh dấu tay).
- Migration 0011.

Ghi chú D21 (tour mẫu — 12/2026):
- Bảng `tour_product` (mã tuỳ chọn, tên, `duration_days` — 0.5 = nửa ngày, **nhiều miền** `regions TEXT[]` (migration 0117; cột `region` cũ bỏ không dùng), giới thiệu, ảnh bìa, ghi chú nội bộ, đang dùng), `tour_product_day`, `tour_product_line` (`quantity` / `times` NULL = tự tính theo `quote-auto.ts` lúc tạo báo giá), `tour_product_block` (migration 0115). Domain: `src/lib/domain/tour.ts`; đọc: `src/lib/data/tours.ts` (tách khỏi `db()`).
- Trang sửa tour dùng lại màn soạn báo giá (chế độ tour mẫu): Theo ngày / Bảng tick, nội dung chương trình; "Giá tham khảo" xem thử với số khách + ngày đến (không lưu). Lưu: số lượng đang đúng số tự tính → NULL. Ngưng dùng thay vì xoá. "Chép tour" để làm biến thể. Tour mới tạo chép sẵn các đoạn mặc định của thư viện nội dung (như báo giá mới).
- Soạn báo giá đầu tiên của request có tour: số ngày = số ngày tour, chép ngày / dịch vụ; **đoạn nội dung xét từng loại** — tour có đoạn loại đó thì dùng của tour, không có thì lấy đoạn mặc định của thư viện (`blocksForQuote`); giá vốn theo ngày đến + số khách của request, xe "N chỗ" đổi loại theo số khách. Bản RV sau vẫn chép từ RV trước. Giá tay: chép ngày + nội dung, không chép dịch vụ.
- **"Chèn từ tour"** (trong từng ngày của báo giá / tour mẫu — dưới bảng dịch vụ ở Pricing từ danh mục; ở đầu ngày khi đang ở tab Itinerary hoặc báo giá giá tay): chọn 1 tour mẫu bất kỳ → tick các ngày → *chèn thành ngày mới sau ngày này* (ngày / dịch vụ phía sau dồn xuống, `insertTourDaysAfter`) hoặc *gộp 1 ngày vào ngày này* (tiêu đề / tuyến / điểm đến điền nếu trống, bữa gộp, mô tả nối thêm — `insertDayTour`). Chép tiêu đề, bữa, điểm đến, tuyến, mô tả, ảnh, dịch vụ của ngày (tour chỉ 1 ngày thì kèm dịch vụ chung); số lượng theo số khách, giá theo ngày mới; không chép Bao gồm / Không bao gồm. Không còn tách riêng "tour ½ / 1 ngày": `/tours` một danh sách, lọc theo số ngày; ô Ref package chỉ hiện tour nhiều ngày.
- **"Thay bằng tour mẫu"** (menu ⋯ của bản nháp báo giá / chương trình booking — dùng khi request lỡ không chọn Ref package hoặc đổi tour sau khi đã có bản): chọn tour → xác nhận (báo số ngày / dịch vụ sẽ bị xoá) → thay toàn bộ ngày + dịch vụ bằng tour (`quoteFromTour`, như bản đầu), đoạn nội dung (Bao gồm / Không bao gồm…) thay bằng của tour nếu tour có; tên bản điền tên tour nếu đang trống; giữ ngày đi, số khách, cách tính giá, bảng giá tay; Itinerary đang là link ngoài thì chuyển về soạn trong app. Bản của request: Ref package của request ghi tour này (`setRequestTourFromQuote`, có `audit_log`); bản của booking không đổi request. Hộp "Chèn từ tour" có ô *Chọn tất cả ngày*.
- **"AI lên chương trình" / "AI tính giá"** (bản nháp request / booking, cạnh Phóng to; cờ `aiAssist`, cần `ANTHROPIC_API_KEY`; model theo tác vụ ở Quản trị › Tích hợp — `settings.aiModels`, `aiModelFor` ở `src/lib/domain/ai-models.ts`, mặc định Haiku). Mỗi tab một việc; **AI không viết chữ nào vào chương trình** (kể cả tiêu đề), không tính giá:
  - **Tab Chương trình — nút AI lên chương trình: ghép từ ngày có sẵn**: AI đọc yêu cầu khách (số khách, số ngày, ngày đi, Ref package, notes của khách — đã che liên hệ), chương trình đang soạn (tiêu đề + nơi nghỉ từng ngày) và tour mẫu rút gọn (tên, số ngày, tiêu đề + thành phố từng ngày, mã ngắn T1…), trả về kế hoạch: mỗi ngày là *giữ ngày N đang có* / *lấy ngày N của tour Tk* / *ngày trống* (không ngày nào phù hợp — sales tự soạn). Màn soạn dựng bằng `composeProgram` (`src/lib/domain/tour-compose.ts`): ngày liền nhau cùng nguồn đi chung nên khách sạn / tàu liền đêm giữ nguyên (bị tách thì cắt đêm), dịch vụ tour lấy qua `linesFromTour` (số lượng theo số khách, giá danh mục theo ngày mới), dòng đang có giữ giá sửa tay; chương trình đang trống thì tour nền mang theo Bao gồm / Không bao gồm, tên, lời mở đầu và ghi Ref package như Thay bằng tour mẫu. Dịch vụ / giá đổi theo ngày: thông báo ghi số dịch vụ thêm / bỏ, giá / khách trước → sau, ghi chú của AI (chỉ cho sales), **Hoàn tác**. `audit_log` `quote_ai_plan`.
  - **Tab Tính giá — nút AI tính giá: gợi ý dịch vụ, không đổi chương trình**: AI đọc chương trình đang soạn (kể cả phần chưa lưu) + yêu cầu khách + bảng giá, tự tra khách sạn, chọn dịch vụ, đọc cảnh báo rồi sửa — cùng công cụ với MCP, trên bản nháp tạm (docs/AI.md). **Hộp duyệt** (`quotes/[id]/ai-services-dialog.tsx`, mặc định tick hết): câu cần trả lời, dịch vụ + vốn (chưa có giá thì ghi rõ), cảnh báo, chỗ AI đã đoán; chỉ hiện ở đây, không lưu → Thêm: đưa đúng các dòng đã duyệt vào báo giá, bỏ dòng vừa tick tay trong lúc chờ, thông báo giá / khách trước → sau + Hoàn tác. Chương trình không nêu khách sạn thì AI hỏi, không tự chọn. Chưa chọn nơi nghỉ / điểm đến → báo chọn trước. `audit_log` `quote_ai_services`.
  - Chung: cùng dữ liệu, lời dặn và model → dùng kết quả cũ (khoá sha256 trong `audit_log`, `aiKey`), mỗi nút tối đa 100 lần gọi / người / 24 giờ. Code: `src/lib/domain/quote-ai.ts`, `src/lib/ai/quote-plan.ts`, `src/app/actions/quote-ai.ts`; test `tests/tour-compose.test.ts`, `tests/quote-ai.test.ts`, `tests/service-suggest.test.ts`.
- "Lưu thành tour mẫu" trên báo giá (từ danh mục): tạo tour mới từ lịch trình, nội dung, dịch vụ rồi mở trang sửa tour.
- **Cách tính số lượng từng dòng** (báo giá và tour): *Tự tính* (theo nhóm / đơn vị, `quote-auto.ts`), *Cố định* (sửa tay), hoặc **1 đơn vị / N khách** (`per_pax`, migration 0116: số lượng = ceil(khách / N), vd. thuyền Tràng An 3 khách / thuyền) — đổi số khách thì tự tính lại.
- **Giá từ** trên trang tour: giá / khách cho đoàn 2 / 4 / 6 / 10 khách (phòng đôi, % LN land tối thiểu theo cỡ đoàn, ngày đến xem thử), tính trực tiếp từ danh mục, không lưu; danh sách `/tours` hiện "USD (10 khách) – (2 khách)" theo ngày đến = hôm nay + 30, dấu * khi còn dịch vụ chưa có giá.
- **Miền**: chọn nhiều (nút bật / tắt) + gợi ý "Theo dịch vụ" (các miền mà dịch vụ danh mục đi qua); "Lưu thành tour mẫu" lấy tất cả các miền của dịch vụ; `/tours` lọc theo miền (`?mien=NORTH,CENTRAL`, tour có ít nhất 1 miền đã chọn).
- **Phụ thu phòng đơn** = Σ giá phòng ÷ 2 × số đêm của các dòng khách sạn (phòng/đêm), cộng % LN land, làm tròn đến đồng như sheet (`singleSupplementSell`). Báo giá soạn từ tour điền sẵn; ô phụ thu trong báo giá có gợi ý "Theo khách sạn" + nút Dùng.
- **Tách giá** (12/2026): thanh đáy Tính giá hiện Tổng vốn · Tổng bán · Lãi (số tiền, % thực) · Giá / khách, kèm phần Land · Tour NN · Vé MB cạnh giá / khách khi có từ 2 phần. Trang khách có cỡ nhóm: tour nước ngoài thành dòng *Overseas land tour* riêng khi mọi cỡ nhóm cùng giá phần này (`pax_tiers[].overseas` chụp lúc lưu); cỡ nhóm sửa tay, giá tay, bản lưu cũ hoặc giá khác nhau → giữ gộp, ghi *incl. overseas*. Vé ghi *Airfares* (app không phân biệt nội địa / quốc tế).
- **Khách ở phòng đơn** (12/2026, db/0163, đối chiếu sheet + invoice thật: thu riêng người ở một mình, đoàn chẵn vẫn có, đoàn lẻ có khi ở triple → không đoán theo số khách): `quote.single_guests`, mặc định 0. Mức phụ thu / khách tự đổi theo khách sạn khi đang đúng số tự tính, sửa tay thì giữ; nhập theo tiền tệ báo khách. **> 0**: phụ thu × số khách cộng vào tổng đoàn, vốn (`quoteTotals` / `manualTotals`), giá land của booking, dòng *Single supplement × N* trên trang khách và invoice mặc định (nhóm PACKAGE → tính cọc land); giá / khách luôn là giá ghép đôi. **= 0**: trang khách chỉ ghi mức phụ thu để tham khảo. Vốn phòng tính **theo đầu người như sheet** (12/2026, đối chiếu template + file thật đoàn 3 / 5 / 7 / 14 khách): giá phòng ÷ 2 × số đêm × số khách; sales không nhập số phòng (đã bỏ ô *Phòng*), cột của khách sạn / cabin đôi là *Số khách* (`guestsPerUnit`, `byGuest`; DB vẫn lưu `quantity` = số phòng, 3 khách = 1,5), sửa được khi một phần đoàn ở hạng phòng khác. Đi 1 khách tính đủ phòng; trẻ em ngủ chung không tính, quá 3 người / phòng thì thêm phòng (`defaultRooms`). `quote.rooms` server tự ghi, không dùng để tính. `costRooms` không tính trùng nửa phòng với phụ thu; cabin đôi giá / cabin theo cùng số phòng (`costCabins`, ít nhất 1 cabin / 2 khách); nửa phòng của khách phòng đơn luôn nằm trong vốn kể cả khi chưa đặt mức phụ thu; đoàn 1 khách không có phụ thu; phiếu điều tour cộng lại đủ phòng (`fullRooms`, `quote-ops.ts`). So vốn trên phiếu điều tour cũng gồm nửa phòng đó (`linesWithSingles`). Dòng khách sạn sửa tay nhiều hơn số khách tự tính mà vẫn có khách phòng đơn → cảnh báo tính trùng. Chưa có: phụ thu phòng đơn của tour ghép qua đêm (sửa tay).
- **Trẻ em, em bé, khách miễn phí** (12/2026, db/0186): cách đếm khách chung cho báo giá và booking ở `src/lib/domain/guests.ts` — mốc tuổi là cấu hình (`settings.childFrom` / `adultFrom`, ban đầu 4 / 10; báo giá, booking chụp lúc tạo — db/0194), dưới `childFrom` là em bé (`infants`: miễn phí, không vào số khách tính giá / phòng / vé, có trong danh sách khách — đếm danh sách bằng `headCount`). `quote.child_pct` = % giá land người lớn, bản mới lấy ở Thông số kinh doanh (`settings.childPct`, mặc định 50), bản cũ trống = 100. `quote.foc` = khách miễn phí nằm trong số người lớn: tính vốn, không trả tiền; đoàn từ cỡ đang báo trở lên giữ, nhỏ hơn thì hết (`focFor`). Ai trả bao nhiêu quyết ở **một hàm** `guestSplit` (`quote.ts`): giá người lớn = tổng land + tour nước ngoài ÷ (người lớn trả tiền + % × trẻ em), vé máy bay chia theo `quote.child_air_pct` (cấu hình `childAirPct`, ban đầu 100 = như người lớn, chụp lúc tạo bản); tổng đoàn, vốn, lãi không đổi theo %. `quote.price_per_pax` là giá người lớn (`priceUnit` cho nhãn). Dưới 100% = ngủ chung nên không thêm phòng (`bedGuests`, `defaultRooms`, mỗi phòng tối đa 3 người). Trang khách, booking, invoice có dòng Child riêng. Giá tay không dùng 2 ô này (sales tự ghi từng dòng). Giá cỡ nhóm là giá người lớn của đoàn không trẻ em.

Ghi chú tạo báo giá (12/2026):
- Bấm *Tạo báo giá / Tạo RVn* → popup **Tạo báo giá**, chọn nguồn: *Revision trước* (chọn sẵn bản mới nhất) · *Tour mẫu* (tour ở Ref package đứng đầu; chọn tour thì ghi vào Ref package) · *Báo giá khác* (của request khác) · *Bản trống*. Booking: cùng popup ở *Từ danh mục*; *Giá tay* tạo thẳng như trước. Nút *Tạo RV mới* ở bản đã khoá vẫn chép thẳng bản đang xem.
- Báo giá của khách khác: chỉ request người đó xem được (sales: request của mình), bỏ bản itinerary link ngoài. Lấy ngày, ảnh, dịch vụ, đoạn nội dung, % lãi (giữ phần cộng thêm so với mức tối thiểu theo cỡ đoàn); số phòng, số lượng tự tính, loại xe và giá danh mục tính lại theo chuyến mới. Không lấy ghi chú nội bộ, giá cỡ nhóm, ô "không cần", hạn báo giá; tiêu đề / lời mở đầu có tên khách cũ thì bỏ, ngày còn nhắc tên thì cảnh báo.
- Giá vốn sales sửa tay (`quote_line.cost_manual`, db/0171), dòng tự nhập, dịch vụ chưa có giá cho ngày mới: giữ giá cũ và liệt kê ở phần xem trước để kiểm lại.

Ghi chú điểm đến (thành phố) — đợt 1 (12/2026):
- Theo cách các TMS khác làm (Tourplan, Tourwriter…): danh mục **thành phố dùng chung** `app.city` (mã, tên EN hiện cho khách, tên VI, miền, cách viết khác / địa danh) — migration 0118 nạp sẵn ~22 nơi; sửa ở Danh mục & giá › Thành phố (Quản lý / Admin).
- **Sản phẩm gắn thành phố** `product.city_ids` (nhiều — xe chuyển tuyến chọn cả điểm đi và đến; tour ngày gắn nơi khởi hành). Nút "Tự gắn thành phố theo tên" (xem trước số lượng + ví dụ, chỉ sản phẩm chưa gắn, có `audit_log` action `auto_tag_cities` kèm danh sách id để hoàn tác). Chưa gắn → lọc theo miền; không có miền = dịch vụ chung, luôn hiện.
- **Mỗi ngày chọn 1 điểm đến** (`quote_day.city_id`, `tour_product_day.city_id`) = nơi nghỉ đêm: ô "Điểm đến" (chọn từ danh sách, thành phố đã dùng trong lịch trình lên đầu). Lưu thì `overnight` = tên tiếng Anh của thành phố (ngày cuối để trống) — chương trình / Accommodation không đổi. Ngày cũ chỉ có chữ nơi nghỉ: giữ chữ, gợi ý thành phố khớp (migration 0118 đã tự gắn những ngày có chữ trùng tên).
- **Lọc dịch vụ theo điểm đến**: "Thêm từ danh mục" của ngày mặc định chỉ hiện dịch vụ của thành phố đó (+ dịch vụ chung), nút chuyển sang cả miền / tất cả; Bảng tick có nút lọc theo các điểm đến trong lịch trình. Domain: `src/lib/domain/city.ts`.
- Đợt 2 (chưa làm): nhập lộ trình theo điểm dừng (thành phố + số đêm), khách sạn theo điểm dừng, gợi ý xe chuyển tuyến (cần tách điểm đi / đến của xe).
- Cảnh báo lệch giữa điểm đến và dòng khách sạn (`src/lib/domain/overnight.ts`): đêm có khách sạn mà chưa chọn điểm đến / có điểm đến mà không có khách sạn phủ (chỉ khi có ít nhất 1 dòng khách sạn có ngày, bỏ ngày cuối).

Ghi chú D2c (bảng tick — 12/2026):
- Báo giá từ danh mục có 2 cách xem cùng một danh sách dòng dịch vụ: **Theo ngày** (như D2) và **Bảng tick** (như "Bảng tính giá template" trên sheet). Chỉ đổi cách xem, không đổi dữ liệu; lựa chọn cách xem nhớ trên trình duyệt (`localStorage.quoteView`).
- Bảng tick: nhóm như sheet (Vận chuyển + tour ghép, Khách sạn, Guide, Bữa ăn, Vé, Nước / bảo hiểm / eVisa / tips / phụ thu, Vé MB, Tour nước ngoài), lọc miền, tìm không dấu, "Chỉ hiện đã chọn". Sản phẩm cùng loại + miền + tên gộp thành 1 dịch vụ, lựa chọn = loại xe hoặc phần sau " — " của tên (cách import Bảng giá chuẩn). Tick → dòng **không gắn ngày** (cả tour, giá lấy theo ngày đến); cột Ngày tuỳ chọn — đổi ngày thì giá đang đúng danh mục lấy lại theo ngày mới. Khách sạn: dòng tự nhập (tên – hạng phòng, phòng, đêm, giá phòng) vì danh mục chưa có giá khách sạn.
- **Số lượng tự tính** (`src/lib/domain/quote-auto.ts`, dùng cho cả 2 cách xem và giá theo cỡ nhóm): xe theo số khách — **bảng quy tắc cấu hình ở Quản lý › Thông số kinh doanh** (`Settings.vehicleRules`: đến N khách → số xe × loại xe; mặc định như sheet ≤3: 7 chỗ, ≤9: 16, ≤17: 29, ≤28: 35, ≤40: 45; 41–50: 2 xe 35; 51–89: 2 xe 45; ≥90: 3 xe 45); guide 1 / 2 / 3 theo mốc 40 / 90 khách; tour ghép / vé / bữa / bảo hiểm / eVisa = số khách; phòng/đêm = số phòng; nước = khách × số ngày tour; tips = khách × số ngày có guide (đón/tiễn bay ½ ngày, ngủ qua đêm / phụ thu 0). Đổi số khách / phòng / ngày → dòng đang đúng số tự tính cũ đổi theo, dòng sửa tay giữ nguyên; xe đang dùng đúng loại gợi ý thì đổi sang loại gợi ý mới (Limousine chọn tay giữ nguyên). Danh mục không có loại xe gợi ý → dòng giữ xe đang chọn; dòng xe có tổng số chỗ (số chỗ × số xe) nhỏ hơn xe gợi ý → cảnh báo "Thiếu chỗ" trên dòng + trong ô giá báo khách (`vehicleWarnings`, chỉ cảnh báo, không tự đổi). Đêm du thuyền / tàu ngủ đêm tính vào kiểm tra tổng số đêm.
- Kiểm tra: tổng số đêm khách sạn phải = số ngày − 1. Các cảnh báo hiện ở thanh đáy Tính giá và nhắc lại khi bấm Gửi báo giá (không chặn).
- **Giá vốn theo chuyến** (12/2026, `src/lib/domain/quote-reprice.ts`, một cách tính cho màn soạn, lúc lưu, cỡ nhóm, RV mới khi chuyến đã đổi, chép báo giá, chốt booking — `lineCoster` + `retrip` ở `src/lib/data/quote-source.ts`): đổi ngày đến / số khách / tỷ giá thì dòng danh mục lấy giá của chuyến mới (`repriceTrip`, báo số dịch vụ đổi giá + Hoàn tác), dời ngày 1 dòng thì lấy giá theo ngày mới (`repriceMoved`). **Giá sửa tay** đánh dấu `cost_manual`: viền vàng, kèm giá danh mục và nút *dùng*, không bao giờ tự đổi. Danh mục đổi giá sau khi soạn → "danh mục nay …" từng dòng và cảnh báo có nút *Cập nhật giá* (không đụng dòng sửa tay). Đổi sang xe / hạng phòng chưa có giá → 0 để báo thiếu, không giữ giá cũ. % lãi land đi theo cỡ đoàn, giữ phần sales thêm / bớt (`shiftMargin`). Chuyến chưa có ngày đến: giá tạm theo hôm nay (ô Ngày đến viền vàng), chọn ngày thì tính lại; chưa có ngày thì không gửi khách được.
- **% lãi của báo giá tính trên vốn như sheet** (người dùng chốt lại 12/2026, thay cách tính trên giá bán của D15): giá bán = vốn × (1 + %), nên cùng con số % app và sheet ra cùng giá. Áp cho lãi land / vé MB / tour NN, phụ thu phòng đơn, cỡ nhóm, tour mẫu và mức lãi chuẩn ở Thông số. Booking, báo cáo, *Ngưỡng cảnh báo margin cao* vẫn là % trên giá bán; mức chuẩn quy đổi bằng `marginFromMarkup` khi báo margin thấp (17% trên vốn = 14,5% trên giá bán). Bản đã gửi / đã chốt được đổi % để giữ nguyên giá (db/0213).
- **Khớp Bảng tính giá trên sheet** (đối chiếu các file báo giá thật, 12/2026 — chi phí / tổng bán khớp khi nhập % LN tương đương):
  - **Làm tròn** (12/2026, bỏ lựa chọn kiểu làm tròn): giá / khách làm tròn thường theo tiền tệ báo khách (USD đến đô như sheet, VND đến đồng); **mọi tổng = giá / khách đã làm tròn × số khách** (+ phụ thu phòng đơn đã làm tròn) — trang khách, giá bán booking, invoice cùng một số, thêm cỡ nhóm không làm tổng đổi (`quoteTotals().per` / `clientTotal`). Sheet lấy ROUND(tổng VND / tỷ giá) nên có thể lệch vài đô. Cột `quote.rounding` còn trong DB, không dùng.
  - % cọc trên land tour riêng từng báo giá (`quote.deposit_percent`, sheet 20% / 30%; trống = Thông số kinh doanh): hiện trên chương trình, điền sẵn vào invoice khi chốt booking / tạo invoice (`invoiceDefaults`) — invoice cũng lấy tỷ giá USD của báo giá khách chốt.
  - Phụ thu phòng đơn gợi ý gồm du thuyền như sheet: theo phòng/đêm = giá ÷ 2 × đêm; du thuyền tính theo khách = thêm 1 suất × số lần.
  - Vé xe / tàu tính theo khách (TRANSPORT đơn vị khách / vé): số lượng tự tính = số khách (trước là 1).
  - ~~Giá tay thêm đơn vị **INR**~~ — **đã bỏ (12/2026)**: giá tay chỉ còn USD / VND; cột `quote.fx_rate` để lại, không dùng. Invoice vẫn USD / VND.
  - Migration 0119: `quote.rounding`, `deposit_percent`, `fx_rate`; `quote_currency_chk` thêm INR.
- **Xe theo km & xe Sapa** (12/2026):
  - Giá xe trên danh mục = km × đơn giá theo loại xe (`product.km` là km định mức). Dòng xe báo giá / tour mẫu có ô **km** (`quote_line.km`, `tour_product_line.km`; dòng cũ hiện km của sản phẩm): sửa km → giá vốn đổi theo tỉ lệ (`withKm`); giá danh mục của dòng = giá × km dòng ÷ km sản phẩm (`kmCost`) — dùng cho Cập nhật giá danh mục, đổi loại xe, đổi ngày, cỡ nhóm, chèn từ tour. Đi thêm km (vd. +200 km cho 3 ngày), chạy đêm +30 km… nhập vào ô km. Chưa mô hình hoá: phí cầu đường, lưu đêm tài xế, phụ thu đường núi / Tết.
  - Danh mục không có loại xe gợi ý → chọn loại gần nhất lớn hơn, không có thì loại lớn nhất (`suggestedOption`); dòng dùng xe nhỏ hơn xe gợi ý → số xe tự tính = ceil(khách ÷ sức chở) (`vehicleCount`; sức chở = mốc khách lớn nhất của quy tắc 1 xe có loại ≤ xe đó, vd. 29 chỗ chở 17) — vd. xe local Sapa chỉ đến 29 chỗ, 40 khách → 3 xe.
  - Quy tắc xe theo khu vực (`src/lib/domain/vehicle-zones.ts`, `VEHICLE_ZONES`; trong sheet chỉ Sapa có cụm dòng phụ thuộc nhau, thêm khu vực = thêm 1 mục): báo giá có xe riêng trên 16 chỗ đi Sapa, hoặc ở Sapa thứ 6 – CN, hoặc đi xe ghép / tàu tới Sapa thì `localTrips` hỏi xe nội thị từng chuyến (Cát Cát, Fansipan, thị trấn / bến, Lao Chải, Thác Bạc, ga Lào Cai), hiện ngay dưới dòng xe lên Sapa: **Thêm** / **Không cần**. Chuyến chương trình hoặc vé có nhắc mà chưa có xe → *Chưa có xe* + cảnh báo khi gửi khách; đi xe lớn hoặc xe ghép thì luôn hỏi xe đưa về khách sạn; chuyến không nhắc chỉ gợi ý; chương trình chưa viết gì thì hỏi hết. Không tự thêm tiền. *Không cần* lưu ở `quote.coverage_skips` (`s` = `SAPA:fansipan`). MCP `set_quote_services` trả cùng câu hỏi ở `notes`, bỏ qua bằng `skipCars`.
  - Xe giường nằm / tàu hoả / xe khách ghép tính theo khách (đơn vị PAX) — import Bảng giá chuẩn nhận theo tên (`transportUnit`); đã sửa 7 sản phẩm trên production (có `audit_log` action `unit_fix`).
  - Migration 0120: `quote_line.km`, `tour_product_line.km`.

Ghi chú bảng tick dạng lưới (12/2026, prototype "Itinerary & Pricing — Program Studio"):
- Bảng tick thành lưới **hạng mục × ngày**: hàng = 1 dịch vụ (gộp các `quote_line` cùng sản phẩm / cùng tên dòng tự nhập), cột = ngày + "Cả tour". Tick ô ngày = thêm dòng ngày đó (giá lấy theo ngày); bỏ tick = xoá dòng. Khách sạn / du thuyền theo đêm: đêm liền nhau gộp 1 dòng (`dayNo` = đêm đầu, `times` = số đêm). Lưới không đổi cách lưu dòng.
- Đầu bảng: dải *Nghỉ đêm* (gộp ngày cùng thành phố) + *Bữa trong chương trình*. Hàng mỗi nhóm có **độ phủ từng ngày**: khách sạn cần cho mọi đêm trừ ngày cuối, đêm chưa chọn nơi nghỉ ghi rõ và bấm mở đúng ngày ở Chương trình (chương trình chưa ngày nào có thành phố thì chưa nhắc); bữa trưa / tối cần dịch vụ ăn; tour ghép / du thuyền trong ngày → guide, bữa "gồm"; bữa sáng theo khách sạn đêm trước. Chỉ cảnh báo ("N chỗ cần dịch vụ"), không chặn lưu / gửi.
- Bảng luôn mở ở cả danh mục (theo điểm đến); *Đã chọn (N)* / *Thay đổi (N)* là ô tick lọc để kiểm lại, không nhớ giữa các báo giá (12/2026, trước là nút gạt có nhớ → báo giá mới mở ra rỗng). Cả danh mục chỉ hiện dịch vụ ở các thành phố của lịch trình; dịch vụ chưa chọn: bấm ô ngày để thêm, tick ô đầu dòng = thêm (khách sạn tự chọn các đêm ở thành phố của nó).
- Nút **Toàn màn hình** (Esc thu nhỏ): bảng phủ cả cửa sổ, thanh tổng vốn / giá / lợi nhuận dính đáy.
- Domain + test: `src/lib/domain/tick-grid.ts`, `tests/tick-grid.test.ts`; giao diện `quotes/[id]/tick-grid.tsx` (thay TickBoard cũ).
- **Dòng như sheet**: khách sạn 1 dòng / thành phố nghỉ đêm ("Khách sạn · Hà Nội", chọn / đổi khách sạn ngay trong dòng — chỉ KS ở thành phố đó); thành phố chưa có KS hiện ô vàng các đêm cần + ô chọn, chọn xong tự thêm dòng cho các đêm (gộp đêm liền nhau). Hàng KS gắn thành phố theo đa số đêm (`rowCity`, `cityNights`).
- **Tour ghép nhiều ngày** ("Sapa 2 days", "2N1Đ"): đã gồm phòng các đêm giữa và bữa ăn trong tour nên không báo thiếu (`packageDays` ở `tick-grid.ts`, đọc số ngày từ tên).
- **Không cần** theo ô: bấm chấm vàng ở hàng nhóm → nhập lý do → ô thành "không cần" (vòng xám), bấm lại để bỏ đánh dấu. Lưu `quote.coverage_skips` (jsonb `[{ s: nhóm, d: ngày, note, by }]`, migration 0145; chép sang RV mới / booking; bỏ ô ngoài số ngày khi lưu — `cleanSkips`). Gửi khách: còn chỗ thiếu thì cảnh báo "Còn N chỗ…" (`gapSummary`), không chặn.
- **Gom theo Hạng mục / Ngày**: chế độ Ngày = mỗi ngày 1 khối (tiêu đề, bữa bấm được, nơi nghỉ, thiếu / đủ, vốn ngày); mỗi dòng có ô đổi dịch vụ cụ thể, dòng dùng nhiều ngày ghi "cùng dòng N…"; ô thiếu có ô chọn dịch vụ + nút Không cần ngay tại chỗ (Bỏ đánh dấu được); **"+ Dòng cho N"** mở ô tìm danh mục lọc sẵn theo thành phố của ngày để thêm dịch vụ cho ngày đó; lọc Mở hết / Chỉ mở ngày đang xem (mặc định khi > 5 ngày) / Chỉ ngày còn thiếu + dải ô ngày (số + thành phố, ô thiếu viền vàng); ngày thu gọn hiện chip tóm tắt "Xe ✓ · KS gồm · Ăn thiếu"; ô "gồm" / "không cần" hiện xám; khối "Cả tour" cuối.
- **Toàn màn hình**: nút "Khách & cài đặt giá" (ngày đến, số khách / phòng, % LN, tỷ giá, làm tròn) + "Giá theo cỡ nhóm" ở thanh đáy mở bảng cỡ nhóm.
- **Bố cục theo mockup (request / booking, từ danh mục)**: tab Pricing chỉ còn lưới — không thẻ Theo ngày, không cột "Giá báo khách" bên phải. Khối **Chuyến đi & cài đặt giá** (ngày đi, số ngày, khách & phòng (+/−), % lãi, tỷ giá, làm tròn, cọc, phụ thu phòng đơn) **luôn mở ngay dưới hàng tab, ở cả 2 tab** (sửa số ngày khi soạn chương trình không phải sang Tính giá — người dùng chọn 12/2026); toàn màn hình Tính giá vẫn có nút Khách & cài đặt giá (mở sẵn, thu gọn được). Thanh tổng dính đáy: tổng vốn · land / khách · lãi land (✎ mở cài đặt) · theo cỡ nhóm (bấm mở bảng cỡ nhóm) · cảnh báo · chỗ thiếu (bấm nhảy tới); toàn màn hình thêm nút Gửi khách. Lưới: 3 hàng bữa sáng / trưa / tối bấm được (đồng bộ chương trình), chip nghỉ đêm màu theo thành phố, dịch vụ chia tiêu đề theo thành phố của chuyến / miền, ô "Dịch vụ cụ thể" ở mọi dòng (dòng chưa chọn: ô "Chọn…" nét đứt), SL có đơn vị. Mặc định "Cả danh mục" (nhớ trên trình duyệt). Phím F = toàn màn hình. Toàn màn hình: tiêu đề khách · RV · Tính giá, khối cài đặt mở sẵn 1 hàng (Thu gọn được); bảng **Giá theo cỡ nhóm dạng cột** (đoàn này + từng cỡ: phòng, vốn / khách, lãi land, land / khách, tự / sửa tay, phụ thu phòng đơn; ✕ ở đầu cột, xoá có Hoàn tác; + Cỡ nhóm); dòng khách sạn của thành phố mà du thuyền đã phủ hết đêm hiện "gồm"; dòng KS còn đêm chưa có chỗ ngủ ghi "đêm N chưa tick — cùng KS?" + ô vàng; cuối bảng có tổng vốn + chú thích chấm. Tour mẫu và giá tay giữ bố cục cũ.
- **Nhãn ngắn, không gợi ý — cả app** (12/2026): nút / menu ngắn (request: RV đã gửi có nút **Khách chốt** — mỗi request 1 RV chốt (`quote.status = ACCEPTED`, chốt bản khác thì bản cũ về Đã gửi khách, **Bỏ chốt** được; khách bấm xác nhận trên link cũng thành bản chốt; `chooseQuote`); **Tạo booking** ở đầu trang và **Convert thành booking** ở RV đã chốt mở cùng một hộp thoại có ô *Nguồn giá*: RV đã chốt (chọn sẵn; chưa có thì mờ) / Tự nhập giá; server chỉ nhận `quoteId` của RV đã chốt; Lưu bộ lọc, Chuyển request, Gắn request, Chèn link, Đổi trạng thái, Tạo link, Đã huỷ, Mở lại, Bỏ đã trả, Mặc định, Tải file mẫu, Đăng nhập Google, Khoá & soạn tin; Tạo báo giá chỉ còn Từ danh mục / Giá tay); nhãn ô bỏ phần ngoặc giải thích ("(invoice)", "(mỗi dòng 1 …)", "(trên giá bán)", "(như hộ chiếu)"…) — cần thì đặt vào ⓘ (`info`); chữ gợi ý dưới ô (`hint=`) chuyển thành `info=`. Màn báo giá: Preview (Xem như khách) · Gửi báo giá (Gửi khách) · Tin nhắn mẫu (Gửi tin cho khách, icon tin nhắn) · Tin nhắn kèm link · Tạo RV mới · Gửi điều hành · Cập nhật giá · Thay tour mẫu · Lưu làm tour mẫu · Bỏ bản này · Phóng to · Dùng cho request · Tự sinh / Cập nhật · Báo phụ thu · Tính giá · + Dịch vụ · + Dòng · + Ngày / Chèn ngày · + Đoạn mẫu · Cài đặt · Link; tab "Chương trình 3/4" · "Tính giá USD … · thiếu N"; lọc Đã chọn · Thay đổi · Danh mục / Tất cả · 1 ngày · Thiếu / Từng ngày · Tất cả; cột Dịch vụ · Lựa chọn; ô Tiêu đề / Tên tour; thanh đáy Giá hiện tại · Thay đổi · Chênh vốn; bỏ chữ gợi ý dưới ô (chưa có vé, không có, land · vé MB 100%, đồng bộ với Tính giá), câu hướng dẫn trong dải khách xác nhận; mô tả Phần chung vào ⓘ.
- **Thanh báo giá 1 dòng** (12/2026): [revision (≤ 2 bản: nút liền; nhiều hơn: nút thả xuống) · khoá] [Chương trình | Tính giá] … [Đã lưu] [Link cho khách] [⋯] [Gửi khách] [Toàn màn hình]. Bỏ nút trùng: chốt booking / mở booking trên thanh (đã có ở đầu trang request), Gửi tin cho khách (đầu trang có; soạn tin kèm link chương trình ở ⋯), Xem như khách ở dải đã khoá (có ở ⋯), Tạo RV mới từ bản này ở ⋯ (dải đã khoá có Tạo RV mới để sửa); cách tính / nguồn chương trình chuyển vào ⋯ (tour mẫu vẫn có ô chọn). Dải đã gửi khách nằm trên khối Chuyến đi & cài đặt giá.
- **Hàng tab** (mockup): tab thẻ "Chương trình N/M ngày xong" · "Tính giá USD … · N chỗ thiếu", nút Toàn màn hình (phím F) ở cuối hàng tab cho tab đang mở.
- **Booking · Tính giá** (mockup Booking15Full): so dịch vụ của bản đang xem với bản Booking form đã gửi điều hành gần nhất (`diffQuoteVsSent` — ghép loại + tên, trùng ngày trước rồi tới ngày gần nhất, như `planFormFromQuote`: thêm 1 ngày giữa tour là đổi ngày các dòng sau; `opsChangesForQuote` trong `src/lib/data/booking-quote.ts`, tính lại sau mỗi lần tự lưu qua action `quoteOpsChanges`): mỗi dòng có nhãn mới / đổi + tình trạng điều hành; lọc "Chỉ thay đổi" (kèm danh sách dòng cần huỷ); thanh đáy giá đã chốt (giá bán booking / khách / tỷ giá) vs giá theo dịch vụ hiện tại, vốn so với bản chính, số cần đổi / mới / cần huỷ; **Gửi cập nhật cho điều hành** (`pushQuoteToOps`): bản đang xem thành bản chính nếu chưa, Booking form theo bản này, giá bán (nếu chọn) và gửi bản mới (`sendFormVersion`) trong một transaction; dòng mới trên phiếu có sẵn NCC + giá NCC (`mainQuoteServices`). Giá theo bản này khác giá bán booking → hộp thoại bắt chọn **Giữ giá bán** (công ty chịu chênh) hoặc **Cập nhật giá bán theo RV** — sales phụ trách chọn được cả sau khi đã gửi điều hành; ghi nhật ký booking (`price.keep` / `price.from_quote`, trước / sau). Invoice đã tạo không tự đổi. Giá bán booking vẫn **lưu cứng** (không tự tính theo dịch vụ — invoice, tiền thu, hoa hồng, lãi tour dựa trên số đã thoả thuận); lệch với RV chính thì Tổng quan booking + Invoice hiện dòng cảnh báo *Giá bán khác RVn chính* · **Cập nhật** / **Giữ** (`PriceDriftBanner`, `src/lib/domain/price-drift.ts`, action `resolvePriceDrift`; Giữ ghi `price.keep` kèm quoteId + số, cảnh báo hiện lại khi giá RV chính hoặc giá bán đổi; ẩn khi booking huỷ / đã Hoàn tất tour). Booking chưa gửi điều hành thì không có phần so sánh.
- **Booking · Chương trình** (mockup Booking15Content): so với bản khách đã xác nhận (không có thì bản chính, rồi bản đã gửi mới nhất) — `programChanges` (`src/lib/domain/program-diff.ts`): ngày mới (thêm dịch vụ / ngày) · đổi (sửa nội dung, nơi nghỉ, đổi dịch vụ) · bỏ N; dải "Ngày này đã đổi so với RVx" + đổi khách sạn mà nội dung còn tên cũ → *Thay bằng tên mới* / *Giữ nguyên*; Phần chung "đổi" khi mở đầu / các đoạn khác; cột phải dịch vụ theo phiếu điều tour + "Chưa gửi khách · N ngày đổi"; toàn màn hình: So sánh (mở bản gốc) · Gửi khách · Gửi điều hành; dòng Giá ở Phần chung: đã chốt vs hiện tại + "Báo khách phụ thu?".
- **Nội dung ngày** (`quotes/[id]/day-content.tsx`): thanh B / I / • Danh sách / + Đoạn có sẵn (gợi ý từ dịch vụ trong ngày + nội dung tour ½ / 1 ngày) / + Ảnh, đếm từ. Định dạng gọn lưu trong chữ (`**đậm**`, `*nghiêng*`, dòng `- `), nhiều ảnh lưu trong cột `image_url` sẵn có — mỗi dòng `https://… | Chú thích` (bản cũ 1 link vẫn đọc được; không migration; mọi đường chép tự mang theo) — `parseDayImages`, `richBlocks`, `richInline` (`program.ts`); trang khách (`program-view.tsx`) hiện định dạng + ảnh có chú thích.
- **Bao gồm tự sinh từ Tính giá** (`includedFromLines`): mỗi nhóm dịch vụ 1 đoạn tiếng Anh có tiêu đề cố định (Accommodation, Cruise, Meals… — `AUTO_INCLUDED_TITLES`); đoạn có tiêu đề này là đoạn tự sinh — *Tự sinh / Cập nhật từ Tính giá* thay các đoạn đó, đoạn tự thêm giữ nguyên; nhãn "tự sinh từ Tính giá · N dòng" (vàng khi đã cũ so với dịch vụ).
- **Tour mẫu** (mockup Tour15Full / Tour15Content): cùng tab Chương trình / Tính giá + lưới + 3 cột (cột N1…N15, "không có ngày tháng"); chip "Xem thử với ngày · khách · phòng"; thanh đáy "Giá từ (USD / khách)" theo cỡ đoàn + Cỡ nhóm (bảng giá từ) + **Dùng cho request…** (`useTourForRequest`: ghi tour vào Ref package + tạo RV mới dựng từ tour, `createQuote(…, tourId)`) + Lưu tour mẫu; đầu trang "dùng trong N request · M booking" + "Giá kiểm lại N ngày trước · Cập nhật giá" (`tour_product.price_checked_at`, ghi khi lưu sau khi bấm Cập nhật giá); Phần chung của tour có thông tin tour + **Gợi ý thời điểm · nhãn tìm kiếm** (`season_note`, `tags`); thẻ "Đang dùng tour này". Migration db/0146.
- **Từng ngày / Cả chương trình** (tab Chương trình, nhớ trên trình duyệt): Cả chương trình = mọi ngày xếp dọc, sửa tại chỗ (tiêu đề · nơi nghỉ · bữa · nội dung + ảnh), nhãn đổi / thiếu dịch vụ theo ngày; bấm ngày ở cột trái → cuộn tới ngày đó; Phần chung ở cuối.
- **Itinerary 3 cột** (`quotes/[id]/program-studio.tsx`, tab Chương trình bản soạn trong app; không còn khối Tên tour / Chuyến đi phía trên — tên tour ở Phần chung, ngày đến / số ngày ở chip cài đặt của Tính giá): trái = các ngày (✓ / ngắn — mô tả < 120 ký tự / trống, "thiếu DV") + mục Phần chung, giữa = soạn 1 ngày (tiêu đề, nghỉ đêm, bữa đồng bộ Tính giá, nội dung có đếm từ + gợi ý từ danh mục, ảnh; menu ⋯ chèn / xoá ngày) hoặc Phần chung (mở đầu, ảnh bìa, các đoạn Bao gồm…), thẻ Phần chung dưới trình soạn ngày (tên tour · mở đầu · ảnh bìa, Bao gồm, Không bao gồm, Chuẩn bị · Chính sách, Giá gửi khách + Mở Tính giá), phải = thanh hẹp "N DV" / "N gợi ý" (bấm xem dịch vụ của ngày / chỗ thiếu); toàn màn hình: thanh trên có tên khách · RV, chuyển Chương trình / Tính giá, "Còn N việc" (ngày trống / ngắn + chỗ thiếu dịch vụ), Gửi khách; cột phải rộng = dịch vụ ngày từ Tính giá (Sửa ở Tính giá) + đối chiếu nội dung ↔ dịch vụ (từ khoá tiếng Anh theo nhóm) + ngày còn trống / ngắn tiếp theo (Mở N…); Toàn màn hình (Alt + ↑ / ↓ chuyển ngày). Điện thoại: danh sách ngày thành dải cuộn ngang.
- **Booking** (bản chính, đã gửi điều hành): mỗi dòng có nhãn tình trạng phiếu điều tour (Đã xác nhận / Đã gửi yêu cầu / Chưa đặt / Cần đổi · huỷ / Chưa có ở phiếu) — khớp `ops_service.quote_line_id`, không có thì cùng sản phẩm + ngày.
- **Tour mẫu**: cột N1, N2… không có ngày tháng; chỗ thiếu ghi "báo giá chép từ tour cũng thiếu"; không có "không cần" theo ô.

Ghi chú D2b (giá tay):
- **(12/2026) Chỉ dùng ở booking**: bản của request chỉ *Từ danh mục* + chương trình soạn trong app (không giá tay, không link ngoài) — để chống sót dịch vụ / chốt ra được Phiếu điều tour. Giá tay + link ngoài để nhập booking chốt ngoài app. Bản cũ của request đang là giá tay / link vẫn xem, sửa, chốt được; tạo RV mới từ bản đó thì về từ danh mục + soạn trong app (giữ ngày, nội dung; giá cỡ nhóm tính lại). Server chặn ở `createQuote` / `saveQuote` (`allowedPricingModes`, `allowedItinerarySources` — `src/lib/domain/quote-owner.ts`).
- Bấm "Soạn báo giá" / "Tạo báo giá" chọn *Tính giá từ danh mục* hoặc *Giá tay*; bản nháp đổi được cách tính. Giá tay ẩn % lợi nhuận và dòng dịch vụ danh mục (dòng cũ giữ lại, không tính giá).
- Hạng mục giá tay → ô giá bán booking khi chốt: Land tour VN, Land tour nước ngoài, Vé máy bay; **Khác gộp vào Land tour VN**. USD quy VND theo tỷ giá của báo giá; sales sửa được mọi ô trước khi bấm "Tạo booking".
- Chốt từ bản giá tay **không sinh dòng Phiếu điều tour** (không có dịch vụ danh mục) — điều hành tự thêm. Bản giá tay không có giá vốn; `quote.total_price / price_per_pax` lưu số quy đổi VND để danh sách / báo cáo dùng chung.
- Bảng giá trên chương trình: giá tay hiện đúng các dòng + dòng Total (/ khách nếu mọi dòng tính / khách cho cả đoàn, ngược lại tổng đoàn); từ danh mục gộp land tour / tour nước ngoài / vé máy bay theo USD / khách, không lộ giá vốn, chỉ 1 nhóm thì chỉ hiện Total.
- **Giá theo cỡ nhóm** (đợt 2): ngoài nhóm đang báo, thêm tối đa 8 cỡ nhóm (gợi ý 2 / 4 / 6 / 8 / 10…). Giá trong bảng là **land tour / khách**; vé máy bay tính / khách nên không đổi theo cỡ nhóm.
  - Từ danh mục: app **tự tính lại lúc lưu** (snapshot, bản đã gửi không đổi khi danh mục đổi giá): dòng theo khách / vé / bữa có SL = số khách đang báo → SL mới; phòng/đêm có SL = số phòng → ceil(n / 2); SL sửa tay giữ nguyên; giá vốn chọn lại theo khoảng khách của danh mục cho dòng đang đúng giá danh mục, dòng sửa tay / chưa cập nhật giá giữ nguyên (cỡ nhóm luôn cùng mặt bằng với nhóm đang báo); dịch vụ chưa có giá cho cỡ đó (vd. xe lớn hơn chưa có định mức) → cỡ nhóm báo thiếu giá, không hiện cho khách; % LN land = % đang báo + chênh mức tối thiểu theo cỡ nhóm. Sales "Sửa tay" được (hiện % LN tương ứng), "Tự tính" để quay lại. Trước khi gửi: cảnh báo cỡ nhóm lỗ, lãi dưới mức, đoàn đông đắt hơn đoàn ít (`tierWarnings`).
  - Giá tay: sales nhập giá land tour / khách từng cỡ nhóm (đơn vị của báo giá). Đổi cách tính giá thì giá cỡ nhóm tính / nhập lại.
  - Chương trình: mỗi cỡ nhóm 1 dòng "Land tour – group of n" (nhóm đang báo tô đậm, "your group"), vé máy bay 1 dòng, dòng "Total package – group of n" cho nhóm đang báo.
  - Chốt booking: số khách nhập khớp 1 cỡ nhóm → gợi ý "Dùng giá nhóm n khách" (land = giá × n × tỷ giá; tour nước ngoài, vé máy bay giữ mức / khách của nhóm đang báo); không khớp → cảnh báo kiểm tra lại giá. Từ danh mục: chốt khác số khách hoặc ngày đến → bản chính của booking, Booking form và Phiếu điều tour tính lại dịch vụ, số phòng, loại xe, giá vốn, % lãi cho chuyến thật (`quoteForTrip`), giá bán trên bản chính = giá vừa chốt (vốn đổi thì % lãi land đổi, `marginForPrice`) nên khách mở lại link thấy đúng giá đã đồng ý; chốt dưới vốn thì giữ giá tính lại và hiện cảnh báo lệch giá. Bản của request giữ nguyên. Báo khách bằng USD và booking tính USD: số USD giữ đúng như đã báo dù tỷ giá booking khác tỷ giá báo giá (`pricesInBooking`).
  - Migration 0112: `quote.pax_tiers` (jsonb `[{ pax, price, auto }]`). Domain: `src/lib/domain/quote-tiers.ts`.
- Migration 0111: `quote.pricing_mode` (CATALOG / MANUAL), `currency` (USD / VND; INR từ 0119), `price_lines` (jsonb). Domain: `src/lib/domain/quote-price.ts`.

Ghi chú D4:
- Khách xác nhận chỉ là ý định — booking vẫn do sales tạo sau khi liên hệ nhận cọc. Không xác nhận được khi bản đã có RV mới, đã hết hạn, hoặc không còn ở trạng thái "Đã gửi khách".
- Giá bán booking từ báo giá: vé MB, tour nước ngoài = giá / khách khách thấy × số khách; land tour VN = tổng − 2 phần kia (`bookingPricesFromQuote`).
- Dòng Phiếu điều tour từ báo giá: ngày = ngày đến + (ngày thứ n − 1); phòng/đêm có ngày trả phòng; số lượng = SL × số lần; giữ `quote_line_id` để so vốn.
- Migration 0010: cột xác nhận trên `quote`, thông báo `QUOTE_CONFIRMED`, khoá ngoại `ops_service.quote_line_id`.

Ghi chú D3:
- Link khách: `/p/{mã 24 ký tự}` — không cần đăng nhập, có `noindex`; tắt link thì mã cũ hết hiệu lực. Bản cũ hiện thông báo "đã có bản mới" khi có RV mới đã gửi.
- Word (12/2026): `/api/quotes/<id>/docx`, chỉ nhân viên xem được báo giá đó (khách chỉ tải PDF); logo và chân trang ở mọi trang, font Poppins như file Drive; ảnh không tải được thì bỏ qua; ghi `audit_log` `export.docx`.
- PDF: nút "PDF" in trang (A4) — cùng một mẫu với link nên luôn giống nhau. Tên file mặc định theo tiêu đề trang "EmoAsia Travel - {Tour} - {Code} - RV{n}".
- Lượt xem chỉ tính khi người mở **không** đăng nhập app; lần đầu: ghi Hoạt động "Khách mở chương trình" + thông báo cho sales phụ trách.
- Hạn báo giá: đặt tay, hoặc ngày gửi + `quoteValidDays` (Thông số kinh doanh, mặc định 14). Quá hạn thì chương trình nhắc khách xác nhận lại giá.
- WhatsApp trên chương trình: số của sales (Quản trị › Người dùng) hoặc số công ty. Tên hiển thị bỏ phần ghi chú trong ngoặc.
- Ảnh từng ngày: dán / kéo thả / tải lên vào kho ảnh Supabase Storage, hoặc dán link — [`IMAGES.md`](IMAGES.md). Thư viện chọn lại ảnh cũ: để sau.
- Bảng `content_block`, `quote_block`; cột mới trên `quote`, `quote_day`, `app_user.whatsapp`; thông báo loại `QUOTE_VIEWED` (migration 0009).

Ghi chú D2:
- Giá bán nhóm = giá vốn × (1 + % lãi) — % tính trên vốn như sheet. Giá / khách làm tròn thường theo tiền tệ báo khách; tổng = giá / khách × số khách.
- ~~Đã chốt (D15): dùng % trên giá bán ở mọi nơi~~ → 12/2026 đổi: báo giá dùng % trên vốn như sheet; ô nhập ghi "(trên vốn)" và hiện số tương ứng trên giá bán. Booking và báo cáo vẫn % trên giá bán.
- Mặc định % lợi nhuận land theo số khách (17 / 15 / 12), vé MB 8%, tour nước ngoài 10%, tỷ giá lấy từ Thông số kinh doanh; cảnh báo khi land thấp hơn mức tối thiểu hoặc có dòng chưa có giá.
- Lưu cả báo giá một lần (Ctrl+S), chặn lưu đè khi người khác vừa lưu. Gửi khách: khoá bản đó, ghi ngày gửi báo giá vào request và chuyển request sang "Đã gửi báo giá".
- Quyền: sales phụ trách request, Sales Manager, Quản lý, Admin soạn; điều hành xem khi chuyến đi đã có booking; Marketing không thấy.
- Bảng `quote`, `quote_day`, `quote_line` (migration 0008); khoá ngoại `booking.accepted_quote_id`.

Ghi chú D1:
- Chọn giá: lọc theo ngày + loại ngày + số khách, rồi lấy dòng cụ thể nhất (Tết > Cao điểm > Thường; có phân biệt ngày; có khoảng khách; bắt đầu muộn hơn).
- Cuối tuần: phòng/đêm tính đêm thứ Sáu & thứ Bảy; đơn vị khác tính thứ Bảy & Chủ nhật.
- Quyền (đổi 12/2026): Quản lý và Admin sửa sản phẩm, giá và nhà cung cấp; Sales Manager chỉ xem; điều hành cùng sửa nhà cung cấp; thư viện nội dung chương trình: Sales Manager, Quản lý, Admin; mọi vai trò trừ Marketing xem được. Mọi lần sửa giá ghi lịch sử kèm tên người sửa.
- Bảng `supplier`, `product`, `product_price` (migration 0007); `ops_service.supplier_id/product_id` có khoá ngoại.

Ghi chú C:
- Cron `/api/cron/daily` chạy 00:07 giờ VN, xác thực bằng biến `CRON_SECRET` (chỉ trên Vercel). Chỉ dọn nhật ký thay đổi bảng (db/0165); trạng thái booking không còn tự chuyển, các chặng suy ra từ tiền + ngày — [`BOOKING.md`](BOOKING.md).
- Mẫu tin mở WhatsApp (wa.me) / ứng dụng email của người dùng với nội dung soạn sẵn — chưa gửi thẳng từ server (đó là phần E).
- Bộ lọc bảng lưu trên trình duyệt của từng người (localStorage).
- Bảng `message_template`, `message_log` (migration 0006).

Ghi chú A2:
- "Hôm nay" là trang chủ (`/`); dashboard số liệu chuyển sang `/overview`.
- Kanban chỉ đọc: thẻ tự chuyển cột theo dữ liệu (báo giá, chốt, gửi điều hành, ngày đi) vì mỗi bước chuyển cần nhập thông tin (giá, cọc…) — kéo thả sẽ bỏ qua các bước đó.
- @nhắc tên chỉ gợi ý người **xem được** chuyến đi đó; thông báo lưu ở `app.notification`, tự đánh dấu đã đọc khi mở chuyến đi.

Song song giai đoạn 6: **người phụ trách sản phẩm** làm sạch danh mục & giá (≈1–2 tuần công).

---

## 10. Câu hỏi còn mở

Không còn câu hỏi chặn MVP. Các chi tiết nhỏ (ngưỡng margin cao, danh sách nguồn lead, phương thức thanh toán) cấu hình được trong app.

Cần trước giai đoạn 7 (không chặn MVP):
- Bộ nhận diện EmoAsia: logo (file gốc), màu, font nếu có; ảnh điểm đến/khách sạn công ty được phép dùng.

> Lưu ý bảo mật: sheet `Manage Users` đang lưu mật khẩu email công ty dạng chữ thường. Nên đổi các mật khẩu đó và xoá cột Password.

## D19 — Lead hay Khách hàng (tự tính, không nhập tay)

- **Lead**: người chỉ có request, chưa chốt booking nào (kể cả request đã đóng hoặc booking đã huỷ).
- **Khách hàng**: có ít nhất 1 booking không huỷ.
- Tính bằng `customerKind` / `customerKindOf` (`src/lib/domain/customer.ts`, có test), hiện bằng `CustomerKindBadge`: trang Khách hàng (cột + bộ lọc "Loại"), hồ sơ khách, thẻ "Thông tin khách" của request / booking, gợi ý trùng ở trang Pancake Leads.
- **Khách quay lại** (nhãn, ô số, bộ lọc ở trang Khách hàng) = đã đặt từ 2 booking không huỷ; hỏi nhiều lần mà chưa mua thì ghi "Đã hỏi N lần" (`returningLabel`, `customerHistory`).
- Hồ sơ khách sửa ở trang chi tiết (`src/app/actions/customers.ts`): sales sửa khách của mình; **Gộp hồ sơ** / xoá hồ sơ chưa có chuyến: Sales Manager trở lên, nhật ký giữ đủ nội dung để hoàn tác. SĐT / email trùng khách khác thì không lưu, bảo gộp.
- Ai xem được khách (`canSeeCustomer`): phụ trách request **hoặc** sales chính / hỗ trợ của booking (nhận bàn giao là mở được); tiền của booking không còn thuộc mình thì ẩn.

## D24 — Itinerary & Pricing, revision chính, Booking form có phiên bản (12/2026)

Mục tiêu: sales tập trung **chiết tính giá**; điều hành coi **Booking form là nguồn tin cậy**; app dễ dùng nhất, ít nút nhất. Mockup đã duyệt 14/12/2026 (canvas thiết kế riêng, không để trong repo).

### Itinerary & Pricing (request và booking dùng chung 1 màn)

- Tab "Chương trình" đổi tên **Itinerary & Pricing** (request: `/requests/<id>/quotes`, booking: `/bookings/<id>/quotes`; cùng `quote-editor.tsx`, `trip-view.tsx` theo `scope`).
- Hàng trên cùng: **chọn revision** (ô bấm RV1 · RV2 · …; booking ghi "chốt từ request" + nhãn "chính"), chữ "Đã lưu", menu **···** (Dùng làm revision chính · Xem như khách · Revision mới · Cập nhật giá danh mục · Đánh dấu không dùng), **1 nút chính**: Gửi khách (request: khách đã xác nhận → **Chốt booking**). Xem revision không phải chính → 1 dòng "Đang xem RV3 · revision chính là RV2".
- 2 tab cấp 1, trên tab có tóm tắt (Itinerary *4/4 ngày*, Pricing *giá / khách*):
  - **Itinerary** — chọn nguồn: *Itinerary builder* (tên, lời mở đầu, từng ngày: tiêu đề · điểm đến · bữa · đoạn văn · ảnh; bao gồm / không bao gồm / điều khoản gập lại; nội dung ngày **tự điền từ danh mục** khi chọn dịch vụ ở Pricing; ngày trống chỉ hiện chữ "Trống"; chèn từ tour mẫu / thêm ảnh nằm trong ··· của ngày) **hoặc** *Link ngoài (Drive)* (dán link là tự lưu, thẻ xem trước, số ngày + tên). Link ngoài và giá tay (12/2026) chỉ ở bản của booking — request chỉ builder + từ danh mục. Tiêu đề / điểm đến / bữa sửa ở Itinerary, Pricing chỉ hiện.
  - **Pricing** — chọn *Từ danh mục* (2 cách xem: **Theo ngày** — mỗi ngày 1 dòng tiêu đề + bảng dịch vụ có cột **Giá DM** cạnh **Giá vốn**; **Bảng tick** — 1 hàng lọc (tìm, Đã chọn / Tất cả, Miền), mỗi nhóm 1 bảng + tổng nhóm, dòng chưa tick chỉ tên + giá xám, "tự tính" là nhãn nhỏ, cảnh báo thiếu chỗ là chữ cam dưới dòng; **không** còn "Chương trình theo ngày" dưới bảng) hoặc *Tính tay* (bảng hạng mục như giá tay hiện nay). Cột phải luôn có giá / khách, vốn – bán – lợi nhuận, % LN, "N điểm cần rà" (link nhảy tới dòng). Giá theo cỡ nhóm, dịch vụ chung ở cuối tab.
- Nguồn Itinerary và cách tính Pricing chọn **theo từng revision**.

### Revision chính (thay "chương trình chính")

> 12/2026: không còn khái niệm "chương trình chính" cho file ngoài — booking có **bất kỳ** link Tài liệu loại Chương trình (kể cả link import) là có chương trình (thẻ Itinerary · link ngoài, checklist bàn giao); nhiều link thì lấy link thêm sau cùng. Đã bỏ action `setProgramDoc` và cờ `main` khi thêm link.

- Chỉ còn **revision chính** = `booking.accepted_quote_id`. Tự đặt khi chốt (bản được chép từ request — D23). Đổi: ··· › *Dùng RVn làm revision chính* → hộp xác nhận nêu giá bán đổi bao nhiêu + Booking form cập nhật ra sao (n thêm · n đổi · n bỏ) — các thay đổi vào Booking form như sales sửa tay, vẫn phải *Gửi cập nhật*.
- Link chương trình làm ngoài app = nguồn Itinerary của revision (`quote.itinerary_url`). Bỏ `booking.program_doc_id` (để lại cột, không dùng), bỏ ô tick "chương trình chính" khi thêm link Tài liệu và thẻ `ProgramDocCard`; Tài liệu chỉ còn là nơi lưu file.
- Bàn giao điều hành: revision chính có Itinerary (đủ ngày hoặc có link) + Pricing.

### Booking form — bản chụp có phiên bản, không có giá

- **Tự tạo lúc chốt** từ dịch vụ của revision chính (như `opsServicesFromQuote` hiện nay: ngày, loại, vùng, mô tả gồm hạng phòng / loại xe, số lượng, ghi chú). Revision tính tay → Booking form trống, sales nhập.
- **Không có giá** (sales làm việc ở Booking form không xem giá). Sửa Booking form **không** đổi Pricing; sửa Pricing **không** tự đổi Booking form (trừ khi đổi revision chính — hộp xác nhận ở trên).
- Sales sửa thoải mái: dịch vụ, ngày, số lượng, chi tiết, ghi chú cho điều hành, dòng phát sinh (quà tặng…), ghi chú chung. Dòng có nhãn **ĐÃ SỬA / MỚI / BỎ** so với bản đã gửi gần nhất; dòng đã đặt NCC bị sửa / bỏ → chữ đỏ "Đã đặt với NCC — gửi xong, điều hành sẽ đổi / huỷ" (không chặn). Khách / chuyến bay / rooming hiện ở cột phải (sửa ở tab của chúng).
- **Gửi điều hành** tạo **v1**; sau đó dải "N thay đổi chưa gửi · điều hành đang làm theo v1" + nút **Gửi cập nhật v2**. Mỗi bản lưu nguyên nội dung (snapshot) + người / giờ gửi.
- Điều hành mở Booking form thấy bản mới nhất đã gửi: tóm tắt "n đổi · n mới · n bỏ · n dòng đã đặt cần xử lý với NCC", thay đổi tô ngay trong bảng (cũ gạch → mới đậm; mới nền xanh nhạt; bỏ nền đỏ nhạt). Không có nút "Đã nhận" — điều hành nhận thông báo.

### Phiếu điều tour khi nhận bản mới

| Thay đổi trong bản gửi | Dòng ở Phiếu điều tour **chưa đặt** (`PENDING`) | Dòng **đã gửi NCC / giữ chỗ / đã đặt / đã trả tiền** |
|---|---|---|
| Dòng mới | Tự thêm, `PENDING` | — |
| Đổi (ngày, SL, loại xe, hạng phòng, chi tiết, ghi chú) | Tự cập nhật | Gắn **Cần đổi** (giữ thông tin đã đặt, hiện giá trị mới) → nút *Đã đổi* |
| Bỏ dòng | Tự huỷ | Gắn **Cần huỷ** → ô phí huỷ + nút *Đã huỷ* (phí huỷ ghi như dòng `CANCELLATION` hiện có) |

- Khối **Cần xử lý với NCC** ở đầu Phiếu điều tour; cùng các việc đó + "Booking form mới" đứng đầu **Hôm nay** của điều hành phụ trách. Còn dòng Cần đổi / Cần huỷ thì chưa *Hoàn tất tour*. Sales thấy tình trạng Cần đổi / Cần huỷ ở cột "Đặt NCC" của Booking form.
- Lãi: không so ở Booking form. Phiếu điều tour giữ cột *Giá đặt* / *Vốn báo giá* (`compareCosts`, rẻ hơn = số xanh) + dòng Giá bán · Lãi thực tạm tính.
- Dịch vụ phát sinh sau chốt sales thêm ở Booking form (không còn tab "Yêu cầu dịch vụ" riêng — Booking form thay nó).

### Dữ liệu (chỉ cộng thêm)

- `quote.itinerary_source` (`BUILDER` | `LINK`, mặc định `BUILDER`), `quote.itinerary_url`. Booking đang có `program_doc_id` → chép link sang revision chính (chưa có revision → tạo 1 revision dạng link); ghi `audit_log`.
- `booking_form_item` — dòng nháp sales sửa (booking_id, ngày / check-out, loại, vùng, mô tả, chi tiết, SL, ghi chú, `quote_line_id` nguồn, `sort`, `removed`); `booking_form_version` — (booking_id, `version`, `items` jsonb, `note`, `sent_at`, `sent_by`, `from_quote_id`); `booking.form_note` (ghi chú chung).
- `ops_service.form_item_id` (nối dòng Booking form), `ops_service.pending_action` (`CHANGE` | `CANCEL` | null) + `pending_detail` jsonb (giá trị mới / bản gửi).
- Production đang là dữ liệu thử: booking cũ → tạo `booking_form_item` từ `ops_service` hiện có + v1 "đã gửi" nếu booking đã gửi điều hành. Nói rõ trước khi chạy.

### Kế hoạch làm (mỗi đợt 1 PR → `develop`, kiểm tra Playwright 1440 / 390)

> **Đã làm 12/2026**: đợt 0–5 (db/0142 `quote.itinerary_*`, db/0143 Booking form + `ops_service.form_item_id` / `pending_*`). Booking form chưa có cột phải khách / chuyến bay / rooming (xem ở tab riêng).

| Đợt | Nội dung | Migration |
|---|---|---|
| 0 | **Giao diện chung (D25)**: token `globals.css`, sidebar chữ, `PageHeader` 1 nút chính + ···, chấm trạng thái thay badge nền, `DataTable` lọc 1 hàng + "Lọc thêm" + dải tóm tắt, `StatCard` → dải số; áp cho Hôm nay, Bookings, Requests, Booking Tổng quan; bỏ emoji ở thông báo | Không |
| 1 | **Itinerary & Pricing (giao diện)**: đổi tên tab, hàng chọn revision + ···, 2 tab Itinerary / Pricing, Theo ngày + Bảng tick gọn, nội dung ngày chuyển sang Itinerary, tự điền nội dung từ danh mục; request + booking | Không |
| 2 | **Itinerary link + revision chính**: nguồn Itinerary theo revision, bỏ "chương trình chính" / `ProgramDocCard`, hộp *Dùng làm revision chính*, kiểm tra bàn giao mới | `quote.itinerary_*` + chép `program_doc_id` |
| 3 | **Booking form có phiên bản**: tab Booking form (thay "Yêu cầu dịch vụ"), tự tạo lúc chốt, nhãn ĐÃ SỬA / MỚI / BỎ, Gửi điều hành / Gửi cập nhật, màn bản đã gửi cho điều hành | `booking_form_item`, `booking_form_version`, `booking.form_note`, `ops_service.form_item_id` + chuyển dữ liệu |
| 4 | **Phiếu điều tour nhận bản mới**: áp thay đổi (tự cập nhật / Cần đổi / Cần huỷ), khối Cần xử lý, Hôm nay điều hành, chặn Hoàn tất tour, thông báo | `ops_service.pending_*` |
| 5 | Trang riêng của request (Tổng quan, Follow-up, Tài liệu) theo D25; rà 390px; cập nhật CLAUDE.md / docs | Không |

Thứ tự: 0 và 1 độc lập (làm trước, không đổi dữ liệu); 2 → 3 → 4 nối tiếp. Mỗi đợt có test domain (`tests/`) cho phần tính toán: dựng Booking form từ revision, so 2 bản (thêm / đổi / bỏ), áp thay đổi lên Phiếu điều tour theo trạng thái.

## D25 — Giao diện gọn, ít nút (12/2026)

- Giữ **shadcn/ui + Tailwind** (không đổi thư viện); đổi token và component dùng chung để cả app đổi theo.
- **Màu**: nền trắng ngà / trắng, chữ gần đen, xám ấm cho chữ phụ (đạt 4.5:1); **1 màu nhấn** teal chỉ cho nút chính, link, mục đang chọn. Đỏ / cam chỉ cho quá hạn / cần xử lý; trạng thái = **chấm màu + chữ**.
- **Bố cục**: mỗi trang 1 tiêu đề + 1 dòng thông tin + **1 nút chính**; thao tác khác trong "···"; không lồng thẻ trong thẻ, phân khối bằng đường kẻ mảnh; số liệu thành 1 dải thay nhiều thẻ; bảng dòng 44–48px, mã phụ (số booking) là chữ nhỏ dưới tên; danh sách lọc 1 hàng + "Lọc thêm".
- **Giá tay & link ngoài cùng bố cục** (12/2026): khối *Chuyến đi & cài đặt giá* luôn mở dưới hàng tab ở mọi bản, 2 hàng: chuyến đi (ngày đi, số ngày, người lớn, trẻ em, phòng — ô số nhập thẳng; giá tay không có phòng — ghi chú nội bộ) · cài đặt giá (lãi / đơn vị giá, tỷ giá, cọc, phụ thu phòng đơn) — bỏ ô Làm tròn (giá trị cũ của bản vẫn giữ); bản của booking có hàng riêng ngay dưới khối, theo tab: **Chương trình: Soạn trong app | Link ngoài** / **Cách tính: Danh mục | Giá tay** (không còn trong menu ⋯; bản khoá chỉ hiện, không bấm) (giá tay: Đơn vị giá thay 3 ô % lãi, không có Làm tròn; phụ thu phòng đơn theo đơn vị giá; thêm ô Ghi chú nội bộ cho mọi bản); Tính giá của giá tay: Bảng giá + Giá theo cỡ nhóm full width, không cột giá bên phải, thanh tổng tối dính đáy (`ManualFooter`: giá đã chốt / giá hiện tại ở booking, tổng đoàn, / khách, quy đổi VND, phụ thu phòng đơn); Chương trình của giá tay: không có cột DV / gợi ý theo dịch vụ (`ProgramStudio noServices`); Chương trình *Link ngoài*: 1 khối Link chương trình + Tên tour (ngày / số ngày ở khối cài đặt).
- **Bảng tick — dòng tự nhập** (12/2026): cuối mỗi nhóm có nút *Tự nhập …*; khi đang gõ ở ô tìm, dưới kết quả có *Tự nhập vào nhóm [chọn] · Thêm “chữ đang gõ”* — dòng mới mang sẵn tên, hiện ngay cả khi không khớp bộ lọc tìm, con trỏ ở ô Đơn giá. Tìm cũng ra khách sạn đã chọn.
- **Bảng tick — danh mục chưa có dịch vụ** (12/2026): ô chọn ở dòng khách sạn của thành phố / ô thiếu không còn bị khoá khi danh mục chưa có — chọn KS ở nơi khác (nhóm *KS nơi khác*) hoặc **+ Nhập tay** (dòng tự nhập: khách sạn phủ các đêm còn trống ở thành phố đó, dịch vụ khác ở ngày đó; điền tên + giá vốn ngay trên lưới). Nhãn dưới ô số lượng: **tự tính** (= số tự tính theo khách / phòng / ngày, đổi theo cài đặt) / **sửa tay** (khác số tự tính, giữ nguyên).
- **Overnight + Destinations** (12/2026, db/0147): mỗi ngày có *Overnight* (`quote_day.city_id`, 1 thành phố nghỉ đêm; ngày cuối cũng chọn được như các ngày khác — khách sạn vẫn chỉ tính đêm trước ngày cuối) và *Destinations* (`dest_city_ids`, nhiều thành phố đi trong ngày, vd. Huế + Đà Nẵng). Lọc dịch vụ (ô thêm dịch vụ của ngày, ô thiếu, "Cả danh mục") theo Destinations ∪ Overnight; khách sạn chỉ theo Overnight. Chép theo tour mẫu ↔ báo giá ↔ booking; chèn 1 ngày tour khác thành phố thì thêm thành phố đó vào Destinations.
- **Dòng hiện sẵn = sheet** (12/2026): bảng chỉ hiện dịch vụ có `quote_sort`; không còn hàng *Hiện thêm N dịch vụ ít dùng*, dịch vụ khác gõ tìm mới ra. **Tick sẵn** (`product.quote_default`, db/0208, ô *Tick sẵn ở báo giá mới* ở trang dịch vụ): nước và *Phụ thu khác* tự có ở báo giá mới từ bản trống / tour mẫu / báo giá khác (`defaultLines`), không thêm khi chép RV của chính chuyến đó. **Nước** tính theo số ngày guide đi cả ngày như sheet, chưa có guide thì theo số ngày tour.
- **Đón / tiễn sân bay** là 2 dòng như sheet (db/0209): 6 tuyến hiện sẵn (Nội Bài, Đà Nẵng, Hội An, Huế, Tân Sơn Nhất, Phú Quốc trung tâm) tách thành tuyến *Đón* và tuyến *Tiễn* (mã thêm `-OUT`); giá 2 chiều sửa riêng. Tick Đón tự lấy ngày tới, Tiễn tự lấy ngày rời miền đó. Tuyến không hiện sẵn (khu xa, ga) vẫn là 1 tuyến Đón/tiễn.
- **Tự chọn ngày khi tick** (12/2026, `suggestDays` ở `auto-days.ts`, đối chiếu file tính giá thật 7 khách 7 ngày): danh mục chưa gắn thành phố (vé, tour ghép, bữa ăn) thì suy từ tên theo địa danh trong `app.city.aliases` (db/0207); nơi đi trong ngày không ngủ lại nhận từ tiêu đề ngày ("Ninh Binh day trip"); hai dịch vụ cùng ở Sapa thì ngày có tiêu đề nhắc đúng điểm. Guide cả ngày: ngày có xe riêng, bỏ ngày tour ghép và ngày đã có guide; guide đón / tiễn: ngày đầu + cuối; bữa ăn: ngày chương trình có trưa / tối mà chưa ai lo. Không đoán được → *Chưa chọn*, không gán bừa. Tips = số ngày **khác nhau** có guide (`guideDays`), hai loại guide cùng ngày không cộng dồn.
- **Ghi chú danh mục** (`rule_note`) chỉ hiện trong ⓘ cạnh tên, không in ra dòng (dài, lặp ở nhiều dòng). Sửa bảng này phải thử với tên dịch vụ dài như thật, không chỉ dữ liệu mẫu.
- **Dịch vụ nhiều loại = 1 dòng có ô chọn loại** như sheet (12/2026, `variantGroups` ở `quote-auto.ts`): các dịch vụ cùng nhóm, miền, cùng phần tên trước " · " ("Tour ghép tàu Hạ Long 1 ngày · Symphony (5*)", "… · Cozy") gom 1 dòng ở bảng tính giá. Chỉ là cách hiện: danh mục vẫn 2 cấp, mỗi loại 1 dịch vụ, `quote_line` trỏ đúng dịch vụ. Chọn loại ở ô *Chọn loại (13)* là thêm dòng (tick thì mở ô đó, không tự lấy loại đầu), giá ghi *từ …*; gõ tìm chỉ ra loại khớp chưa dùng, thêm được loại thứ 2 của cùng dịch vụ. Xe theo tuyến, khách sạn, tàu ngủ đêm vẫn theo cách cũ; kiểu xem Ngày và AI tính giá dùng danh sách chưa gom.
- **Bảng tick — ô Ngày** (12/2026): **một ô duy nhất ghi số đếm** — *3 ngày* / *2 đêm* / *4 bữa* / *1 lần* / *Chưa chọn*, cạnh ô là ngày tháng (tour mẫu: Ngày 1–3); không có cột Số ngày / Số đêm / Số bữa riêng, không gõ `1-3, 5` (số trong ô dễ hiểu nhầm là ngày thứ mấy). Bấm ô mở danh sách tick: *Tất cả* ở đầu danh sách, bấm lại là gỡ hết (`pickDays`); tàu trọn chuyến chỉ chọn 1 *Ngày lên tàu*; bảo hiểm, eVisa ghi *1 lần*, không mở danh sách; bữa ăn mỗi ngày đổi được 1 / 2 / 3 bữa; dòng sửa tay có link *Về theo chương trình (1–3)*. Dưới ô chỉ có cảnh báo (lệch thành phố, đêm chưa có chỗ ngủ). **Mật độ như sheet** (sheet ~24px / dòng): dòng chưa chọn ~26px, đã chọn ~37px, *+ Tự nhập* ở tiêu đề nhóm, chỉ 1 miền thì không có hàng tên miền — thêm thông tin vào dòng thì đặt cạnh, không thêm hàng chữ dưới. Hàng nhóm có chip *thiếu N2* / *không cần N2*. Bữa ăn sửa ở tab Chương trình. Ngày ghi **Ngày 1, Ngày 2…** kèm ngày tháng (12/2026, trước là D1 / N1): ô ở cột Ngày chỉ ghi số ("1–2 · 27–28/12"), chip *thiếu ngày 2 28/12*. Danh sách chọn ngày dạng **dọc**: ô tick · D · thứ + ngày · tiêu đề ngày ở lịch trình · thành phố. **Dòng không gắn ngày** (12/2026, `wholeKind`): nước, tips tính mỗi ngày → *Cả tour* / *Ngày có guide*, danh sách tick đúng các ngày đang tính; bảo hiểm, eVisa, phụ thu, vé máy bay, tour nước ngoài → *1 lần*, không có ô Số ngày; còn lại (bữa ăn, vé, guide, xe…) → *Chưa chọn*, viền vàng. Bỏ hết ngày: dòng ở lại *chưa chọn ngày*; nước, tips, khách sạn đóng danh sách mà vẫn trống thì bỏ dòng, có *Hoàn tác*.
- **Tự gán ngày** (12/2026, `src/lib/domain/auto-days.ts`): thêm dịch vụ (nút *Thêm* / chọn lựa chọn ở bảng tick) → ngày theo chương trình: khách sạn / du thuyền = các đêm Overnight ở thành phố của dịch vụ; đón / tiễn sân bay = ngày tới / ngày rời miền có sân bay đó (tour Hà Nội – Hội An – Sài Gòn: Nội Bài đón ngày 1, tiễn hôm bay vào Hội An; chưa rõ nơi nghỉ thì ngày đầu / cuối); xe liên tỉnh (dịch vụ ≥ 2 thành phố) = ngày chuyển chặng; guide / xe theo ngày = mọi ngày ở thành phố (Destinations ∪ Overnight), không gắn thành phố thì các ngày ở miền của dịch vụ (`areaIds` của `autoProduct`; không ghi miền thì mọi ngày của tour); tour / vé / bữa = ngày có tiêu đề / lộ trình nhắc tên dịch vụ, không thì ngày đầu ở thành phố; dịch vụ khác không gắn thành phố (nước, tips, visa…) = cả tour. Nước, tips đang *Cả tour*: bấm 1 ngày thì bỏ ngày đó, còn lại tách theo ngày. Dịch vụ đặt ở ngày chương trình không tới nơi đó (`offPlaceDays`) và ngày có 2 guide cả ngày (`doubleGuideDays`) báo ở thanh đáy và hộp Gửi. Không lưu cờ: ngày của dòng trùng kết quả quy tắc = **tự gán**, khác = **sửa tay** (nhãn *theo chương trình* / *sửa tay* ở ô Ngày; khung chọn ngày có link *Về theo chương trình*). Đổi Overnight / Destinations (cùng số ngày) → dòng đang tự gán đổi theo (`syncAutoDays`), dòng sửa tay giữ nguyên. **Chèn / xoá ngày** ở tab Chương trình (`insertProgramDay` / `removeProgramDay`): ngày sau dời số, dịch vụ dời theo; chèn giữa 2 ngày cùng Overnight → ngày mới cùng Overnight và khách sạn / du thuyền ở qua đó thêm 1 đêm; xoá ngày → dịch vụ riêng ngày đó bị xoá, khách sạn ở qua đêm đó bớt 1 đêm (hộp xác nhận chỉ đếm dòng sửa tay — dòng tự gán tự tính lại); dòng đang tự gán tính lại theo chương trình mới. **Đổi Số ngày** (`resizeProgram`, dùng chung báo giá / tour mẫu): thêm / bớt ở cuối; khi thêm ngày, ngày cuối cũ chưa có Overnight thì lấy lại Overnight từ thành phố cuối trong Destinations; bớt ngày thì xoá dịch vụ ở ngày / đêm ngoài tour, khách sạn / du thuyền liền đêm cắt bớt đêm (chỉ hỏi khi mất dòng sửa tay); dòng đang tự gán tính lại theo số ngày mới (guide kéo thêm N5, tiễn sân bay sang ngày cuối mới), dòng sửa tay giữ nguyên.
- **Ít nút**: tự lưu (2,5 giây sau khi ngừng sửa; rời màn — bấm link trong app, ẩn tab, đóng màn — thì lưu ngay, lưu lỗi thì hỏi trước khi rời; tour mẫu cũng vậy; không có nút Lưu ở báo giá lẫn tour mẫu — Ctrl+S vẫn dùng được), tự điền (nội dung từ danh mục), thao tác lặp ở từng dòng gom vào ··· của dòng; nút thêm là link chữ "+ …".
- **Không**: emoji, viền màu bên trái thẻ, gradient, badge nền màu ở mọi ô, câu giải thích dài trên giao diện (để trong ⓘ như quy ước hiện có).

## D26 — Phạm vi release, đề nghị thanh toán, xác nhận tiền về (12/2026)

Mockup: canvas "EmoAsia — mockup giao diện mới", hàng "Thanh toán".

### Phạm vi release

- Menu cho mọi vai trò: **Hôm nay · Leads · Requests · Bookings**; Kế toán / Quản lý thêm **Thu chi**. Màn khác (danh mục & giá, quản trị, báo cáo tài chính…) giữ nguyên giao diện cũ, làm lại sau.
- Thu chi **không phải entity riêng của nghiệp vụ**: mỗi dòng gắn booking, bấm số booking mở booking.

### Chi NCC / tạm ứng guide — theo quy trình thật

| Bước | Ai | Trong app | Trạng thái |
|---|---|---|---|
| 1 | Điều hành | Phiếu điều tour: tick dịch vụ cùng NCC → **Đề nghị thanh toán** (điền sẵn số tiền, TK nhận NCC; chọn hạn, đính chứng từ, ghi chú) → *Gửi kế toán* | Chờ lập lệnh |
| 2 | Kế toán | Thu chi › *Chờ lập lệnh*: tick nhiều → **Đã lập lệnh** | Chờ ngân hàng duyệt |
| 3 | Quản lý | Duyệt lệnh **trên ngân hàng**; trong app chỉ xem danh sách để đối chiếu | — |
| 4 | Kế toán | Thu chi › *Chờ ngân hàng duyệt*: tick → **Đã chi** (ngày chi, TK chi) → ghi `fin_txn` (`recordTxn`) | Đã chi |
| — | Kế toán | **Từ chối** kèm lý do ở bước 2 / 4 → quay về điều hành (có thông báo) | Từ chối |

- Một đề nghị = **một NCC**, được gộp **nhiều booking** (ví dụ trả khách sạn cho nhiều đoàn); mỗi dòng dịch vụ biết thuộc booking nào.
- Nút "Trả NCC" trực tiếp của điều hành **bỏ**, thay bằng Đề nghị thanh toán. Tạm ứng guide đi cùng luồng.
- Phiếu điều tour có cột **Thanh toán** từng dịch vụ (— / Chờ lập lệnh / Chờ NH duyệt / Đã chi · số tiền / Từ chối) và dải số: Đã chi NCC · Đang đề nghị · Còn phải trả.
- TK NCC chưa xác minh: cảnh báo ở hộp đề nghị và ở dòng của kế toán (giữ chặn mềm hiện có — GĐ4 NCC).
- Không xuất file lệnh chuyển tiền gộp (người dùng bỏ qua 14/12).
- Công nợ NCC, lãi tour, quỹ **chỉ tính tiền đã chi** — không phải sửa các số tổng hợp.

### Tiền khách

- **Sales ghi** tiền khách (như hiện nay) → trạng thái **chờ xác nhận**: chưa vào quỹ / số đã thu; ở booking hiện "đã báo trả, chờ kế toán xác nhận".
- Kế toán: Thu chi › *Tiền về chờ xác nhận*: tick → **Xác nhận tiền về** (tính vào số đã thu, quỹ, đợt của invoice) hoặc **Chưa thấy tiền** (kèm lý do, báo sales).
- **Kế toán tự ghi** (nút *Ghi tiền về*) → tính ngay, không qua bước chờ.
- Quyền xác nhận / lập lệnh / đã chi: `finance.manage` (Kế toán, Quản lý, Quản trị).

### Màn Thu chi (Kế toán, Quản lý)

- Tab: **Tiền về chờ xác nhận · Chờ lập lệnh · Chờ ngân hàng duyệt · Đã xong**, mỗi tab có số đếm; 1 dòng tóm tắt (số khoản · tổng · quá hạn); tick nhiều → thanh thao tác theo lô (1 nút chính + Từ chối).
- Cột chi: NCC · TK nhận · Booking (nhiều) · Dịch vụ · Số tiền · Hạn (quá hạn đỏ) · Người đề nghị. Cột thu: Booking · Người trả · Invoice · đợt · Số tiền · Phương thức · Ngày trả · Sales ghi.
- Hôm nay của kế toán: số khoản chờ ở mỗi tab, dẫn sang Thu chi.
- Menu gọn bật bằng cờ `releaseMenu` (Quản trị › Tính năng, mặc định tắt); Quản trị luôn thấy đủ menu. Điều hành giữ thêm *Trả nhà cung cấp* để gửi đề nghị.

### Dữ liệu (chỉ cộng thêm)

- `payment_request` (id, `supplier_id` | guide, `amount`, `currency`, `due_date`, `kind` cọc / trả đủ / tạm ứng, `status` `PENDING` · `ORDERED` · `PAID` · `REJECTED`, `note`, `attachments` jsonb, `requested_by/at`, `ordered_by/at`, `paid_by/at`, `paid_account_id`, `reject_reason`, `rejected_by/at`) + `payment_request_line` (request_id, `booking_id`, `ops_service_id`, `amount`).
- Đã chi → tạo `fin_txn` (trả NCC / tạm ứng guide) theo từng booking, nối `fin_txn.payment_request_id`.
- Tiền khách chờ xác nhận: dùng các cột có sẵn từ db/0139 `fin_txn.needs_confirm` (sales ghi = true, kế toán ghi = false) + `confirmed_at` / `confirmed_by_id`; các số "đã thu" / quỹ / `invoiceDues` lọc `needs_confirm = false`.

### Kế hoạch (thêm vào bảng D24)

| Đợt | Nội dung | Migration |
|---|---|---|
| 6 ✓ | Tiền khách chờ xác nhận: ghi của sales = chờ, tab Tiền về chờ xác nhận, số đã thu chỉ tính đã xác nhận, thông báo | Không (cột có sẵn, db/0139) |
| 7 ✓ | Đề nghị thanh toán: Phiếu điều tour tick + hộp đề nghị, cột Thanh toán, tab Chờ lập lệnh / Chờ NH duyệt / Đã xong, Đã chi → `fin_txn`, bỏ nút Trả NCC trực tiếp | `payment_request`, `payment_request_line`, `fin_txn.payment_request_id` |
| 8 ✓ | Menu release (cờ `releaseMenu`): ẩn mục ngoài phạm vi theo vai trò, Hôm nay kế toán | Không |

