# Nhà cung cấp & Danh mục — thiết kế lại (D22)

> Trạng thái: **đề xuất, chờ duyệt** (12/2026). Chưa có migration / code. Khi duyệt xong làm theo lộ trình ở mục 8.
> Thay thế dần D1 (`db/0007_catalog.sql`) và hai bộ import theo bố cục sheet cũ (`SHEET-NCC`, `SHEET-GIA` — `docs/IMPORT-NCC.md`).
> Hướng: **app là chuẩn, Google Sheets phải theo mẫu của app** — có file mẫu `docs/templates/catalog-import-template.xlsx`.

## 1. Vấn đề của mô hình hiện tại

| # | Hiện trạng | Hệ quả |
|---|---|---|
| 1 | `product` vừa là *dịch vụ để báo giá* vừa gắn **tối đa 1 NCC** | Một dịch vụ (xe HN – Hạ Long 16 chỗ) có nhiều NCC thật, mỗi NCC một giá → không lưu được |
| 2 | Phiếu điều tour lưu **tên NCC gõ tự do** (`ops_service.supplier_name`), `supplier_id` tuỳ chọn | Công nợ / Trả NCC / lịch sử NCC không tin được; phải vá bằng gợi ý "Có phải …?" |
| 3 | NCC khách sạn có, **giá phòng không có** | Nhóm chi phí lớn nhất của báo giá phải nhập tay |
| 4 | Không có mã ổn định; import khớp theo **tên** | Đổi tên = tạo bản ghi mới; import phụ thuộc bố cục từng sheet |
| 5 | Lựa chọn của dịch vụ (loại xe, gói) đoán từ tên (`"… — 16 chỗ"`, `groupProducts`) | Dễ gộp sai, sheet phải viết tên đúng kiểu |
| 6 | Liên hệ, ngân hàng, điều khoản thanh toán là ô chữ tự do | Không có người liên hệ theo vai trò, không xác minh tài khoản ngân hàng, không tính được hạn trả NCC |
| 7 | Không có hợp đồng / hiệu lực hợp đồng | Không biết giá nào theo hợp đồng nào, không cảnh báo hết hạn |

## 2. Nguyên tắc (best practice)

1. **Ba lớp tách bạch**: *NCC* (ai cung cấp) — *Dịch vụ* (bán / báo giá cái gì) — *Giá* (bao nhiêu, của ai, khi nào, theo hợp đồng nào).
2. **Mã ổn định** cho mọi dữ liệu gốc (NCC, dịch vụ, hợp đồng). Mã không đổi khi đổi tên; import / export khớp theo **mã**, không theo tên.
3. **Một bảng giá duy nhất**: giá chuẩn (để báo giá) là dòng giá **không có NCC**; giá NCC là dòng giá **có NCC**. Cùng một cách tra giá (`priceFor`).
4. **Giao dịch chụp lại (snapshot)**: báo giá, phiếu điều tour giữ giá / tên tại thời điểm tạo; sửa danh mục không làm đổi giao dịch cũ (như hiện nay).
5. **Không xoá dữ liệu gốc, chỉ ngưng** (`status` / `active`). Dữ liệu gốc đã dùng trong giao dịch luôn tra lại được.
6. **Dữ liệu nhạy cảm tách riêng và có kiểm soát**: tài khoản ngân hàng NCC ở bảng riêng, chỉ kế toán / quản lý sửa, mỗi lần sửa ghi `audit_log` và báo kế toán; tài khoản chưa xác minh → cảnh báo khi trả tiền. **Không nhập ngân hàng qua file**.
7. **Import an toàn**: chạy thử → bảng chênh lệch (tạo / sửa / không đổi / lỗi) → nhập trong 1 transaction → lưu lần nhập (`import_batch`). Lỗi chặn nhập; cảnh báo không chặn.
8. **Rõ ràng hơn ngầm định**: dòng không có trong file **không** bị tự ngưng; muốn ngưng thì ghi `active = FALSE`. Cột không có trong file → không đụng; cột có mà ô trống → xoá giá trị.
9. **Hai chiều (round-trip)**: xuất dữ liệu hiện có ra **đúng mẫu import** → sửa trên Sheets → nhập lại.

## 3. Mô hình dữ liệu

```
                     supplier_contact     supplier_bank_account
                            │                    │
city ──< supplier >─────────┴────────────────────┘
          │   │
          │   └──< supplier_contract
          │               │
          │   ┌───────────┘ (contract_id)
          │   │
          ├──< product_price (rate) >── product >── city (city_ids)
          │        supplier_id NULL = giá chuẩn       │
          │                                            │
          └──< supplier_product >──────────────────────┘   (NCC nào cung cấp dịch vụ nào, NCC ưu tiên)

resource (guide / tài xế) ── supplier_id (người nhận tiền)
ops_service ── supplier_id (bắt buộc khi xác nhận) ── product_id ── quote_line_id
```

### 3.1 `supplier` — Nhà cung cấp (mở rộng bảng hiện có)

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `code` | text, **unique, bắt buộc** | Mã ổn định, xem mục 4 |
| `name` | text | Tên giao dịch (hiện trong app) |
| `legal_name`, `tax_code` | text | Tên pháp lý, MST — dùng cho hoá đơn đầu vào / MISA sau này |
| `types` | text[] | Một NCC có thể nhiều loại: `HOTEL`, `CRUISE`, `TRANSPORT`, `GUIDE`, `RESTAURANT`, `ATTRACTION`, `TOUR_OPERATOR`, `TICKETING`, `OVERSEAS_DMC`, `INSURANCE`, `OTHER` |
| `status` | text | `DRAFT` (tạo nhanh, thiếu thông tin) · `ACTIVE` · `INACTIVE` · `BLOCKED` (không cho chọn, kèm lý do ở `note`) |
| `city_id`, `region`, `address`, `website` | | Miền tự suy từ thành phố nếu trống |
| `currency` | text | Tiền tệ mặc định của NCC (`VND` / `USD`) |
| `payment_method` | text | `PREPAY` (trả trước) · `ON_SERVICE` (trả khi dùng) · `AFTER_SERVICE` (sau N ngày) · `MONTHLY` (cuối tháng + N ngày) |
| `payment_days`, `deposit_pct` | int, decimal | Dùng tính **hạn trả NCC** và tuổi nợ |
| `rating` | int 1–5 | Đánh giá nội bộ |
| `note`, `import_tag` | | |

