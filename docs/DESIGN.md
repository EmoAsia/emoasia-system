# EmoAsia System — Thiết kế & Kiến trúc (v0.1, bản nháp chờ duyệt)

Mục tiêu: thay bộ Google Sheets trong folder Drive "EmoAsia" bằng một webapp nội bộ, giữ đúng quy trình
và công thức đang dùng, nhưng dữ liệu chỉ nằm ở một chỗ, có phân quyền và có lịch sử thay đổi.

---

## 1. Hiện trạng (đọc từ Drive)

| Nhóm | File / tab | Vai trò hiện tại |
|---|---|---|
| **Manager** | `Manage Requests` → All Requests (≈6.000 dòng), Follow up 2026, 1 tab/sales | Toàn bộ lead, chia cho sales |
| | `Manage Bookings` → Dashboard, All Bookings (≈1.700 booking), Commission Rate, 1 tab/sales (QUERY) | Doanh thu, lợi nhuận, hoa hồng |
| | `Manage Tour Operation` → Dashboard (lịch tour theo ngày), Trang tính2 | Lịch chạy tour |
| | `Manage Users`, `Manage Notes`, `Manage Tasks`, `[OLD] Manage Requests` | Tài khoản, ghi chú, việc nội bộ |
| **Sales** | `sales_1…9`, `sales_ani`, `sales_3_QAnh`, `sales_4_NamPhuong`, `Marketing_Lam` | Mỗi sales 1 file: Dashboard KPI, KPI & Bonus, List Requests, List Follow up (FL1–FL10), List Bookings, Bookings, Guideline |
| **Tour Operation** | `LIST OF BOOKINGS` (2026) + ~90 file tour `DDMMYY-Sx-NAME-xD-yP` trong folder từng sales | "Phiếu điều tour" mỗi tour 1 file copy từ `Tour_code_01_template` (Operation + Name list) |

### Vấn đề nhận thấy
1. **Dữ liệu lặp ở nhiều nơi**: request/booking nằm ở file sales, file Manager và tab QUERY; mỗi tour lại 1 file riêng → lệch dữ liệu.
   Ví dụ: Dashboard điều hành ghi `061126-S2-CHELL` trong khi file tour là `041126-S2-CHELL`; có code `240127-FELYM-S5` sai thứ tự, `111126-S3 ANTONETTE` thiếu gạch.
2. **Không phân quyền thật**: `Manage Users` lưu mật khẩu dạng chữ thường; ai có link là sửa được công thức.
3. **Tiền ghi dạng chữ**: "457 USD/ Jul 31 - tkhoan cty", một ô Deposit Date bị thành số `46217` → không tổng hợp được công nợ chính xác.
4. **Công thức phụ thuộc `TODAY()` và ARRAYFORMULA dài** → khó kiểm soát, dễ vỡ khi chèn cột; sheet sales_x có 23.000 dòng trống làm chậm.
5. **Follow-up** lưu thành 20 cột cố định (FL1–FL10 + feedback) → giới hạn số lần, khó nhắc việc.
6. **Không có lịch sử**: không biết ai sửa giá / đổi trạng thái lúc nào.

---

## 2. Phạm vi

### Có trong hệ thống
- Quản lý **Request** (lead) + **Follow-up** + nhắc việc.
- Quản lý **Booking**: doanh thu, thanh toán, phát sinh, chi phí chuẩn, lợi nhuận, hoa hồng.
- **Phiếu điều tour**: danh sách đoàn/rooming list, chuyến bay, khách sạn, xe, guide, tour ghép, visa, ăn uống, chi phí & thanh toán nhà cung cấp, operation notes.
- **Dashboard**: công ty (Manager), cá nhân (Sales – KPI & hoa hồng), lịch tour (Điều hành).
- **Báo cáo hoa hồng & thưởng KPI** theo tháng.
- **Task** nội bộ, ghi chú khách/quản lý.
- **Import** dữ liệu cũ từ Sheets; **Export** CSV/Excel.

### Không làm ở giai đoạn này (giữ trên Drive, chỉ lưu link)
- File **chương trình tour** (Google Docs) và **bảng tính giá** → booking lưu link + con số "Chi phí chuẩn".
- Gửi email / Zalo / WhatsApp cho khách (giai đoạn sau có thể tích hợp Gmail).

