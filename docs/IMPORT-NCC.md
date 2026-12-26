# Import danh bạ guide (CSV)

Khách sạn, vé, bảng giá nhập qua mẫu `.xlsx` ([`CATALOG.md`](CATALOG.md) §5); bộ nhập theo bố cục sheet cũ đã gỡ (12/2026). Trang này chỉ còn danh bạ guide: thẻ *Danh bạ guide* cuối trang `/catalog/import` (Quản trị / Quản lý).

- File: CSV của tab **GUIDE**, 3 khối cột Miền Bắc / Trung / Nam. Chỉ nhập **tên, SĐT, ngôn ngữ, đánh giá, miền**. Cột THÔNG TIN (CCCD, ngày sinh, địa chỉ, STK, số thẻ) **không đọc**; ô đánh giá có dấu hiệu thông tin cá nhân cũng bỏ.
- Trùng SĐT (không có SĐT thì trùng tên): guide do import tạo (`import_tag = 'SHEET-NCC'`) → cập nhật; guide nhập tay → giữ nguyên.
- Guide import không còn trong file → **ngưng dùng** (không xoá vì có thể đã gắn vào phiếu điều tour). File không đọc được dòng nào thì không ngưng ai.
- "Chạy thử" không ghi gì; "Nhập" chạy trong 1 transaction, ghi `audit_log`.

Code: `src/lib/import/guides.ts` (parser thuần, test `tests/guide-import.test.ts`), `guides-write.ts`, `src/app/actions/guide-import.ts`.