Cột cũ `category`, `contact_name`, `phone`, `email`, `payment_terms`, `bank_info` giữ lại (migration chỉ cộng thêm) nhưng **không dùng nữa**; dữ liệu được chép sang bảng mới.

### 3.2 `supplier_contact` — Người liên hệ

`supplier_id`, `name`, `role` (`SALES` · `RESERVATION` · `ACCOUNTING` · `OPERATION` · `OTHER`), `phone`, `email`, `whatsapp`, `is_primary`, `note`.
Phiếu gửi NCC (`supplier_request`) gửi tới người liên hệ `RESERVATION` (không có thì người chính).

### 3.3 `supplier_bank_account` — Tài khoản ngân hàng

`supplier_id`, `bank_name`, `account_no`, `account_name`, `branch`, `currency`, `is_default`, `verified_by_id`, `verified_at`.
- Chỉ Kế toán / Quản lý / Quản trị xem đầy đủ và sửa; vai trò khác thấy số đã che (`****1234`).
- Mỗi lần thêm / đổi số, ngân hàng, chủ tài khoản: ghi `audit_log`, bỏ trạng thái đã xác minh, báo Kế toán + Quản lý. Người vừa nhập không tự xác minh (`entered_by_id`, `canVerifySupplierBank`), trừ Quản lý / Quản trị. Trả NCC vào tài khoản chưa xác minh → cảnh báo.

### 3.4 `supplier_contract` — Hợp đồng / bảng giá NCC

`code` (unique), `supplier_id`, `title`, `valid_from`, `valid_to`, `currency`, `file_url` (Drive), `cancellation_policy`, `child_policy`, `note`, `active`.
- Giá NCC gắn hợp đồng (`product_price.contract_id`) để biết giá theo văn bản nào.
- Cảnh báo ở Hôm nay của Ops Manager / Quản lý: hợp đồng hết hạn trong 60 ngày, hoặc có giá NCC còn hiệu lực sau ngày hết hạn hợp đồng.

### 3.5 `product` — Dịch vụ (mỗi dòng là 1 *lựa chọn* cụ thể, như hiện nay)

Thêm cột:

| Cột | Ghi chú |
|---|---|
| `code` | **unique, bắt buộc** — mã lựa chọn, vd `TRN-HANOI-HALONG-16S` |
| `service_code` | Mã dịch vụ gom các lựa chọn, vd `TRN-HANOI-HALONG` → thay việc đoán từ tên trong `groupProducts` |
| `option_label` | Nhãn lựa chọn: "16 chỗ", "Deluxe Double", "2N1Đ" |
| `name_en` | Tên tiếng Anh ngắn (chương trình gửi khách); `description_en` vẫn là mô tả dài |
| `vehicle_seats` | Số chỗ (int) thay cho đoán "N chỗ" trong chữ; `vehicle` giữ cho loại xe (Limousine…) |

Hai kiểu dịch vụ, phân biệt bằng `product.supplier_id`:

- **Dịch vụ chung** (`supplier_id` trống): xe theo tuyến, guide theo ngày, nước, bảo hiểm, tips, eVisa… Có **giá chuẩn** để báo giá; nhiều NCC cung cấp qua `supplier_product`, mỗi NCC có thể có giá riêng.
- **Dịch vụ của một NCC** (`supplier_id` có): hạng phòng khách sạn, cabin du thuyền, set menu nhà hàng, tour ghép của một hãng. **Bắt buộc với `HOTEL` và `CRUISE`**. Giá là giá của chính NCC đó (theo hợp đồng); không cần giá chuẩn riêng.

Báo giá chọn khách sạn theo 2 bước: chọn khách sạn (NCC loại `HOTEL` ở thành phố của ngày) → chọn hạng phòng (`option_label`).

### 3.6 `supplier_product` — NCC nào cung cấp dịch vụ nào

`supplier_id`, `product_id`, `preferred` (tối đa 1 NCC ưu tiên / dịch vụ — unique index một phần), `supplier_ref` (tên / mã dịch vụ bên NCC), `active`, `note`. Unique (`supplier_id`, `product_id`).

### 3.7 `product_price` — Bảng giá (giá chuẩn + giá NCC)

Giữ bảng, thêm cột:

| Cột | Ghi chú |
|---|---|
| `supplier_id` | Trống = **giá chuẩn**; có = **giá NCC** |
| `contract_id` | Hợp đồng nguồn của giá NCC |
| `currency` | `VND` (mặc định) / `USD` — báo giá quy đổi theo tỷ giá của báo giá rồi chụp lại |
| `pax_type` | `ALL` · `ADULT` (dòng cũ có thể là `CHILD` · `INFANT`: chỉ lưu, không dùng tính tiền — giá trẻ em theo % của báo giá, form chỉ còn Mọi khách / Người lớn) |
| `vat_included` | `TRUE` / `FALSE` / trống (chưa rõ) |

Giữ nguyên: mùa (`NORMAL` / `PEAK` / `TET`), hiệu lực từ–đến, loại ngày, khoảng khách, giá, ghi chú.
Kiểm tra chồng giá (`overlappingPrices`) theo nhóm (`product_id`, `supplier_id`, `pax_type`).

**Tra giá** (mở rộng `priceFor`):
- *Báo giá* (giá vốn dự kiến): giá chuẩn → nếu không có: giá của NCC ưu tiên → nếu không có: giá của NCC sở hữu (dịch vụ của một NCC).
- *Điều tour*: giá của NCC đang chọn cho ngày / số khách đó → nếu không có: giữ giá vốn lúc báo giá.