---

## 3. Vai trò & phân quyền

| Quyền | Admin / Quản lý | Sales | Điều hành (OM) | Marketing |
|---|---|---|---|---|
| Tạo request & chia sales | ✅ | ✅ (của mình) | – | ✅ |
| Xem request | Tất cả | Của mình | – | Tất cả (không xem tài chính) |
| Tạo / sửa booking | ✅ | Của mình (khoá giá sau khi điều hành nhận) | Xem | – |
| Xem lợi nhuận / hoa hồng | Tất cả | Của mình | Chỉ tổng chi phí | – |
| Phiếu điều tour | ✅ | Xem + thêm danh sách đoàn | ✅ toàn quyền | – |
| Dashboard công ty, hoa hồng, cài đặt | ✅ | – | – | Nguồn lead |

Đăng nhập: **Google Workspace (@emoasiatravel.com)** — ✅ *đã chốt*.
- App không lưu mật khẩu; xác thực 2 lớp, quên mật khẩu do Google xử lý.
- Chỉ email có trong bảng User (admin tạo trước, gán vai trò + mã sales) mới vào được; email lạ bị từ chối dù cùng domain.
- Gmail ngoài domain (sales8, sales9) được admin thêm vào danh sách cho phép.
- Nhân viên nghỉ: tắt tài khoản Google hoặc bỏ tick "active" trong app → mất quyền ngay.
- Tài khoản theo vị trí (sales5@ bàn giao người kế tiếp) vẫn dùng được; khuyến nghị cấp tài khoản theo người để audit log ghi đúng người.
- Cần tạo OAuth Client trong Google Cloud Console (loại *Web application*, Internal) — hướng dẫn trong README khi triển khai.

---

## 4. Mô hình dữ liệu

```mermaid
erDiagram
  User ||--o{ Request : "phụ trách"
  User ||--o{ Booking : "sales chính"
  User ||--o{ Booking : "sales hỗ trợ"
  Request ||--o{ FollowUp : có
  Request |o--o| Booking : "chuyển thành"
  Booking ||--o{ Payment : "khách trả"
  Booking ||--o{ ExtraCharge : "phát sinh"
  Booking ||--o{ Traveller : "danh sách đoàn"
  Booking ||--o{ OpsService : "dịch vụ điều hành"
  OpsService ||--o{ SupplierPayment : "trả NCC"
  Booking ||--o{ Note : "ghi chú khách / quản lý"
  Booking ||--o{ OpsLog : "operation notes"
  Supplier ||--o{ OpsService : "cung cấp"
  AuditLog }o--|| User : "ai sửa"
```

| Bảng | Trường chính (map từ sheet) |
|---|---|
| **User** | mã (`sales_5`), tên, email, vai trò, ký hiệu code (`S5`, `AN`), tỷ lệ hoa hồng solo / cặp-chính / cặp-phụ, KPI tháng |
| **Request** | code, sales, tên khách, email, phone, ref package, ngày đi (chữ tự do + ngày cụ thể nếu có), loại khách, ngày nhận, số khách, số ngày, hạng sao, notes khách, notes lead, nguồn, ad-id, trực page, ngày gửi báo giá, trạng thái, ngày follow-up tiếp theo |
| **FollowUp** | request, ngày, feedback khách, người thực hiện (không giới hạn số lần) |
| **Booking** | code (duy nhất), sales chính, sales hỗ trợ, khách, quốc tịch, người lớn/trẻ em, ngày chốt, ngày đến, ngày đi, trạng thái, link chương trình, Land tour VN, Land tour nước ngoài, Vé máy bay, Chi phí chuẩn, ghi chú; phần điều hành: trạng thái BKK, cut-off date, VAT, chế độ ăn, visa, lưu ý khác |
| **Payment** | ngày, số tiền (VND), ngoại tệ + tỉ giá (nếu có), phương thức (Wise, 9pay, Western Union, chuyển khoản…), loại (cọc / còn lại), ảnh bank slip |
| **ExtraCharge** | ngày phát sinh, số tiền, nội dung |
| **Traveller** | tên, giới tính, ngày sinh, hộ chiếu, quốc tịch, ngày cấp / hết hạn, ghi chú (sinh nhật…) |
| **OpsService** | loại (Khách sạn / Xe riêng / Guide / Tour ghép / Vé / Khác), ngày (check-in/out), vùng, NCC, nội dung, SL + hạng phòng / loại xe, tình trạng, code booking NCC, liên hệ lái xe / guide, đơn giá, số lượng, thành tiền, VAT |
| **SupplierPayment** | ngày thanh toán, số tiền, thông tin CK, trạng thái |
| **Supplier** *(mới)* | danh bạ khách sạn / nhà xe / guide để chọn lại, không gõ tay mỗi lần |
| **KpiTier, Setting** | 14 bậc thưởng KPI; tỉ giá 25.500, biên LN tối thiểu 17% / 15% / 12%, tỷ lệ ước tính 14% |
| **AuditLog** | ai, lúc nào, sửa bảng/trường nào, giá trị cũ → mới |

