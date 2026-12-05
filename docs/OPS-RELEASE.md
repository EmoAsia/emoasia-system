# Release Điều hành (develop → main)

Đưa O1–O3 (quy trình NCC, bảng điều hành, chứng từ) lên production; phần báo giá trong app (D2–D4) **tắt bằng feature flag**.

## Feature flag `features.quotes`
- Lưu trong `app.setting.value.features.quotes`. Bật/tắt ở **Quản trị › Tính năng** (Quản trị), có hiệu lực ngay, không cần deploy.
- Mặc định **tắt** trên production (setting chưa có key → off). Seed demo/local bật `true`.
- Khi tắt:
  - Ẩn: tab/nút báo giá trên trang chuyến đi, cột + bộ lọc "Báo giá" ở Requests, nhãn báo giá ở Pipeline, option "Chốt từ báo giá", việc "Khách xác nhận" ở Hôm nay.
  - Route: `/quotes/[id]`, `/p/[token]`, `/program-preview/[id]` → 404.
  - Server actions báo giá / xác nhận chương trình trả lỗi; `quoteId` gửi lên khi chốt booking bị bỏ qua.
  - Không xoá dữ liệu báo giá cũ.
- Sales làm báo giá & chương trình bằng Google Docs/Sheets và dán link ở tab **Tài liệu** như trước.
- Code: `src/lib/features.ts`, `src/lib/data/features.ts`.

## Nhà cung cấp nhập tự do
- Ô "Nhà cung cấp" trên Phiếu điều tour gợi ý tên đã dùng (mọi phiếu + danh mục), gộp biến thể cùng khoá (bỏ dấu / hoa thường / ký tự).
- Cảnh báo **gần trùng** ("Xe Minh Phat" ↔ "Xe Minh Phát", lệch 1–2 ký tự, tên nằm gọn trong tên kia) với nút dùng tên đã có → tránh tách 1 NCC thành nhiều ở trang Trả NCC / công nợ.
- Danh mục NCC (D1) vẫn có nhưng không bắt buộc. Code: `src/lib/domain/suppliers.ts`.

## Dòng "Chi phí chuẩn (import)"
Booking import từ Manage Bookings có 1 dòng tổng chi phí. Để không tính chi phí 2 lần:
- Phiếu điều tour hiện banner khi booking chưa "Điều xong" mà vẫn còn dòng này.
- Thêm dịch vụ chi tiết đầu tiên → tick sẵn "Xoá dòng Chi phí chuẩn (import)" (audit `replace_import_cost`).
- Hôm nay nhắc tour khởi hành ≤ 14 ngày mà chi phí vẫn chỉ là dòng import.
- Tour còn điều trên phiếu Google Sheets: giữ nguyên dòng này. Importer phiếu điều tour (sau này) chỉ thay các booking còn "nguyên trạng import".

## Nhắc cut-off
Hôm nay (điều hành): booking có `Cut-off` (cột COD của LIST OF BOOKINGS) trong ≤ 3 ngày hoặc đã quá hạn, tour chưa khởi hành, chưa "Điều xong" (`CUTOFF_DAYS` trong `src/lib/today.ts`).

## Chuyển đổi theo ngày khởi hành
- Tour khởi hành trước ngày X (mặc định release + 14 ngày): tiếp tục điều trên phiếu Google Sheets; app giữ dòng tổng chi phí, cập nhật chi phí thực khi tour xong rồi bấm "Điều xong".
- Tour khởi hành từ ngày X và mọi booking mới: điều trên app.

## Database
Không có migration mới — mọi bảng/cột của D1–D4, O1–O3 đã có trên Supabase.