### 3.8 Thay đổi ở các bảng giao dịch

- **`ops_service`**: `supplier_id` **bắt buộc khi chuyển sang "Đã gửi yêu cầu" / "Đã xác nhận"** và khi trả NCC (kiểm tra ở server). `supplier_name` vẫn lưu (snapshot tên lúc đó). Ô NCC đổi thành ô chọn có tìm kiếm + nút **"Tạo NCC nhanh"** (chỉ tên + loại → `DRAFT`).
- **Tạo phiếu điều tour từ báo giá** (`opsServicesFromQuote`): NCC = NCC sở hữu dịch vụ → hoặc NCC ưu tiên; giá = giá NCC đó (nếu có) → hoặc giá vốn lúc báo. Hiện chênh lệch so với báo giá như hiện nay (`compareCosts`).
- **`resource`** (guide / tài xế): thêm `supplier_id` = người / công ty nhận tiền. Guide tự do có NCC loại `GUIDE` riêng (tạo trong app; **không nhập thông tin cá nhân / ngân hàng của guide qua file**).
- **Công nợ NCC**: theo từng NCC = tổng dịch vụ không huỷ − đã trả; hạn trả tính từ `payment_method` + `payment_days` theo ngày dùng dịch vụ; chia tuổi nợ (chưa đến hạn · quá 1–30 · 31–60 · >60 ngày).

### 3.9 `import_batch` — Lần nhập

`id`, `kind` (`catalog`), `file_name`, `created_by_id`, `created_at`, `summary` (jsonb: số tạo / sửa / không đổi theo từng tab, cảnh báo). Mỗi thay đổi ghi `audit_log` kèm `batch_id` để tra / hoàn tác tay.

## 4. Quy ước mã

Chữ in hoa `A–Z`, số, dấu `-`; tối đa 40 ký tự; **không đổi sau khi tạo** (đổi tên NCC / dịch vụ thì giữ mã).

| Đối tượng | Mẫu | Ví dụ (giả) |
|---|---|---|
| Thành phố | có sẵn trong `app.city` | `HANOI`, `HA_LONG`, `HOI_AN` |
| NCC | `{LOẠI}-{THÀNH PHỐ}-{TÊN NGẮN}` | `HTL-HANOI-SAMPLEA`, `TRN-HANOI-DEMOCAR` |
| Dịch vụ (`service_code`) | `{NHÓM}-{THÀNH PHỐ / TUYẾN}-{DỊCH VỤ}` | `TRN-HANOI-HALONG`, `TKT-HUE-CITADEL` |
| Lựa chọn (`code`) | `{service_code}-{LỰA CHỌN}` | `TRN-HANOI-HALONG-16S`, `HTL-HANOI-SAMPLEA-DLX` |
| Hợp đồng | `{mã NCC}-{NĂM}` | `HTL-HANOI-SAMPLEA-2027` |

Tiền tố nhóm: `TRN` Xe · `JTR` Tour ghép · `HTL` Khách sạn · `CRU` Du thuyền · `GDE` Guide · `MEA` Bữa ăn · `TKT` Vé · `WAT` Nước · `INS` Bảo hiểm · `VSA` eVisa · `TIP` Tips · `SUR` Phụ thu · `FLT` Vé máy bay / tàu · `OVS` Tour nước ngoài.
Tiền tố loại NCC: `HTL` `CRU` `TRN` `GDE` `RES` (nhà hàng) `ATT` (điểm tham quan) `TOP` (hãng tour) `TKG` (đại lý vé) `DMC` (đối tác nước ngoài) `INS` `OTH`.

App gợi ý mã khi tạo trên giao diện; trong file thì người nhập tự đặt theo quy ước.

## 5. File import (hợp đồng dữ liệu giữa Sheets và app)

### 5.1 Định dạng

- **Một file `.xlsx`, nhiều tab** (Google Sheets: *Tệp › Tải xuống › Microsoft Excel*). Tên tab và tên cột **cố định** (tiếng Anh, `snake_case`); dòng 1 là tiêu đề, dữ liệu từ dòng 2. Thứ tự cột không quan trọng; cột lạ → cảnh báo, bỏ qua.
- Ngày: ô kiểu ngày, hoặc chữ `yyyy-mm-dd`. Số: ô kiểu số (không dấu phân cách hàng nghìn). Đúng / sai: `TRUE` / `FALSE`. Danh sách: phân cách bằng dấu phẩy.
- Tab bắt đầu bằng `_` hoặc tên `HUONG_DAN` bị bỏ qua (dùng cho danh sách chọn / hướng dẫn).
- File mẫu: [`docs/templates/catalog-import-template.xlsx`](templates/catalog-import-template.xlsx) — có tab hướng dẫn, danh sách chọn (`_REF`) và ô chọn (data validation), dữ liệu ví dụ **giả**. Bản chính thức sẽ do app sinh ở nút **Tải mẫu** (luôn khớp code + danh sách thành phố hiện tại) và **Xuất dữ liệu** (mẫu kèm dữ liệu hiện có).

### 5.2 Các tab, cột và cách nhập

`*` = bắt buộc. Thứ tự xử lý: SUPPLIERS → CONTACTS → CONTRACTS → PRODUCTS → SUPPLIER_PRODUCTS → RATES (tab sau được tham chiếu mã ở tab trước **hoặc** đã có trong app).

**SUPPLIERS** — thêm / sửa theo `code`.

| Cột | Giá trị |
|---|---|
| `code`* | Mã NCC |
| `name`* | Tên giao dịch |
| `types`* | Một hay nhiều loại, phẩy: `HOTEL,RESTAURANT` |
| `status` | `ACTIVE` (mặc định) · `DRAFT` · `INACTIVE` · `BLOCKED` |
| `legal_name`, `tax_code`, `address`, `website`, `note` | Chữ |
| `city_code` | Mã thành phố (`_REF`) |
| `region` | Bỏ trống để tự suy từ thành phố |
| `currency` | `VND` (mặc định) · `USD` |
| `payment_method` | `PREPAY` · `ON_SERVICE` · `AFTER_SERVICE` · `MONTHLY` |
| `payment_days`, `deposit_pct`, `rating` | Số |