---

## 5. Quy tắc nghiệp vụ (giữ nguyên công thức sheet)

**Code tour** – tự sinh, sales sửa được trước khi gửi điều hành, **khoá sau khi điều hành nhận** (đúng lưu ý "KHÔNG ĐỔI CODE SAU KHI ĐÃ gửi mail cho điều hành"):
```
{DDMMYY ngày đến | NA+MMYY nếu chưa rõ ngày}-{S5|AN}-{TÊN}-{số ngày}D-{số khách}P
vd: 081226-S5-CLARISSA-6D-7P, NA0227-S2-LEONORA-5D-5P
```

**Tài chính booking**
| Chỉ số | Công thức |
|---|---|
| Tổng giá bán | Land tour VN + Land tour nước ngoài + Vé máy bay (+ phát sinh — *cần xác nhận*) |
| Lợi nhuận | Tổng giá bán − Chi phí chuẩn |
| Tỷ suất LN | Lợi nhuận / Tổng giá bán × 100 — cảnh báo nếu < 17% (B2C), < 15% (≥10 pax), < 12% (>20 pax) |
| Đã thu / Còn phải thu | Tổng các Payment / Tổng giá bán − Đã thu |
| Cọc tối thiểu | 30% land tour + 100% vé máy bay → cảnh báo nếu chưa đủ |
| Hoa hồng sales chính | LN × (tỷ lệ **cặp-chính** nếu có sales hỗ trợ, ngược lại tỷ lệ **solo**) — chỉ tính khi tour đã kết thúc |
| Hoa hồng sales hỗ trợ | LN × tỷ lệ **cặp-phụ** của người hỗ trợ |
| Tháng nhận hoa hồng | Tháng của ngày đi (kết thúc tour) |
| Còn giữ của khách | Đã thu − Vé máy bay (tour chưa kết thúc) |
| Chi phí ước tính còn chi | (Tổng giá bán − Vé máy bay) × 86% (tour chưa kết thúc) |
| Lợi nhuận (UT) | Tổng giá bán × 14% |

Tỷ lệ hiện tại: sales_2…9 = 8% / 5% / 3%; sales_ani = 3%; sales_1 = 0%.

**KPI & thưởng** – doanh thu tháng của sales (theo tháng kết thúc tour, tour completed): < 120tr không đạt; 120–150tr: 200k; … ; 900tr–1 tỷ: 7tr; > 1 tỷ: 1% doanh thu. Điều kiện (không complaint, công nợ thu đủ, markup không âm) do quản lý tick xác nhận.

**Follow-up**: mỗi request có "ngày follow-up tiếp theo" → trạng thái *Quá hạn / Hôm nay / Chưa đặt lịch*; danh sách việc hôm nay cho từng sales thay cho cột "Follow-up Alert".

**Nhắc việc theo Guideline**: request chưa gửi báo giá sau 15 tiếng; tour còn 7 ngày chưa gửi email remind; booking sát ngày chưa đủ cọc; dịch vụ điều hành còn Pending khi tour sắp chạy.

---

## 6. Luồng & màn hình chính

