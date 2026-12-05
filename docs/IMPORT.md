# Import dữ liệu thật từ Google Sheets (Phase B — đợt 1)

Trang **Cài đặt › Import từ Google Sheets** (`/settings/import`, chỉ Quản trị). Dữ liệu đi thẳng từ file CSV
trên máy người dùng lên server production; **không** qua repo, không lưu file.

## Chuẩn bị (1 lần)
1. **Tài khoản thật**: Cài đặt › Người dùng — tạo từng người với **Mã sales** đúng như trên sheet
   (`sales_1`, `sales_2`, `sales_3_QAnh`, `sales_4_NamPhuong`, `sales_5`, `sales_ani`…), vai trò và tỉ lệ hoa hồng.
   Mã nào chưa có tài khoản sẽ được tạo **tài khoản tạm đã khoá** (`sales_x (import)`) để giữ người phụ trách — sửa sau được.
2. **Tắt `DEMO_SEED`** trên Vercel (Production) rồi deploy lại: mất nút "Reset dữ liệu demo", trang Nhân sự không tự tạo hồ sơ mẫu.
3. **Sao lưu**: gói Supabase Free không có backup — nên nâng Pro trước ngày chuyển, hoặc xuất dữ liệu trước khi import.

## Các bước
1. Trên từng Google Sheet, chọn đúng tab → **File › Download › Comma Separated Values (.csv)**:

   | File | Tab | Dùng cho |
   |---|---|---|
   | Manage Requests | All Requests | request, khách hàng |
   | Manage Requests | Follow up 2026 | ngày follow-up, trạng thái (Follow up N / Confirmed Booking / Booked with others) |
   | Manage Bookings | All Bookings | booking, cọc, giá bán, chi phí chuẩn, lợi nhuận, hoa hồng |
   | LIST OF BOOKINGS | 2026 | trạng thái điều hành (BKK status), cut-off, ghi chú |

2. Tải 4 file lên, chọn **Lấy dữ liệu từ ngày** (mặc định 01/01/2026) → **Chạy thử** (không ghi gì).
3. Xem **Báo cáo lỗi** (tải CSV được), **Mã sales → tài khoản**, **Đối chiếu** doanh thu / lợi nhuận / hoa hồng theo tháng × sales.
   Sửa trên sheet → tải lại CSV → chạy thử lại, đến khi đối chiếu khớp.
4. Tick xác nhận (lần đầu: tick **Xoá dữ liệu mẫu**) → **Nhập**. Toàn bộ chạy trong 1 transaction.
5. Có thể **nhập lại** nhiều lần: phần đã import lần trước được xoá và nhập lại. Khi đã có ghi chú nội bộ trên dữ liệu
   import (tức là app đang được dùng thật), import lại bị chặn để không mất dữ liệu.

## Quy tắc chuyển đổi
- Số tiền kiểu `1.234.567` / `4.830.000,00`; ngày `dd/mm/yyyy`, `d/m/yy` hoặc số serial; số khách `20-25` → 20.
- Request ↔ booking ghép theo code (không phân biệt hoa thường / khoảng trắng). Booking không có request vẫn nhập.
- Trạng thái request:
  - có booking → **Đã chốt**; booking huỷ → **Không chốt**;
  - Follow up 2026: *Confirmed Booking* → Đã chốt; *Booked with others* / *no reply* → Không chốt; *Follow up N* → Follow-up;
  - còn lại: đã qua ngày đi hoặc > 90 ngày không hoạt động → **Không chốt** (để Pipeline không bị dồn); ≤ 3 ngày → Mới; khác → Đã liên hệ.
- Booking: Done → Done; Cancel → Cancelled; Operating / Booked / Received → Received; Pending → Pending; trống → suy theo ngày.
- Giá bán: giữ đúng **Tổng giá bán**; phần chênh với Land VN + nước ngoài + vé MB dồn vào Land tour VN (có cảnh báo).
- Chi phí: 1 dòng **"Chi phí chuẩn (import)"** trong Phiếu điều tour. Tour sắp đi: điều hành nhập chi tiết dịch vụ sau.
- Thanh toán: cọc (số tiền / ngày / phương thức); tour đã kết thúc coi như đã thu đủ phần còn lại.
- Tour đã kết thúc: điều hành = *Điều xong*, **hoa hồng chốt đúng số trên sheet** (không tính lại theo tỉ lệ hiện tại).
- Khách hàng gộp theo 9 số cuối SĐT, rồi email.
- **Quốc tịch** map về tên quốc gia tiếng Anh chuẩn (`src/lib/domain/countries.ts` — nhận tên tiếng Việt, cách gọi khác, demonym: *Úc*, *USA*, *British*, *Filipino*…). Không nhận ra → giữ chữ gốc + cảnh báo trong báo cáo, chọn lại trong app.
- **Notes của Lead** → ghi chú nội bộ của request (người viết: sales của request, không có thì người import; ngày = ngày nhận). App không còn field "Notes của lead".
- Nhập lại xoá cả ghi chú nội bộ trên phần đã import lần trước (trang Import báo trước số lượng).
- Dòng import được đánh dấu `import_tag` (migration `0102_import.sql`).

## Để sau (đợt 2)
Lịch sử trước 2026 (`[OLD] Manage Requests`), chi tiết Phiếu điều tour từng file (danh sách khách, dịch vụ),
Manage Notes / Tasks.