**CONTACTS** — với mỗi `supplier_code` có trong tab: **thay toàn bộ** người liên hệ của NCC đó.
Cột: `supplier_code`*, `name`*, `role` (`SALES` · `RESERVATION` · `ACCOUNTING` · `OPERATION` · `OTHER`), `phone`, `email`, `whatsapp`, `is_primary`, `note`.

**CONTRACTS** — thêm / sửa theo `code`.
Cột: `code`*, `supplier_code`*, `valid_from`*, `valid_to`*, `title`, `currency`, `file_url`, `cancellation_policy`, `child_policy`, `active`, `note`.

**PRODUCTS** — thêm / sửa theo `code`.

| Cột | Giá trị |
|---|---|
| `code`*, `service_code`* | Xem mục 4 |
| `category`* | `TRANSPORT` · `JOIN_TOUR` · `HOTEL` · `CRUISE` · `GUIDE` · `MEAL` · `TICKET` · `WATER` · `INSURANCE` · `EVISA` · `TIPS` · `SURCHARGE` · `FLIGHT` · `OVERSEAS_TOUR` |
| `name_vi`* | Tên dịch vụ (không kèm lựa chọn) |
| `option_label` | "16 chỗ", "Deluxe Double"… trống nếu dịch vụ chỉ có 1 lựa chọn |
| `unit`* | `VEHICLE_TRIP` · `PAX` · `ROOM_NIGHT` · `DAY` · `MEAL` · `TICKET` · `ITEM` |
| `city_codes` | Phẩy: `HANOI,HA_LONG` |
| `region` | Trống = suy từ thành phố |
| `supplier_code` | **Bắt buộc với HOTEL, CRUISE** (dịch vụ của một NCC) |
| `vehicle_seats`, `vehicle_type`, `km` | Xe |
| `name_en`, `description_en`, `rule_note` | Chữ |
| `active` | `TRUE` (mặc định) / `FALSE` |

**SUPPLIER_PRODUCTS** — thêm / sửa theo (`supplier_code`, `product_code`).
Cột: `supplier_code`*, `product_code`*, `preferred`, `supplier_ref`, `active`, `note`. Hai NCC ưu tiên cho cùng dịch vụ → lỗi.

**RATES** — với mỗi cặp (`product_code`, `supplier_code`) có trong tab: **thay toàn bộ** các dòng giá của cặp đó (giá cũ ghi lại ở `audit_log`; báo giá đã gửi không đổi vì đã chụp giá).

| Cột | Giá trị |
|---|---|
| `product_code`* | |
| `supplier_code` | **Trống = giá chuẩn**; có = giá NCC |
| `contract_code` | Hợp đồng của NCC đó |
| `season` | `NORMAL` (mặc định) · `PEAK` · `TET` |
| `valid_from`*, `valid_to`* | Ngày |
| `day_type` | `ALL` (mặc định) · `WEEKDAY` · `WEEKEND` |
| `pax_type` | `ALL` (mặc định) · `ADULT` · `CHILD` · `INFANT` |
| `min_pax`, `max_pax` | Khoảng số khách |
| `currency` | `VND` (mặc định) · `USD` |
| `cost`* | Giá vốn ≥ 0 |
| `vat_included` | `TRUE` / `FALSE` / trống |
| `note` | |

### 5.3 Kiểm tra khi chạy thử

**Lỗi (chặn nhập)**: thiếu cột / ô bắt buộc; giá trị ngoài danh sách; mã sai quy ước; mã trùng trong tab; tham chiếu mã không tồn tại; `valid_to < valid_from`; `max_pax < min_pax`; `cost < 0`; HOTEL / CRUISE thiếu `supplier_code`; giá NCC cho dịch vụ của NCC khác; hợp đồng không thuộc NCC của dòng giá; 2 NCC ưu tiên.

**Cảnh báo (vẫn nhập)**: dòng giá chồng nhau (cùng mùa / loại ngày / khoảng khách); giá ngoài hiệu lực hợp đồng; dịch vụ đang dùng không có giá cho 12 tháng tới; NCC `ACTIVE` thiếu người liên hệ; cột lạ.

Kết quả chạy thử: theo từng tab — số **tạo / sửa / không đổi / ngưng**, danh sách sửa kèm giá trị cũ → mới, lỗi / cảnh báo kèm **tab + dòng** để sửa trên Sheets.

### 5.4 Không nằm trong file

Tài khoản ngân hàng NCC (nhập & xác minh trong app), guide / tài xế (`resource`, import riêng như hiện nay, không có thông tin cá nhân), thành phố (quản lý ở tab Thành phố; file chỉ dùng mã), quy tắc chọn xe (Thông số kinh doanh).

## 6. Giao diện

- **Menu Điều hành › Nhà cung cấp** (`/suppliers`): danh sách lọc theo loại / thành phố / trạng thái, tìm theo tên / mã / SĐT; NCC `DRAFT` nổi lên để hoàn thiện.
- **`/suppliers/<id>`**, tab (`UrlTabs`): *Thông tin* (liên hệ, ngân hàng, điều khoản) · *Dịch vụ & giá* · *Hợp đồng* · *Booking* (dịch vụ đã đặt) · *Công nợ* (còn phải trả, tuổi nợ, lịch sử trả).
- **Quản lý › Danh mục & giá** (`/catalog`): tab *Dịch vụ* (gom theo `service_code`, mở ra thấy lựa chọn) · *Thành phố*; nút *Import / xuất* → `/catalog/import`. Bỏ tab Nhà cung cấp.
- **Import**: ô trống ở cột có trong file = xoá giá trị cũ; cột không có trong file = giữ nguyên (sửa vài cột bằng file rút gọn được). Số "Sửa" ở tab CONTACTS / RATES đếm mọi dòng của nhóm bị thay.
- **`/catalog/<id>`**: *Giá chuẩn* · *Giá NCC* (theo NCC, ★ ưu tiên) · Lịch giá · Mô tả · Lịch sử.
- **Phiếu điều tour**: ô chọn NCC lọc theo loại dịch vụ + thành phố, NCC ưu tiên lên đầu, hiện giá NCC cho ngày đó; nút Tạo NCC nhanh.
- **Báo giá**: chọn dịch vụ theo `service_code` → lựa chọn; khách sạn: chọn khách sạn → hạng phòng.