```mermaid
flowchart LR
  MKT[Marketing nhập lead] --> R[Request: Mới]
  R -->|liên hệ 1–2h| C[Đã liên hệ]
  C -->|trong ngày, ≤15h| Q[Đã gửi báo giá]
  Q --> F[Follow up FL1..n]
  F -->|khách confirm| B[Booking: Pending]
  F -->|từ chối| L[Không chốt + lý do]
  B -->|nhận cọc| BR[Received]
  BR -->|gửi điều hành, khoá code| OP[Điều hành đặt DV]
  OP -->|KS, xe, VMB đã đặt| FC[Final confirmation]
  FC -->|tour kết thúc| D[Done → tính hoa hồng, KPI]
```

| Màn hình | Nội dung |
|---|---|
| **Dashboard Sales** | Tháng/năm: số request, booking chốt, tỷ lệ chốt, doanh thu vs KPI (thanh tiến độ + bậc thưởng hiện tại), hoa hồng chính/hỗ trợ ước tính, follow-up hôm nay & quá hạn |
| **Dashboard Quản lý** | Lọc tháng/năm/sales: số booking, pax, doanh thu, vé MB, chi phí, LN, tỷ suất TB, đã thu, còn phải thu, còn giữ của khách; bảng theo sales; biểu đồ 12 tháng; request theo nguồn & tỷ lệ chốt |
| **Requests** | Bảng lọc (sales, tháng, trạng thái, nguồn, tìm kiếm) + "Today's requests"; form nhanh; trang chi tiết có timeline follow-up và nút **Chuyển thành booking** |
| **Follow-up hôm nay** | Danh sách quá hạn / hôm nay, ghi feedback + đặt lịch tiếp ngay trên dòng |
| **Bookings** | Bảng có dòng tổng (như SUBTOTAL), lọc như Dashboard; chi tiết: tài chính, thanh toán, phát sinh, hoa hồng, ghi chú |
| **Điều hành** | Danh sách tour theo trạng thái BKK; **lịch tháng dạng Gantt** (thay Dashboard ngày 01–31); **Phiếu điều tour** từng booking với các khối giống template; in / xuất PDF Rooming list |
| **Hoa hồng & KPI** | Bảng tháng × sales: doanh thu, LN, hoa hồng, bậc KPI, thưởng; xuất Excel cho kế toán |
| **Cài đặt** | Người dùng & tỷ lệ hoa hồng, bậc KPI, thông số, danh bạ NCC, import dữ liệu |

Giao diện tiếng Việt, tối ưu màn hình laptop và dùng được trên điện thoại (sales follow-up, điều hành đi tour).

---

## 7. Kiến trúc kỹ thuật

```mermaid
flowchart TB
  subgraph Client
    B[Trình duyệt / điện thoại]
  end
  subgraph App["Next.js app (1 service)"]
    UI[React Server Components + form]
    SA[Server Actions / API]
    AUTH[Auth.js – Google Workspace]
    RBAC[Kiểm tra quyền theo vai trò]
    CALC[lib/calc – công thức tài chính, KPI, code]
  end
  DB[(PostgreSQL)]
  FS[(Lưu file: bank slip, passport)]
  G[Google Sheets/Drive API<br/>import 1 lần + export]
  B --> UI --> SA --> RBAC --> DB
  SA --> CALC
  AUTH --> B
  SA --> FS
  SA -.-> G
```

| Lớp | Lựa chọn | Lý do |
|---|---|---|
| Framework | **Next.js 15 + TypeScript** (1 codebase cả giao diện và backend) | Ít thành phần, dễ bảo trì cho team nhỏ |
| CSDL | **PostgreSQL** + Prisma ORM | Quan hệ rõ (booking–thanh toán–dịch vụ), tổng hợp nhanh, backup dễ |
| Đăng nhập | **Auth.js với Google** (giới hạn domain + whitelist) | Nhân viên đã có tài khoản Google công ty, bỏ mật khẩu trong sheet |
| Giao diện | Tailwind CSS + bảng dữ liệu có lọc/sắp xếp/dòng tổng | Gần với cách dùng sheet |
| File đính kèm | Lưu lên Google Drive của công ty (hoặc S3/R2) | Bank slip, ảnh passport |
| Logic tính toán | Module thuần `lib/calc.ts` có **unit test** đối chiếu số liệu thật từ sheet | Đảm bảo hoa hồng/LN khớp 100% trước khi bỏ sheet |
| Lịch sử | Bảng AuditLog ghi mọi thay đổi tiền / trạng thái / code | Truy vết |
| Triển khai | **Phương án A**: Vercel + Neon/Supabase Postgres (≈ 0–25 USD/tháng). **Phương án B**: 1 VPS (Docker + Postgres, ≈ 6–12 USD/tháng) | Chờ chọn |
| Sao lưu | Backup DB hằng ngày + xuất CSV định kỳ lên Drive | An toàn dữ liệu |

