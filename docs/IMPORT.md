# Import request · booking theo mẫu chuẩn (.xlsx)

Trang **Quản trị › Import dữ liệu** (`/admin/import`, chỉ Quản trị). File chỉ được đọc trên server khi bấm nút, **không lưu lại**, không qua repo.
Thay cho bản import CSV từ Google Sheets cũ (12/2026): nhập lại / sửa hàng loạt theo **mã** (`booking_no` / `request_id`, có sẵn khi xuất) hoặc **code** (dòng mới, chuyển từ sheet cũ), không xoá gì.

Code: phần thuần `src/lib/import/trip-template.ts` (mẫu, kiểm tra, so chênh lệch, xuất, chuyển từ sheet cũ — test `tests/trip-template.test.ts`),
ghi DB `src/lib/import/trip-write.ts`, action `src/app/actions/trip-import.ts`, tải mẫu / xuất `GET /api/admin/import/template[?data=1]`.
Đọc / ghi `.xlsx` dùng chung với mẫu danh mục: `src/lib/import/xlsx.ts` (`readSpecXlsx`, `buildSpecXlsx`, `readRawXlsx`).

## Trang gồm
1. **Mẫu chuẩn** — *Tải mẫu trống* / *Xuất dữ liệu hiện có* (có thông tin liên hệ khách → ghi `audit_log` `export_trips`).
2. **Nhập file theo mẫu** — chọn `.xlsx` → *Chạy thử* (không ghi gì: số tạo / sửa / không đổi / lỗi theo tab, xem từng ô đổi) → tick xác nhận → *Nhập*.
   Còn lỗi thì không cho nhập. Nhập đọc lại file (không tin kết quả chạy thử), ghi trong **1 transaction**.
3. **Chuyển từ sheet cũ** — chọn file tải từ Manage Requests / Manage Bookings / LIST OF BOOKINGS (`.xlsx` cả file hoặc `.csv` từng tab);
   app nhận tab theo tiêu đề cột, hiện bảng đối chiếu + mã sales + báo cáo lỗi, rồi tải về **file mẫu chuẩn** để xem / sửa / nhập ở mục 2. Không ghi gì.
4. **Lần nhập gần đây** — bảng `import_batch` (`kind = 'trips'`); mỗi thay đổi ghi `audit_log` kèm `batchId` trong `detail` để lần lại / hoàn tác tay.

## Mẫu
Tab cố định (thứ tự xử lý): **REQUESTS → FOLLOW_UPS → BOOKINGS → PAYMENTS → COSTS**, kèm `HUONG_DAN` (cột + ghi chú) và `_REF` (danh sách chọn:
mã sales / email tài khoản, nguồn request, phương thức thanh toán, quỹ, mã NCC, các trạng thái). Có thể chỉ để lại các tab / cột cần nhập.

| Tab | Khoá | Ghi chú |
|---|---|---|
| REQUESTS | `request_id` (8 ký tự đầu id, dài hơn nếu trùng — có sẵn khi xuất), không có thì `code` | Có `request_id` thì **sửa được code** (trống = giữ). Khách ghép theo SĐT / email (như form tạo request), không thấy → tạo khách mới. `nationality` lưu ở hồ sơ khách. `internal_note` thêm 1 ghi chú nội bộ (bỏ qua nếu đã có ghi chú cùng nội dung). |
| FOLLOW_UPS | (`request_id` hoặc `request_code`) + `date` + `feedback` | Chỉ thêm; dòng đã có giữ nguyên. `feedback` trống = đã liên hệ, khách chưa phản hồi. |
| BOOKINGS | `booking_no` (EA26-0142), không có thì `code` | Có `booking_no` thì **sửa được code tour** (cảnh báo "Đổi code" — file cũ sẽ ghi đè code đã đổi trong app); booking mới để trống `booking_no`, DB tự cấp. `request_id` / `request_code` gắn request 1-1 (request → WON nếu booking chưa huỷ); đổi request đã gắn làm trong app. **Booking mới không ghi request → tự tạo request gốc** (trạng thái Đã chốt, khách ghép theo SĐT / email) để có hồ sơ khách và gắn được chat. `status = CANCELLED` được (cảnh báo). `commission_profit / main / support`: chốt hoa hồng theo số này (tour cũ). `program_url` thêm link chương trình nếu chưa có. Ops `IN_PROGRESS` / `COMPLETED` tự điền ngày gửi / xong điều hành nếu trống. |
| PAYMENTS | (`booking_no` hoặc `booking_code`) + `date` + thu/hoàn + tiền tệ + số tiền | Chỉ thêm, ghi qua `recordTxn` (`fin_txn`). Trùng nhiều dòng giống nhau: chỉ thêm phần dư so với app. USD không có `fx_rate` → tỉ giá trong Thông số kinh doanh. `account` = tên quỹ. Sửa / huỷ khoản tiền làm trong app. |
| COSTS | (`booking_no` hoặc `booking_code`) + `line_id` (8 ký tự đầu id, có sẵn khi xuất) hoặc `description` | Dòng Phiếu điều tour. Trống `line_id` → ghép theo mô tả; booking có nhiều dòng cùng mô tả → phải điền `line_id`. |