## 7. Phân quyền

| | Xem NCC | Sửa NCC, liên hệ | Tạo NCC nhanh | Ngân hàng NCC | Dịch vụ + giá chuẩn | Giá NCC + hợp đồng | Import / xuất |
|---|---|---|---|---|---|---|---|
| Quản trị, Quản lý | ✓ | ✓ | ✓ | ✓ sửa + xác minh | ✓ | ✓ | ✓ |
| Ops Manager | ✓ | ✓ | ✓ | xem (che số) | xem | ✓ | xuất |
| Ops | ✓ | ✓ | ✓ | xem (che số) | xem | xem | — |
| Kế toán | ✓ | — | — | ✓ sửa + xác minh số người khác nhập | xem | xem | xuất |
| Sales Manager, Sales | ✓ (không ngân hàng) | — | — | — | xem | xem | — |
| Marketing, User | — | — | — | — | — | — | — |

Mọi kiểm tra ở server (`src/lib/rbac.ts`: thêm `canEditSupplierRates`, `canManageSupplierBank`, `canImportCatalog`).

## 8. Lộ trình triển khai

| GĐ | Nội dung | Migration |
|---|---|---|
| **1. NCC chuẩn** | Cột mới của `supplier` + `supplier_contact` / `supplier_bank_account` / `supplier_contract`; chép dữ liệu cột cũ sang; trang `/suppliers` + chi tiết; Tạo NCC nhanh; bắt buộc `supplier_id` khi xác nhận dịch vụ / trả NCC; công cụ **gộp tên NCC gõ tay** (xem trước, ghi `audit_log`) | `0121_supplier_master.sql` — **xong** |
| **2. Dịch vụ & giá NCC** | `product.code / service_code / option_label / name_en / vehicle_seats`; `supplier_product`; cột mới `product_price`; `priceFor` theo NCC + loại khách + tiền tệ; tab Giá NCC; tự điền NCC + giá khi tạo phiếu điều tour; `groupProducts` theo `service_code`; khách sạn theo hạng phòng trong báo giá | `0122_catalog_rates.sql` — **xong** (thẻ *Nhà cung cấp* ở trang dịch vụ; tab *Dịch vụ & giá* ở hồ sơ NCC sửa giá ngay trong bảng — quyền Ops Manager / Quản lý; bản chốt báo giá → phiếu điều tour chọn NCC mặc định + giá NCC, USD đổi theo tỷ giá, không có giá NCC thì giữ giá vốn báo giá) |
| **3. Import / xuất theo mẫu** | `import_batch`; đọc `.xlsx` (thêm thư viện đọc Excel); chạy thử / bảng chênh lệch / nhập; Tải mẫu + Xuất dữ liệu; bỏ hai bộ import cũ (`SHEET-NCC`, `SHEET-GIA`). Production đang là môi trường thử → **làm sạch danh mục thử rồi nhập lại theo mẫu** (sẽ liệt kê số dòng sẽ xoá và xin xác nhận trước) | `0123_import_batch.sql` — **xong** (trang `/catalog/import`: Tải mẫu / Xuất dữ liệu `/api/catalog/template[?data=1]`, chạy thử → nhập; code `src/lib/import/catalog-template.ts` (thuần, test `tests/catalog-template-import.test.ts`), `xlsx.ts` (exceljs), `catalog-template-write.ts`, `src/app/actions/catalog-template.ts`; bộ cũ chỉ còn phần GUIDE). Làm sạch danh mục thử trên production: chờ có file thật |
| **4. Công nợ & cảnh báo** ✅ | Tuổi nợ theo NCC ở *Trả NCC* (Chưa đến hạn / 1–30 / 31–60 / >60, lọc NCC quá hạn); ~~mục Cần xử lý ở `/suppliers` + banner ở Hôm nay~~ (đã gỡ 12/2026 vì làm chậm trang, cùng trang Hôm nay) (Ops Manager / Quản lý thấy hết, Kế toán thấy mục TK): hợp đồng hết hạn ≤ 60 ngày chưa gia hạn (hoặc đã hết mà NCC còn dùng), giá hết ≤ 30 ngày chưa có kỳ sau, giá vượt hạn hợp đồng, NCC đang dùng (dịch vụ 90 ngày gần đây / còn nợ) thiếu liên hệ / điều khoản / TK, NCC còn nợ mà TK chưa xác minh, lựa chọn cần rà. **Chặn mềm** khi trả vào TK chưa xác minh: phải tick xác nhận (server kiểm tra lại), ghi `audit_log` và báo Kế toán — `src/lib/domain/supplier-alerts.ts` (còn `bankUnverified`, `agingBySupplier`), `src/lib/data/supplier-pay-guard.ts` | — |

Mỗi GĐ: domain thuần + test trong `tests/` (`supplier.test.ts`, `catalog.test.ts` mở rộng, `catalog-template-import.test.ts`), migration chạy lên Supabase trước khi merge.

## 8b. Dịch vụ → lựa chọn: lưới giá + tạo nhanh (12/2026)

Người dùng chọn cách A + C (bỏ cách "thuộc tính tự sinh tổ hợp"). **Không thêm bảng dịch vụ**: mã dịch vụ (`product.service_code`) là "cha", mỗi dòng `product` là một lựa chọn — mọi bảng giao dịch vẫn trỏ `product_id` như cũ.

