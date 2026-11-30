# EmoAsia System — Thiết kế & Kiến trúc (v0.2)

Mục tiêu: thay bộ Google Sheets trong Drive bằng một webapp nội bộ, giữ đúng quy trình và công thức
đang dùng, nhưng dữ liệu chỉ nằm ở một chỗ, có phân quyền và có lịch sử thay đổi.

## 0. Các quyết định đã chốt

| # | Quyết định |
|---|---|
| D1 | Đăng nhập bằng **Google Workspace**; app không lưu mật khẩu |
| D2 | Kiến trúc **cách A**: Next.js (giao diện + server trong 1 codebase) + **Supabase** làm PostgreSQL & lưu file. Trình duyệt không truy cập DB trực tiếp |
| D3 | Hosting **Vercel + Supabase**, cùng vùng **Singapore**. Supabase Free khi phát triển, **Pro** khi chạy thật |
| D4 | **Bỏ cột "phát sinh"** — đã kiểm tra ≈1.700 booking, cột Ngày/Số tiền phát sinh hoàn toàn trống |
| D5 | **Doanh thu KPI** tính theo **tháng chốt booking**; **hoa hồng** tính theo **tháng tour kết thúc** |
| D6 | **Bảng tính giá & chương trình** giữ trên Drive, app lưu **URL**. **Chi phí** lấy từ **Phiếu điều tour** trong app |
| D7 | Import cả **[OLD] Manage Requests** (dữ liệu 2025) |
| D8 | **Không dùng `code` làm khoá quan hệ.** Mọi bảng có `id` (UUID) riêng; khoá ngoại luôn trỏ `id`. `code` chỉ là thuộc tính hiển thị, đổi được, mỗi lần đổi đều ghi lịch sử |

---

## 1. Hiện trạng (đọc từ Drive)

### 1.1 Folder vận hành
| Nhóm | File / tab | Vai trò |
|---|---|---|
| **Manager** | `Manage Requests` (All Requests ≈6.000 dòng, Follow up 2026, 1 tab/sales), `[OLD] Manage Requests` | Toàn bộ lead |
| | `Manage Bookings` (Dashboard, All Bookings ≈1.700, Commission Rate, 1 tab/sales) | Doanh thu, LN, hoa hồng |
| | `Manage Tour Operation` (lịch tour theo ngày), `Manage Users`, `Manage Notes`, `Manage Tasks` | |
| **Sales** | `sales_1…9`, `sales_ani`, `sales_3_QAnh`, `sales_4_NamPhuong`, `Marketing_Lam` | Dashboard KPI, KPI & Bonus, List Requests, List Follow up (FL1–FL10), List Bookings, Guideline |
| **Tour Operation** | `LIST OF BOOKINGS` + ~90 file tour `DDMMYY-Sx-NAME-xD-yP` | "Phiếu điều tour" copy từ `Tour_code_01_template` (Operation + Name list) |

### 1.2 Folder bảng tính & chương trình (mỗi sales → năm → tháng → folder code tour)
| Loại file | Nội dung thực tế |
|---|---|
| **Bảng tính giá** (copy từ `Bảng tính giá template - Updated in Aug`) | Danh mục dịch vụ có ô tick: Vận chuyển/Tour ghép (miền Bắc, Trung, Nam, Phú Quốc), Khách sạn (số đêm × giá, single supplement), Hướng dẫn viên, Bữa ăn, Vé thắng cảnh, Nước, Bảo hiểm, eVisa, Tips, Phụ thu; Vé máy bay nội địa/quốc tế; Tour Cam/Lào/Thái. Markup: land **15%**, vé MB **8%**, tour nước ngoài **10%**; ra giá/người VND & USD, deposit **20%** land + 100% vé |
| **Chương trình** (Google Docs / .docx) | Thông tin khách, Brief itinerary, Detailed itinerary theo ngày (khách sạn, chuyến bay), Giá USD/người, Accommodation, Inclusion/Exclusion, Children/Booking/Cancellation policy. Revision đặt tên `RV1`, `RV2`… |
| **Invoice** (Google Sheets) | Mỗi revision 1 tab (`RV6`, `RV7`, `30/11 RV7`): dịch vụ, số pax, đơn giá USD, tổng, deposit, balance |
| **Tariff / HIGH SEASON …** | Bảng giá sản phẩm chuẩn theo tuyến |