Quy tắc chung:
- Ô trống ở cột có trong file = **xoá** giá trị cũ; cột không có trong file = giữ nguyên. Cột bắt buộc / có mặc định (ngày nhận, tên khách, trạng thái, số khách, giá bán…) để trống = giữ nguyên (sửa) hoặc mặc định (tạo).
- Tiêu đề chỉ bắt buộc cột khoá (+ các cột của FOLLOW_UPS / PAYMENTS); cột bắt buộc khác chỉ cần khi **tạo mới** (báo lỗi ở từng dòng).
- Ngày `yyyy-mm-dd` hoặc `dd/mm/yyyy`; số kiểu VN được (`1.234.567`); trạng thái không phân biệt hoa thường; mã sales hoặc email tài khoản.
- Mã sales chưa có tài khoản → **tài khoản tạm đã khoá** (`<mã> (import)`), báo trước ở chạy thử. `ops_code` phải là tài khoản có sẵn.
- Tham chiếu theo code (không có mã): code trùng nhiều request / booking trong app → lỗi (điền `request_id` / `booking_no`). Code trùng trong file → lỗi dòng sau. Code tour mới trùng booking đang chạy khác → lỗi. Code tham chiếu được tìm trong file trước (dòng đổi code vẫn tìm được bằng code mới), rồi đến app.
- Số: `1.500` / `1.234.567` là nghìn, `4.830.000,00` / `0,125` là thập phân; nhóm nghìn sai (`10000.000`, `1.23.456`) → lỗi, không đoán. Ô số của Excel đọc đúng số lẻ (`numText`). `fx_rate` USD dưới 1.000 → lỗi (25.400 gõ ở Excel tiếng Anh thành 25,4).
- Cả file bị từ chối, báo đúng ô: ô lỗi công thức (`#REF!`…), số tiền nằm trong ô gộp nhiều dòng, 2 cột cùng tên, 2 sheet cùng loại. Dòng ẩn / đang lọc vẫn được nhập.
- Nhập lại cùng file: tiền VND so theo đồng, USD theo 2 số lẻ; khoản sales đã ghi còn chờ Kế toán xác nhận cũng tính là đã có. Có lần nhập khác chen vào giữa lúc đọc và lúc ghi → từ chối, chạy thử lại.
- Khách trùng SĐT / email nhưng tên khác hẳn: vẫn ghép, có cảnh báo để kiểm. Đổi ngày / số khách / giá lan sang dịch vụ, Booking form, chương trình, phân công, invoice nháp như Sửa booking (`applyTripChange`; đổi cả `start_date` + `end_date` thì dời, chỉ `start_date` thì giữ ngày dịch vụ); tour hoàn tất trong app / booking đã huỷ thì giữ nguyên ngày, số khách, giá (cảnh báo).
- **Không xoá gì**: không xoá request / booking / follow-up / tiền / dòng chi phí.
- Xuất → nhập lại cùng file = không đổi gì (có test).

## Chuyển từ sheet cũ
Đọc như bản import cũ (`src/lib/import/plan.ts`, test `tests/import.test.ts`), rồi đổi sang mẫu (`legacyToTripRows`):

| File | Tab | Dùng cho |
|---|---|---|
| Manage Requests | All Requests | request, khách hàng |
| Manage Requests | Follow up 2026 | ngày follow-up, trạng thái (Follow up N / Confirmed Booking / Booked with others) |
| Manage Bookings | All Bookings | booking, cọc, giá bán, chi phí chuẩn, lợi nhuận, hoa hồng |
| LIST OF BOOKINGS | 2026 | trạng thái điều hành (BKK status), cut-off, ghi chú |

- Nhận tab theo tiêu đề cột (không theo tên tab); 2 bảng cùng loại → báo lỗi. *Lấy dữ liệu từ ngày* (mặc định 01/01/2026): request nhận từ ngày này; booking chốt hoặc kết thúc từ ngày này (và mọi tour chưa kết thúc).
- Số tiền kiểu `1.234.567` / `4.830.000,00`; ngày `dd/mm/yyyy`, `d/m/yy`, serial hoặc ô ngày của `.xlsx`; số khách `20-25` → 20.
- Request ↔ booking ghép theo code, dự phòng theo khách (SĐT / email / tên) + cùng sales khi code đổi sau khi chốt.
- Trạng thái request: có booking → WON; booking huỷ → LOST; Follow up 2026 (*Confirmed* → WON, *Booked with others* / *no reply* → LOST, *Follow up N* → FOLLOW_UP);
  còn lại đã qua ngày đi hoặc > 90 ngày không hoạt động → LOST; ≤ 3 ngày → NEW; khác → CONTACTED.
- Booking: Cancel → CANCELLED, còn lại → ACTIVE (đã cọc hay chưa suy từ tiền — [`BOOKING.md`](BOOKING.md)). Booking có sẵn trong app: import không đổi trạng thái, huỷ / khôi phục trong app. Giữ đúng **Tổng giá bán** (chênh dồn vào Land tour VN).
- Tiền: cọc (số tiền / ngày / phương thức); tour đã kết thúc coi như đã thu đủ phần còn lại (dòng BALANCE).
- Chi phí: 1 dòng COSTS "Chi phí chuẩn (import)" / booking; tour sắp đi điều hành nhập chi tiết sau (trang Điều hành gợi ý xoá dòng này khi thêm chi tiết). Dòng này tính vào chi phí / lãi tour, **không** tính là nợ NCC và không trả tiền thẳng được (`owesSupplier`), trừ khi gắn NCC.
- Tour đã kết thúc: điều hành COMPLETED, **hoa hồng chốt đúng số trên sheet**.
- Quốc tịch map về tên quốc gia tiếng Anh chuẩn (`src/lib/domain/countries.ts`). *Notes của Lead* → cột `internal_note`.
- Không chuyển được (cảnh báo): request không có code (mẫu sửa theo code), request trùng code (lấy dòng đầu), booking trùng code (giữ dòng chưa huỷ).

## Để sau
Lịch sử trước 2026 (`[OLD] Manage Requests`), danh sách khách / chi tiết dịch vụ từng Phiếu điều tour cũ, Manage Notes / Tasks.