- **Trường của dịch vụ** (sửa ở 1 lựa chọn → áp cho mọi lựa chọn cùng mã dịch vụ **và cùng NCC**, chỉ trường vừa đổi): tên dịch vụ, mã dịch vụ, nhóm, vùng, đơn vị, thành phố. Trường của lựa chọn: nhãn, mã lựa chọn, tên tiếng Anh, loại xe / số chỗ, km, ghi chú, mô tả, trạng thái. Tên lưu = `Tên dịch vụ — nhãn` (`optionName` / `serviceBaseName`, `src/lib/domain/catalog-grid.ts`); form dịch vụ có ô **Tên dịch vụ** riêng, không phải tự gõ "— nhãn".
- **A. Lưới lựa chọn × giá** ở trang dịch vụ `/catalog/<id>` (`options-grid.tsx`): dòng = lựa chọn cùng mã dịch vụ, cột = *khung giá* (mùa + thời gian + loại ngày + loại khách + khoảng khách + tiền tệ) của năm đang chọn, ô = giá chuẩn. Gõ rồi Enter / rời ô để lưu, xoá trắng = bỏ dòng giá, dán khối từ Excel / Sheet. "+ Thêm lựa chọn" (tuỳ chọn chép bảng giá của lựa chọn đang xem) kế thừa trường của dịch vụ + NCC đang cung cấp (dịch vụ chung); xe: số chỗ đọc từ nhãn "45 chỗ". "Khung giá" thêm cột. Giá riêng NCC (dịch vụ chung) vẫn ở thẻ *Nhà cung cấp*; bảng giá chi tiết từng dòng (ghi chú, hợp đồng, VAT) giữ bên dưới. Quyền: Quản lý / Quản trị; dịch vụ thuộc 1 NCC (hạng phòng, cabin…) thêm Ops Manager (`canEditServiceOptions`). Action: `src/app/actions/catalog-grid.ts` (`setGridPrices`, `addServiceOption`).
- **Danh sách `/catalog`** (12/2026): mỗi dòng là một **dịch vụ** (cùng nhóm + mã dịch vụ — `catalogServices`), kèm số lựa chọn, nhãn các lựa chọn và khoảng giá hôm nay; bấm vào mở lưới lựa chọn × giá. Giao diện chỉ dùng hai từ *Dịch vụ* và *Lựa chọn* (không dùng "Sản phẩm"). Mã dịch vụ có nhiều tên (dữ liệu nạp trùng mã) → nhãn lựa chọn kèm tên riêng.
- **C. Tạo lựa chọn ngay khi soạn báo giá**: đã gỡ (12/2026, danh mục còn 2 cấp). Dịch vụ chưa có trong danh mục thì *Tự nhập* ở bảng tính giá; hạng phòng mới thêm ở trang NCC.

## 9. Quyết định mặc định (đổi được khi duyệt)

1. Guide / tài xế giữ ở `resource` để phân công; tiền trả qua NCC liên kết (`resource.supplier_id`).
2. Giá NCC + hợp đồng: Ops Manager được sửa (người đàm phán); giá chuẩn chỉ Quản lý / Quản trị.
3. NCC chuyển sang menu Điều hành; Danh mục & giá giữ ở Quản lý.
4. Giá USD của NCC quy đổi theo tỷ giá của báo giá lúc chọn; phiếu điều tour vẫn ghi VND (ghi chú giá gốc). Ghi công nợ theo USD để sau.
5. Không nhập ngân hàng qua file; không tự ngưng dòng vắng mặt trong file.
6. Chưa làm: allotment phòng / hạn release, giá theo từng thứ trong tuần, hoa hồng NCC, đọc thẳng Google Sheets qua API (có thể thêm sau GĐ3 — cùng parser, chỉ khác nguồn).

## Hai cấp: NCC và dịch vụ (12/2026) — thay §5.2 phần dịch vụ và §8b

Bỏ cấp "lựa chọn". Người dùng chỉ thấy **nhà cung cấp** và **dịch vụ**; chỗ nào phần trên của tài liệu còn nói "lựa chọn" thì phần này đúng.

- **Khách sạn, tàu ngủ đêm**: NCC = khách sạn / tàu, dịch vụ = hạng phòng / loại cabin. Sửa giá ở hồ sơ NCC › Dịch vụ & giá: lưới hạng phòng × khung giá theo năm, sửa trong ô, dán khối giá, hoặc dán cả tên + giá để thêm nhiều hạng (`options-grid.tsx`, `addRooms`). Tên, vùng, thành phố lấy theo NCC.
- **Xe**: dịch vụ = tuyến. Loại xe là cột giá, tự chọn theo số khách. Trong DB vẫn có 1 dòng `product` / tuyến × loại xe do `app.sync_transport_catalog()` tự sinh, không ai nhập tay (docs/TRANSPORT.md).
- **Tour ghép, vé, bữa ăn, guide…**: mỗi dịch vụ một dòng, tên đủ nghĩa ("Hạ Long 1 ngày · Tên tàu"). db/0159 đổi các lựa chọn cũ thành dịch vụ riêng. Dịch vụ có thể có 0, 1 hoặc nhiều NCC; tính theo chiếc ghi `per_pax`.
- `groupProducts` (`quote-auto.ts`) chỉ còn gộp hai chỗ: hạng phòng theo NCC, loại xe theo tuyến.
- Mã dịch vụ (`code`, `service_code`) app tự đặt, không hiện ở form.