### 1.3 Vấn đề nhận thấy
1. **Dữ liệu lặp ở nhiều nơi, nối với nhau bằng code** (QUERY / tên file) → đổi code là đứt liên kết. Ví dụ Dashboard điều hành `061126-S2-CHELL` ≠ file `041126-S2-CHELL`; code sai định dạng `240127-FELYM-S5`, `111126-S3 ANTONETTE`, `NA02/0427-S4-RICA`, `NA0427-S7-ANGELINE-6/7D-7P`.
2. **Không phân quyền thật**: `Manage Users` lưu mật khẩu dạng chữ thường.
3. **Tiền ghi dạng chữ** ("457 USD/ Jul 31 - tkhoan cty"), ngày thành số serial (`46217`).
4. **Tỷ lệ cọc không thống nhất**: Guideline 30%, bảng tính giá 20%, invoice mẫu 15%.
5. **Chương trình copy sửa tay dễ sai**: file ROB 7D ghi "Dec 24–30" ở đầu nhưng chi tiết lại "7th–14th May" và có "Day 8".
6. Follow-up giới hạn 10 cột; công thức ARRAYFORMULA phụ thuộc `TODAY()`; không có lịch sử sửa.

---

## 2. Phạm vi

**Có:** Request + follow-up · Booking + thanh toán · Phiếu điều tour (đoàn, KS, xe, guide, tour ghép, vé, chi phí NCC) · Dashboard Sales / Quản lý / Điều hành · Hoa hồng & KPI · Task · Ghi chú · Import dữ liệu cũ · Export Excel.

**Không (giai đoạn này):** soạn bảng tính giá, chương trình, invoice trong app → vẫn dùng file Drive, app lưu link theo từng revision. Gửi email/Zalo cho khách.

---

## 3. Vai trò & phân quyền

| Quyền | Admin / Quản lý | Sales | Điều hành (OM) | Marketing |
|---|---|---|---|---|
| Tạo request & chia sales | ✅ | ✅ (của mình) | – | ✅ |
| Xem request | Tất cả | Của mình | – | Tất cả (không xem tiền) |
| Tạo / sửa booking | ✅ | Của mình; khoá giá & code sau khi gửi điều hành | Xem | – |
| Phiếu điều tour (chi phí NCC) | ✅ | Xem; thêm danh sách đoàn | ✅ toàn quyền | – |
| Xem LN / hoa hồng | Tất cả | Của mình | – | – |
| Dashboard công ty, hoa hồng, cài đặt | ✅ | – | Lịch tour | Nguồn lead |

**Đăng nhập (D1)**
- Chỉ email có trong bảng `User` (admin tạo trước, gán vai trò + mã sales) mới vào được; email lạ bị từ chối dù cùng domain.
- Gmail ngoài domain (sales8, sales9) được admin thêm vào danh sách cho phép.
- Nghỉ việc: tắt tài khoản Google hoặc bỏ tick *active* → mất quyền ngay.
- Tài khoản theo vị trí (sales5@ bàn giao người kế tiếp) vẫn dùng được; khuyến nghị cấp theo người để lịch sử ghi đúng người.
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
| **app_user** | id, email, tên, vai trò, mã sales (`sales_5`), ký hiệu code (`S5`, `AN`), tỷ lệ hoa hồng solo / cặp-chính / cặp-phụ, KPI tháng, active |
| **request** | id, code, sales_id, tên khách, email, phone, ref package, ngày đi (chữ tự do + ngày cụ thể nếu có), loại khách, ngày nhận, số khách, số ngày, hạng sao, notes khách, notes lead, nguồn, ad-id, trực page, ngày gửi báo giá, trạng thái, ngày follow-up tiếp theo, lý do không chốt, `legacy_source` (OLD/2026) |
| **follow_up** | id, request_id, ngày, feedback, người thực hiện (không giới hạn số lần) |
| **document_link** | id, request_id / booking_id, loại (Bảng tính giá / Chương trình / Invoice / Folder / Khác), nhãn revision (`RV1`), URL, giá báo (USD/người, tuỳ chọn), ngày tạo |
| **booking** | id, code, request_id, sales_id, support_sales_id, khách, phone, email, quốc tịch, người lớn, trẻ em, ngày chốt, ngày đến, ngày đi, trạng thái, Land tour VN, Land tour nước ngoài, Vé máy bay (giá bán), chi phí dự kiến (từ bảng tính giá, tuỳ chọn), ghi chú; phần điều hành: trạng thái BKK, cut-off date, VAT, chế độ ăn, visa, lưu ý khác, `sent_to_ops_at` (mốc khoá code & giá) |
| **payment** | id, booking_id, ngày, số tiền VND, ngoại tệ + số tiền gốc + tỉ giá (nếu trả USD), phương thức (Wise, 9pay, Western Union, Bank Transfer cty / cá nhân…), loại (cọc / còn lại / hoàn tiền), file bank slip |
| **traveller** | id, booking_id, tên, giới tính, ngày sinh, hộ chiếu, quốc tịch, ngày cấp/hết hạn, ghi chú (tour leader, sinh nhật…) |
| **ops_service** | id, booking_id, supplier_id, loại (Khách sạn/tàu ngủ đêm · Xe riêng · Guide · Tour ghép · Vé máy bay/tàu · Vé thắng cảnh · Khác), ngày / check-in / check-out, vùng, nội dung, SL + hạng phòng / loại xe, tình trạng (Pending/Đã đặt/Huỷ), code booking NCC, liên hệ lái xe/guide, đơn giá, số lượng, thành tiền, VAT |
| **supplier_payment** | id, ops_service_id, ngày, số tiền, thông tin CK, trạng thái |
| **supplier** | id, tên, loại, vùng, liên hệ, tài khoản ngân hàng — danh bạ dùng lại |
| **booking_note / ops_log** | Note From Guest / Note From Manager; Operation notes theo ngày |
| **task** | id, parent_id, tiêu đề, nhóm, ưu tiên, người phụ trách, hạn, trạng thái |
| **kpi_tier, setting** | 14 bậc thưởng KPI; tỉ giá, % cọc, biên LN tối thiểu, tỷ lệ ước tính |
| **audit_log** | id, user_id, bảng, record_id, trường, cũ → mới, thời điểm |

