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

Không có mục menu riêng (12/2026 gộp vào 2 chỗ quen thuộc; `/transport`, `/transport/tariffs/<id>` chỉ còn chuyển hướng):
- **Dịch vụ & giá › tab Xe** (`/catalog?tab=transport&sub=…`, `catalog/transport/transport-panel.tsx`): Tuyến xe · Biểu giá nhà xe · So giá (tuyến × nhà xe theo miền + loại xe, ô rẻ nhất tô xanh) · Cao tốc · Ngày lễ · Loại xe. Không cho Sales (`canViewTransport`).
- **Hồ sơ nhà xe › tab Biểu giá xe** (`/suppliers/<id>?tab=transport&tariff=<id>`, `catalog/transport/tariff-panel.tsx`; hiện khi NCC loại Xe hoặc đã có biểu giá): chọn biểu giá, thông tin + lưới đơn giá/km, km riêng, giá trọn (ô trống hiện giá tính theo km). Link: `tariffHref`.
- Dịch vụ xe tự sinh trong danh sách Sản phẩm có nhãn *Tự tính từ biểu giá xe*; trang dịch vụ có thông báo + link sang biểu giá các nhà xe (sửa tay giá ở đó bị ghi đè khi tính lại).

Quyền: tuyến — Quản lý / Quản trị (`canManageCatalog`); biểu giá, cao tốc, ngày lễ — Ops Manager / Quản lý / Quản trị (`canEditSupplierRates`).

## GĐ2 — phụ phí (db/0149)

Tính sẵn vào giá danh mục (chỉ **giá theo km** — giá trọn coi như nhà xe đã gồm):

| Phụ phí | Nguồn | Cách tính |
|---|---|---|
| Miền núi | `transport_route.mountain` + `transport_tariff.mountain_pct` | + km × đơn giá × % |
| Cao tốc | `toll_segment` (phí 1 chiều theo hạng xe: 1 dưới 12 chỗ · 2 từ 12–30 · 3 từ 31 — `vehicle_type.toll_class`), `transport_route_toll` (đoạn × số lượt) | + Σ phí × lượt, khi biểu giá ghi **chưa gồm** cao tốc (`toll_included = false`; chưa rõ → không cộng) |
| Lưu đêm lái xe | `transport_tariff.overnight_fee` | tuyến nhiều ngày: + phí × (số ngày − 1), khi chưa gồm lưu đêm |
| Lễ tết | `transport_tariff.holiday_pct` + lịch `transport_holiday` (TET / PEAK) | thêm dòng giá mùa Tết / Cao điểm trong khoảng ngày lễ (cả giá trọn), + % trên phần xe (không tính cao tốc / lưu đêm) — báo giá tự lấy theo ngày đi |
| Đón / tiễn đêm, ngoài giờ, lưu đêm lẻ | `night_fee`, `overtime_fee_hour`, `overnight_fee` | dịch vụ **Phụ phí xe <miền>** (`product.transport_fee`, mã `TRN-FEE-<MIỀN>-<NIGHT\|OVERTIME\|OVERNIGHT>`), giá chuẩn theo nhà xe ưu tiên / thấp nhất — sales tick khi cần |

Ghi chú giá (`product_price.note`) ghi cách tính: `1000 km × 6800đ/km + miền núi … + cao tốc … + lưu đêm 2 đêm …`.
Màn: tab **Cao tốc** và **Ngày lễ** ở `/transport`; hộp thoại tuyến có ô số lượt từng đoạn cao tốc + ô Tuyến miền núi. Hàm TS cùng quy tắc: `tariffQuote`, `routeTolls`, `quoteHow` (`src/lib/domain/transport.ts`).

## Còn lại

- Cao tốc chưa có giá: Đà Nẵng – Quảng Ngãi, La Sơn – Túy Loan, CT06 / 07 / 08, TP.HCM – Trung Lương, Biên Hòa – Vũng Tàu…
- Phú Quốc: giá theo khu khách sạn xuất phát (hiện nhập thành tuyến riêng theo khu).
- "Đã gồm cao tốc" theo từng loại xe (vd. nhà xe gồm cho 16–29c nhưng không cho 7c) — hiện 1 cờ cho cả biểu giá.