**Dịch vụ & giá** `/catalog?tab=` hotels · cruises · transport · join · tickets · other (`CATALOG_TABS`): khách sạn / tàu xem giá, *Sửa giá* sang hồ sơ NCC; Xe = đơn giá/km + tuyến (`transport/std-panel.tsx`); ba tab còn lại sửa giá ngay trong bảng, *Thêm dịch vụ* 6 ô (`flat-client.tsx`, `createService`, `setYearCost`). Giá theo số khách / nhiều mùa sửa ở trang dịch vụ.
**Sửa giá theo năm** (12/2026, `src/lib/domain/price-edit.ts`): bảng Vé / Tour ghép / Guide và hồ sơ NCC chọn năm (`?year=`, từ tháng 10 mở sẵn năm sau), ô giá = giá Thường của năm đó, cột *Kỳ giá* + các mức khác trong năm. Sửa năm sau không đụng giá năm nay (`planYearPrice` tách dòng từ 01/01); năm chưa có giá thì gõ vào ô là tạo dòng mới, số mờ là giá cũ báo giá đang tạm lấy. Lọc *Chưa đủ giá <năm>* ở mọi tab.
**Lưới hạng phòng**: bấm tiêu đề cột để đổi mùa / ngày, chép cột (+%), xoá cột cho mọi phòng một lần (`editPriceColumn`). Ô trùng giá hiện giá cao hơn (giá báo khách) kèm nút bỏ giá thấp.
**Ô số**: mọi ô tiền / km / % đọc bằng `readNum` (`src/lib/num-text.ts`; server `numField` ở `src/lib/zod-num.ts`; ô dùng chung `NumCell` / `NumField`): nhận 1.250.000, 1,250,000, 950k, 1,2tr, 80,5; không đọc được thì báo và giữ chữ; giá VND dưới 1.000đ bị chặn (`lowPrice`). Không dùng `z.coerce.number()` hay tự bỏ ký tự cho ô tiền.
**Quyền sửa giá** ở một chỗ `priceEditError`: giá chuẩn dịch vụ chung → Quản lý / Quản trị; giá NCC và hạng phòng → thêm Ops Manager; giá xe tự sinh → không ai.
**Nhà cung cấp** `/suppliers?tab=` hotels · cruises · transport · tours · other (`SUPPLIER_TABS`); tab Nhà xe có biểu giá, so với định mức và cài đặt giá xe.
**Thành phố** ở Thông số kinh doanh › Danh mục chọn (`settings/city-list.tsx`); *Tự gắn thành phố theo tên* chỉ hiện ở tab Khách sạn / Du thuyền khi còn chỗ chưa gắn.

**Bảng tính giá** (`tick-grid.tsx`): mỗi nhóm có tiêu đề cột riêng (`COL_SECTIONS`), dính đầu bảng khi cuộn. Xe: Loại xe · Km · Số xe; khách sạn / tàu: ô tên + ô hạng phòng · Số đêm · Số khách. Chọn khách sạn mà chưa chọn hạng phòng: dòng lưu với tên khách sạn, `productId` trống, giá 0, ô vàng. Đổi số đêm thì nối / bớt ngày; xoá trống ô số lượng là về số tự tính; đổi loại xe thì số xe tính lại nếu chưa sửa tay.

**File nhập / xuất** (`catalog-simple.ts`): 3 sheet không mã *Phòng & cabin* · *Dịch vụ khác* · *Xe*, nhận ra theo tên (dịch vụ: tên + vùng), **ô trống = giữ nguyên, không xoá gì**. Hai sheet đầu dịch sang PRODUCTS / SUPPLIER_PRODUCTS / RATES rồi qua `planTemplateImport` như cũ; sheet Xe ghi bằng `writeRoutes` trong cùng transaction. SUPPLIERS · CONTACTS · CONTRACTS giữ nguyên theo mã NCC. Giá USD, giá theo số khách và giá riêng của từng NCC không có trong file, sửa trên app. File mẫu cũ theo mã vẫn đọc được.

- **Chỉ ghi chỗ đã sửa** (12/2026): 3 sheet gọn có cột ẩn `_goc` = mã + các ô lúc xuất. Dòng y nguyên bị bỏ qua, ô y nguyên coi như trống → nhập file cũ không trả giá về cũ. Ô đã sửa mà app cũng vừa đổi → ghi theo file, kèm cảnh báo. Dòng gõ thêm / mẫu trống / file cũ không có cột này thì nhận theo tên như trước.
- **Khung giá**: Phòng & cabin sửa *đến ngày* (hoặc *từ ngày* mà khung còn chồng nhau) = đổi hạn khung đó; thêm khung cùng ngày bắt đầu với khung đang có → lỗi (hai khung cùng ngày bắt đầu thì app lấy giá cao hơn). Dịch vụ khác ghi *giá từ ngày* muộn hơn = giá mới từ ngày đó, giá cũ giữ nguyên; khung không còn trong app → lỗi dòng.
- **Chọn dòng**: cột *thường* = giá riêng ngày thường (`WEEKDAY`) nếu khung đó có, không thì giá mọi ngày; xuất và nhập dùng chung `slotRows` (trùng giá: dòng cao hơn; ghi số khác thì bỏ dòng thừa). NCC có 2 phòng cùng tên, hoặc app có 2 dịch vụ cùng tên + vùng mà dòng không có mã ẩn và file thiếu dòng → lỗi, không ghép bừa.
- **Không sửa được bằng file**: giá USD (ghi VND chồng lên là lỗi), giá theo số khách, giá riêng của NCC; cột *ghi chú* (chỉ đọc) nói phòng / dịch vụ nào có. Giá xe do định mức sinh không nhập qua RATES của file cũ.
- **Dịch vụ / phòng đang ngưng** mà file ghi tới → dùng lại. Dịch vụ mới nhận thứ tự cuối bảng tính giá. Sheet Xe ghi giá trọn 1 loại xe cho tuyến đang theo km → các loại xe khác chép giá đang tính.
- **Chạy thử** hiện theo đúng sheet người dùng mở: số dòng đã đọc, từng dòng đổi kèm giá cũ → mới (`rateChanges`); cảnh báo khi đổi quá 40% hoặc giá phòng dưới 50.000đ. Nhật ký dịch vụ ghi lại vài thay đổi đầu.

## Chưa có giá mới → tự lấy giá cũ (12/2026)