Cấu trúc thư mục dự kiến:
```
prisma/schema.prisma        mô hình dữ liệu
src/lib/calc.ts             công thức (LN, hoa hồng, KPI, công nợ)
src/lib/code.ts             sinh & kiểm tra code tour
src/lib/auth.ts, rbac.ts    đăng nhập, phân quyền
src/app/(app)/dashboard     dashboard theo vai trò
src/app/(app)/requests      request + follow-up
src/app/(app)/bookings      booking + thanh toán
src/app/(app)/operations    lịch tour + phiếu điều tour
src/app/(app)/reports       hoa hồng & KPI
src/app/(app)/settings      người dùng, KPI, NCC, import
scripts/import-sheets.ts    import dữ liệu từ Google Sheets
tests/                      test công thức với dữ liệu mẫu từ sheet
```

---

## 8. Chuyển đổi dữ liệu

1. **Import 1 lần** bằng script đọc trực tiếp Google Sheets API: All Requests, All Bookings, Commission Rate, LIST OF BOOKINGS, các file phiếu điều tour (Operation + Name list).
2. **Chuẩn hoá** khi import: số kiểu `1.234.567,89`, ngày `dd/mm/yyyy` và số serial, map `sales_x` → user, sửa code lệch; xuất **báo cáo các dòng lỗi** để người phụ trách xử lý.
3. **Đối chiếu**: so tổng doanh thu, LN, hoa hồng theo tháng & theo sales giữa app và sheet — phải khớp.
4. **Chạy song song 2–4 tuần**: nhập mới trên app, sheet chuyển sang chỉ xem.
5. **Chuyển hẳn**: khoá sheet, lưu trữ.

---

## 9. Lộ trình

| Giai đoạn | Nội dung | Thời lượng ước tính |
|---|---|---|
| **0. Duyệt thiết kế** | Chốt các câu hỏi ở mục 10 | – |
| **1. Nền tảng** | Dự án, DB, đăng nhập Google, phân quyền, người dùng, cài đặt | 1 tuần |
| **2. Sales** | Request, follow-up, booking, thanh toán, dashboard sales, KPI | 1–2 tuần |
| **3. Quản lý** | Dashboard công ty, báo cáo hoa hồng, xuất Excel, audit log | 1 tuần |
| **4. Điều hành** | Phiếu điều tour, NCC, lịch Gantt, rooming list PDF | 1–2 tuần |
| **5. Chuyển đổi** | Script import, đối chiếu, chạy song song | 1 tuần |
| **6. Mở rộng** | Nhắc việc qua email/Zalo, tích hợp Gmail, form lead từ website/FB Ads | sau |

---

## 10. Cần anh/chị xác nhận

1. **Hosting**: Vercel + Postgres cloud (A) hay VPS riêng (B)?
2. ~~Đăng nhập~~ → ✅ Google Workspace.
3. **Phát sinh** có cộng vào Tổng giá bán / doanh thu KPI không?
4. **Doanh thu KPI** tính theo tháng kết thúc tour (như hoa hồng) hay tháng chốt booking?
5. **Bảng tính giá**: vẫn làm trên sheet (app chỉ lưu link + chi phí chuẩn), hay đưa vào app ở giai đoạn sau?
6. **Tiền tệ**: lưu VND là chính, thanh toán USD ghi kèm tỉ giá — đúng không?
7. Có cần giữ **[OLD] Manage Requests** (dữ liệu 2025) khi import không?

> Lưu ý bảo mật: sheet `Manage Users` đang lưu mật khẩu email công ty dạng chữ thường. Nên đổi các mật khẩu đó và xoá cột Password, dù có làm app hay không.