Tiền lưu `numeric(14,2)` VND; ngày lưu `date` (không giờ) để tránh lệch múi giờ.

---

## 5. Quy tắc nghiệp vụ

### 5.1 Code tour
```
{DDMMYY ngày đến | NA+MMYY nếu chưa rõ ngày}-{S5|AN}-{TÊN}-{số ngày}D-{số khách}P
vd: 081226-S5-CLARISSA-6D-7P, NA0227-S2-LEONORA-5D-5P
```
- App gợi ý code tự động; kiểm tra đúng định dạng khi lưu.
- Sửa tự do khi còn là request / booking chưa gửi điều hành. Sau `sent_to_ops_at` chỉ Quản lý/Điều hành đổi được (Guideline: "KHÔNG ĐỔI CODE SAU KHI ĐÃ gửi mail cho điều hành"). Vì liên kết dùng `id` nên đổi code không làm mất dữ liệu.

### 5.2 Tài chính booking
| Chỉ số | Công thức |
|---|---|
| Tổng giá bán | Land tour VN + Land tour nước ngoài + Vé máy bay |
| **Chi phí** (D6) | Σ thành tiền `ops_service` (không tính dịch vụ Huỷ) của Phiếu điều tour |
| Chi phí dùng để tính LN | Chi phí thực (Phiếu điều tour) nếu đã có; nếu chưa có → chi phí dự kiến (sales nhập từ bảng tính giá); nếu cả hai trống → LN ước tính = Tổng giá bán × 14% *(đánh dấu "UT")* |
| Lợi nhuận | Tổng giá bán − Chi phí |
| Tỷ suất LN | LN / Tổng giá bán × 100 → cảnh báo nếu < 17% (B2C), < 15% (≥10 pax), < 12% (>20 pax) |
| Đã thu / Còn phải thu | Σ payment / Tổng giá bán − Đã thu |
| Cọc tối thiểu | X% land tour + 100% vé máy bay (X cấu hình, mặc định 30% theo Guideline) |
| Còn giữ của khách | Đã thu − Vé máy bay (tour chưa kết thúc) |
| Chi phí còn phải chi NCC | Chi phí − Σ supplier_payment |

### 5.3 Hoa hồng (theo tháng tour kết thúc — D5)
- Sales chính: LN × (tỷ lệ **cặp-chính** nếu có sales hỗ trợ, ngược lại **solo**).
- Sales hỗ trợ: LN × tỷ lệ **cặp-phụ** của người hỗ trợ.
- Tháng nhận = tháng của **ngày đi**. Trước ngày đi hiển thị "ước tính"; sau ngày đi và đã có chi phí thực → "chốt".
- Tỷ lệ hiện tại: sales_2…9 = 8% / 5% / 3%; sales_ani = 3%; sales_1 = 0%. Tỷ lệ lưu kèm booking tại thời điểm tính để đổi chính sách không làm thay đổi tháng cũ.

