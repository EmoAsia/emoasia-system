# Xe — tuyến, loại xe, biểu giá nhà xe (12/2026)

Thay cách cũ (dịch vụ xe nhập tay giá tổng = km × đơn giá đã nhân sẵn, phải sửa từng dòng khi đơn giá đổi).

## Mô hình

| Bảng | Ý nghĩa |
|---|---|
| `vehicle_type` | Loại xe: 4 / 7 / 16 / 29 / 35 / 45 chỗ (báo giá tự chọn theo số khách — `auto_pick`), Solati 16, Limousine 9 / 11 / 28 (chọn tay) |
| `transport_route` | Tuyến xe của công ty: mã (= mã dịch vụ), tên, miền, thành phố, loại tuyến (đón tiễn 1 lượt / trong ngày / nhiều ngày / local), **km chuẩn**, tên khác (import ghép tên) |
| `transport_tariff` | Biểu giá của 1 nhà xe (NCC) theo thời kỳ, theo miền; cờ đã gồm VAT / cao tốc / lưu đêm; phụ phí (lưu đêm, ngoài giờ, đón đêm, lễ tết %, miền núi %); **ưu tiên** (tối đa 1 biểu giá ưu tiên đang dùng / miền) |
| `transport_tariff_rate` | Đơn giá/km theo loại xe |
| `transport_tariff_km` | Km riêng của nhà xe cho tuyến (biểu km của nhà xe); không có → km chuẩn |
| `transport_tariff_price` | Giá trọn tuyến × loại xe (ưu tiên hơn km × đơn giá) |

Giá 1 tuyến × loại xe theo 1 biểu giá (view `app.transport_quote`, hàm TS `tariffQuote` trong `src/lib/domain/transport.ts`):
giá trọn nếu có; không thì km (riêng, không có → chuẩn) × đơn giá/km. Đơn giá/km chỉ áp cho tuyến cùng miền với biểu giá
(biểu giá không ghi miền → mọi miền) hoặc tuyến nhà xe có km riêng.

## Sinh danh mục

`app.sync_transport_catalog()` (db/0148) chạy sau mỗi lần lưu tuyến / biểu giá (và nút *Tính lại giá danh mục*):

- `product`: 1 dịch vụ / tuyến × loại xe có giá ở ít nhất 1 biểu giá (`transport_route_id`, `vehicle_type_id`, mã `TRN-<tuyến>-<loại xe>`,
  mã dịch vụ = mã tuyến, nhãn lựa chọn = tên loại xe). Không còn giá → Ngưng (không xoá).
- `product_price` có `tariff_id` (xoá / sinh lại mỗi lần): giá NCC theo từng biểu giá (hiệu lực = hiệu lực biểu giá);
  giá chuẩn = biểu giá ưu tiên của miền tuyến, không có thì giá thấp nhất.
- `supplier_product`: nhà xe có giá → cung cấp dịch vụ; nhà xe ưu tiên của miền → NCC ưu tiên.

Báo giá, tour mẫu, phiếu điều tour dùng các dịch vụ / giá này như mọi dịch vụ khác — không sửa gì phía đó.

## Màn hình

`/transport` (Danh mục › Xe & tuyến; như NCC — không cho Sales): Tuyến xe · Biểu giá nhà xe · So giá (tuyến × nhà xe theo miền + loại xe,
ô rẻ nhất tô xanh) · Loại xe. `/transport/tariffs/<id>`: thông tin biểu giá + lưới đơn giá/km, km riêng, giá trọn (ô trống hiện giá tính theo km).
Quyền: tuyến — Quản lý / Quản trị (`canManageCatalog`); biểu giá — Ops Manager / Quản lý / Quản trị (`canEditSupplierRates`).

## Còn lại (GĐ2)

- Bảng phí cao tốc theo đoạn × nhóm xe; tuyến ghi đi qua đoạn nào → cộng phí khi nhà xe chưa gồm cao tốc.
- Báo giá tự gợi ý dòng phụ phí: lưu đêm lái xe theo số đêm, lễ tết %, ngoài giờ.
- Phú Quốc: giá theo khu khách sạn xuất phát (hiện nhập thành tuyến riêng theo khu).