- Không ai phải bấm gì và không sinh dòng giá: `effectivePrice` (`src/lib/domain/catalog.ts`) lấy giá của ngày đó; chưa có thì **cùng ngày năm trước**, năm trước nữa… (đúng mùa, cuối tuần theo ngày khách đi); vẫn không có thì giá gần nhất đã hết hạn. Nhập giá mới là tự dùng giá mới. Không dùng "dòng giá cuối cùng" vì nhiều khách sạn hết giá đúng mùa cao điểm.
- Quanh Tết so theo ngày Tết (`src/lib/domain/tet.ts`, bảng Mùng 1 tới 2035). Đêm 30 – Mùng 5 mà không có giá Tết → cảnh báo riêng.
- Hiện ở đâu: nhãn "giá 2026" dưới đơn giá ở bảng tính giá, ô chọn dịch vụ, Tra giá theo ngày, form dịch vụ ở phiếu điều tour; cảnh báo (không chặn) khi gửi khách; giá ghi rõ chưa gồm VAT cũng có nhãn *chưa VAT* + cảnh báo (`noVat`; chưa ghi rõ thì không nhắc, app không tự cộng %); bộ lọc *Đang dùng giá cũ* ở Khách sạn / Du thuyền; MCP `search_catalog` trả `oldPrice`.
- *Cộng thêm cho giá cũ (% mỗi năm)* ở Thông số kinh doanh (`settings.oldPricePct`, mặc định 0).
- `priceFor` / `listPrice` vẫn là giá chính xác — sửa giá, nhập / xuất file dùng hai hàm này, không dùng giá cũ. Giá riêng của NCC cho dịch vụ chung hết hạn thì về giá chuẩn, không lấy giá NCC cũ.
- `slimPrices` gửi thêm giá đã hết hạn cần cho việc này (1 năm, cũ hơn chỉ khi còn ngày hở).
- Nút **Chép giá sang kỳ sau** (tuỳ chọn, khi NCC đã xác nhận): cả tab, một khách sạn / tàu, hoặc một dịch vụ; chọn % tăng mỗi năm và chép tới hết năm nào; **chỉ điền ngày chưa có giá** (xét riêng từng loại ngày / khách / cỡ đoàn: năm sau mới có giá cuối tuần thì giá thường vẫn được chép), gồm giá riêng của NCC, giá Tết dời theo ngày Tết; ghi chú "Tạm chép từ kỳ trước". Chép cả tab thì bỏ dịch vụ hết giá quá 1 năm (`copyPlan`, `src/lib/domain/price-expiry.ts`).
- Giá xe chưa có định mức và phụ phí xe: chọn biểu giá theo từng khoảng ngày (db/0161), biểu rẻ nhất hết hạn thì khoảng sau lấy biểu còn hiệu lực.
- **Trùng giá**: hai giá chuẩn khác tiền cho cùng mùa, loại ngày, cỡ đoàn và cùng ngày bắt đầu (hay gặp ở du thuyền nhập từ hợp đồng: giá giường phụ nằm chung giá cabin) → mọi nơi lấy **giá cao hơn** (`dearer`), danh sách có nhãn và bộ lọc *Trùng giá, cần rà* (`hasPriceClash`). Người biết hợp đồng bấm *bỏ* ở lưới giá NCC hoặc xoá dòng sai ở trang dịch vụ.
- **Du thuyền tính theo khách hay cabin**: dịch vụ `CRUISE` đơn vị `PAX` = giá / khách (ở cabin đôi). Hợp đồng ghi giá / cabin thì đặt `per_pax` = số khách mỗi cabin (ô *Giá tính theo* ở Sửa dịch vụ) → số cabin = khách ÷ `per_pax`, làm tròn lên; cabin đôi theo số phòng của đoàn, đoàn lẻ tính nửa cabin như khách sạn (`costCabins`), sang phiếu điều tour làm tròn đủ cabin. Mọi chỗ nhập giá tàu đều có ô *Giá tính theo*: lưới giá hồ sơ NCC (`setCabinUnit`), thêm cabin (`addRooms`, bắt buộc chọn), Thêm / Sửa dòng giá (`savePrice`), cột *tính theo* của sheet Phòng & cabin; giá tàu ở ô chọn và danh mục luôn kèm đơn vị (`cabinUnit`). Đổi tàu trên báo giá: đơn vị luôn theo tàu mới (`swapUnits`). Chưa chọn (`per_pax` trống) thì app tự nhận từ ghi chú giá khi đọc danh mục (`cabinPax`, `src/lib/domain/cabin-price.ts`): "giá / cabin" = 2 khách (giá còn hạn không nói thì đọc giá vừa hết hạn, để qua năm mới không tự lật sang theo khách), "cabin 3 khách" = 3, loại *Single* hoặc giá / khách = theo khách, dòng giường phụ bỏ qua, ghi chú không nói mà cabin đôi đắt hơn cabin Single cùng loại = giá cabin; không đủ dấu hiệu thì tạm tính theo khách và gắn nhãn *Giá cabin hay khách?* (lọc được ở tab Du thuyền); không ghi DB, người dùng chọn tay thì theo người dùng (1 = theo khách). Số tự nhận không được ghi vào DB khi lưu form / nhập file (`chosenPerPax`). Dòng báo giá soạn trước đó còn nhân theo khách: hoặc đơn vị ở danh mục vừa đổi: màn soạn báo và *Cập nhật giá* sửa cả số lượng (`cabinPerPaxFor`).
- **Tàu giá trọn chuyến** (`CRUISE`, đơn vị không phải phòng/đêm): giá đã gồm mọi đêm ghi ở loại cabin ("3N2Đ" → 2 đêm, `tripNights`). Bảng tính giá chỉ để 1 dòng ở ngày lên tàu dù gõ `3-5`, cột Số đêm chỉ đọc, các đêm trên tàu tính là đã có chỗ ngủ (`sleepNights`).