### 5.4 KPI & thưởng (theo tháng chốt booking — D5)
- Doanh thu KPI tháng M = Σ Tổng giá bán các booking có **ngày chốt** thuộc M (trừ booking Cancelled).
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
  BR -->|gửi điều hành → khoá code & giá| OP[Phiếu điều tour: đặt DV, nhập chi phí]
  OP -->|KS, xe, VMB đã đặt| FC[Final confirmation]
  FC -->|tour kết thúc| D[Done → chốt LN, hoa hồng]
```

| Màn hình | Nội dung |
|---|---|
| **Dashboard Sales** | Tháng/năm: số request, booking chốt, tỷ lệ chốt, doanh thu KPI (theo ngày chốt) vs mức 120tr + bậc thưởng, hoa hồng tháng (theo ngày đi) ước tính / chốt, follow-up hôm nay & quá hạn |
| **Dashboard Quản lý** | Lọc tháng/năm/sales: booking, pax, doanh thu, vé MB, chi phí, LN, tỷ suất TB, đã thu, còn phải thu, còn phải chi NCC; bảng theo sales; biểu đồ 12 tháng; request theo nguồn & tỷ lệ chốt |
| **Requests** | Bảng lọc + "Today's requests"; form nhanh; chi tiết có timeline follow-up, danh sách link báo giá theo revision, nút **Chuyển thành booking** |
| **Follow-up hôm nay** | Quá hạn / hôm nay; ghi feedback + đặt lịch tiếp ngay trên dòng |
| **Bookings** | Bảng có dòng tổng; chi tiết: tài chính, thanh toán, link tài liệu, hoa hồng, ghi chú |
| **Điều hành** | Danh sách tour theo trạng thái BKK; **lịch tháng dạng Gantt**; **Phiếu điều tour** theo đúng các khối của template; in Rooming list / Phiếu điều tour PDF |
| **Hoa hồng & KPI** | Bảng tháng × sales; xác nhận điều kiện; xuất Excel cho kế toán |
| **Cài đặt** | Người dùng & tỷ lệ, bậc KPI, thông số, danh bạ NCC, import |

Giao diện tiếng Việt, dùng tốt trên laptop và điện thoại.

---

## 7. Kiến trúc kỹ thuật (cách A)

```mermaid
flowchart TB
  B[Trình duyệt / điện thoại] -->|HTTPS| V
  subgraph V["Vercel – Next.js (Singapore)"]
    UI[React Server Components + form]
    SA[Server Actions / Route Handlers]
    AUTH[Auth.js – Google Workspace]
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
| Đăng nhập | Auth.js, Google provider, giới hạn domain + whitelist từ bảng `app_user` | |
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
src/app/(app)/settings        người dùng, KPI, NCC, import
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

Lưu ý: booking cũ chưa có Phiếu điều tour trong app sẽ dùng "Chi phí chuẩn" từ sheet làm chi phí dự kiến, để LN/hoa hồng lịch sử giữ nguyên.

---

## 9. Lộ trình

| Giai đoạn | Nội dung | Ước tính |
|---|---|---|
| 1. Nền tảng | Dự án, Supabase, Auth Google, phân quyền, người dùng, cài đặt, audit log | 1 tuần |
| 2. Sales | Request, follow-up, link tài liệu, booking, thanh toán, dashboard sales, KPI | 1–2 tuần |
| 3. Điều hành | Phiếu điều tour, NCC, chi phí & thanh toán NCC, lịch Gantt, in PDF | 1–2 tuần |
| 4. Quản lý | Dashboard công ty, hoa hồng, xuất Excel | 1 tuần |
| 5. Chuyển đổi | Script import, báo cáo lỗi, đối chiếu, chạy song song | 1 tuần |
| 6. Mở rộng | Tạo invoice/PDF từ app, nhắc việc email/Zalo, Gmail, form lead từ website/FB Ads, đưa bảng tính giá vào app | sau |

---

## 10. Câu hỏi còn mở

1. **Chi phí vé máy bay**: điều hành nhập giá vốn vé MB vào Phiếu điều tour như một dịch vụ (đề xuất), hay chi phí chỉ gồm land tour?
2. **Tỷ lệ cọc chuẩn**: 30% (Guideline), 20% (bảng tính giá) hay 15% (invoice mẫu)? Hay tuỳ booking?
3. **Hoa hồng "chốt"** khi tour kết thúc nhưng điều hành chưa nhập đủ chi phí: dùng chi phí dự kiến hay chờ?

> Lưu ý bảo mật: sheet `Manage Users` đang lưu mật khẩu email công ty dạng chữ thường. Nên đổi các mật khẩu đó và xoá cột Password.
