# Import danh mục NCC (đợt 1)

> **Đã thay bằng import theo mẫu chuẩn .xlsx (D22 GĐ3)** — xem [`CATALOG.md`](CATALOG.md) §5. Trên giao diện chỉ còn phần **GUIDE** (danh bạ guide từ CSV, cuối trang `/catalog/import`); khách sạn, vé, bảng giá chuẩn nhập qua mẫu mới. Tài liệu dưới đây giữ để tra cứu dữ liệu đã nhập bằng bộ cũ.

Nguồn: Google Sheets **"Tổng Hợp Báo Giá Ksan, Xe, Vé Thắng Cảnh, Guide"**. Trang: **Danh mục & giá › Import từ Sheets** (`/catalog/import`, Quản trị / Quản lý).

| Tab (CSV) | Vào app | Ghi chú |
|---|---|---|
| KHÁCH SẠN | Nhà cung cấp | Cột Vị trí kéo xuống; Hạng / SL phòng / Hạng phòng / Lưu ý / link Báo giá (Drive) → ghi chú NCC. Mục cuối tab (Tour ghép, Nhà hàng, Cooking class, Jeep tour, Vé thăm quan, Nước ngoài, Sân golf) → loại NCC tương ứng. Miền suy ra từ tỉnh. Giá khách sạn nằm trong file hợp đồng ở Drive — **không nhập giá**. |
| VÉ THẮNG CẢNH | Sản phẩm vé + giá | City kéo xuống; mỗi cột "Price YYYY" → giá cả năm. "746.000 - 792.000" → ngày thường / cuối tuần. "N/A" bỏ qua. |
| GUIDE | Guide & tài xế (loại Guide) | 3 khối Miền Bắc / Trung / Nam. Chỉ nhập **tên, SĐT, ngôn ngữ, đánh giá, miền**. Cột THÔNG TIN (CCCD, ngày sinh, địa chỉ, STK, số thẻ) **không đọc**; ô đánh giá có dấu hiệu thông tin cá nhân cũng bỏ. |

## Bảng giá chuẩn
File `bang-gia-chuan.csv`: chuyển từ **công thức** tab " Update 21 sept 26" của "Bảng tính giá template" (giá nằm trong công thức theo loại xe / lựa chọn, CSV tải thẳng từ Sheets sẽ ra 0). Mỗi dòng = 1 dịch vụ × 1 lựa chọn → 1 sản phẩm + 1 giá, hiệu lực **21/09/2026 – 31/12/2027**, tag `SHEET-GIA` (nhập lại: cập nhật / ngưng sản phẩm đã import, không đụng sản phẩm từ file NCC hay nhập tay). Vé thắng cảnh có ở cả 2 nguồn (đã chốt giữ cả hai). Code: `src/lib/import/price-list.ts`, test `tests/price-list-import.test.ts`.

Chưa làm (đợt 2): bảng giá xe theo tuyến × số chỗ (mỗi tab một bố cục — chờ điều hành xác nhận tab còn dùng & đơn vị giá).

## Nhập lại
- Dòng do import tạo có `import_tag = 'SHEET-NCC'` (migration `db/0104_catalog_import.sql`).
- Trùng tên NCC (không phân biệt hoa thường / dấu) hoặc trùng SĐT guide: dòng import → **cập nhật**; dòng nhập tay → **giữ nguyên**.
- Dòng import không còn trong file → **ngưng dùng** (không xoá vì có thể đã gắn vào phiếu điều tour). Giá vé của sản phẩm import được thay toàn bộ.
- "Chạy thử" không ghi gì; "Nhập" chạy trong 1 transaction.

Code: `src/lib/import/catalog.ts` (parser thuần, test `tests/catalog-import.test.ts`), `catalog-write.ts`, `src/app/actions/catalog-import.ts`.
