# Xe — tuyến, loại xe, biểu giá nhà xe (12/2026)

Thay cách cũ (dịch vụ xe nhập tay giá tổng = km × đơn giá đã nhân sẵn, phải sửa từng dòng khi đơn giá đổi).

## Mô hình

| Bảng | Ý nghĩa |
|---|---|
| `vehicle_type` | Loại xe: 4 / 7 / 16 / 29 / 35 / 45 chỗ (báo giá tự chọn theo số khách — `auto_pick`), Solati 16, Limousine 9 / 11 / 28 (chọn tay) |
| `transport_route` | Tuyến xe của công ty: mã (= mã dịch vụ), tên, miền, thành phố, loại tuyến (đón tiễn 1 lượt / trong ngày / nhiều ngày / local), **km chuẩn**, tên khác (import ghép tên) |
| `transport_tariff` | Biểu giá của 1 nhà xe (NCC) theo thời kỳ, theo miền; cờ đã gồm VAT / cao tốc / lưu đêm; phụ phí (lưu đêm, ngoài giờ, đón đêm, lễ tết %, miền núi %); **ưu tiên** = nhà xe ưu tiên của miền: mỗi miền 1 nhà xe, mọi kỳ biểu giá của nhà xe đó đều ưu tiên (db/0180) |
| `transport_tariff_rate` | Đơn giá/km theo loại xe |
| `transport_tariff_km` | Km riêng của nhà xe cho tuyến (biểu km của nhà xe); không có → km chuẩn |
| `transport_tariff_price` | Giá trọn tuyến × loại xe (ưu tiên hơn km × đơn giá) |

Giá 1 tuyến × loại xe theo 1 biểu giá (view `app.transport_quote`, hàm TS `tariffQuote` trong `src/lib/domain/transport.ts`):
giá trọn nếu có; không thì km (riêng, không có → chuẩn) × đơn giá/km. Đơn giá/km chỉ áp cho tuyến cùng miền với biểu giá
(biểu giá không ghi miền → mọi miền) hoặc tuyến nhà xe có km riêng.

## Định mức báo giá (db/0158, 0159)

Sales báo giá theo định mức như sheet tính giá, tách khỏi giá nhà xe (điều hành đặt xe):

- `transport_std_rate`: đơn giá/km theo miền × loại xe. `transport_std_price`: riêng cho tuyến, là giá trọn **hoặc** đơn giá/km riêng.
- Giá = giá trọn → km × đơn giá riêng → km × đơn giá miền (`stdIndex` trong `transport.ts`, cùng quy tắc với SQL). Tuyến có giá trọn thì loại xe không ghi giá là không có giá. Không cộng lễ Tết, cao tốc, miền núi.
- Định mức ghi vào giá chuẩn của dịch vụ xe (`product_price.std_auto`). Loại xe chưa có định mức vẫn lấy theo nhà xe ưu tiên / rẻ nhất, trên màn có dấu *, dòng báo giá ghi *giá nhà xe*. Riêng tuyến đã có giá trọn chỉ nhận giá trọn của nhà xe, không lấp bằng km × đơn giá (db/0171: tuyến đón sân bay từng ra xe 29 chỗ rẻ hơn xe 16 chỗ). Tab Xe tô vàng ô xe lớn rẻ hơn xe nhỏ cùng tuyến.
- Đón / tiễn sân bay hiện sẵn ở bảng tính giá: mỗi chiều 1 tuyến (`HN-APT` = đón, `HN-APT-OUT` = tiễn…, db/0209) — đổi giá phải sửa cả 2 tuyến, kể cả ở biểu giá nhà xe.
- **Release gọn (12/2026, db/0210)**: mọi biểu giá nhà xe đang ngưng (không xoá, id ở `audit_log` action `pause_all`), báo giá và phiếu điều tour chỉ dùng định mức. Điều hành cần thì bật *Đang dùng* / thêm biểu giá ở hồ sơ nhà xe › Biểu giá xe; phần Giá nhà xe ở Nhà cung cấp chỉ hiện khi có biểu giá đang bật.
- Xe 18 chỗ (`V18`, db/0213): sales chọn tay, quy tắc chọn xe theo số khách không tự gợi ý; mới có định mức ở miền Bắc.
- `transport_route.max_seats`: xe lớn hơn không chạy được (nội thị Sapa = 16), báo giá dùng xe lớn nhất được phép và tăng số xe.
- Sửa ở Dịch vụ & giá › Xe (`saveTransportStd`). Tuyến chưa tính được giá nào (miền chưa có đơn giá/km) thì gõ thẳng giá trọn vào cột loại xe. Đổi tuyến từ giá trọn sang tính theo km xoá giá trọn đang có, màn hỏi lại kèm giá trước → sau từng loại xe. Số liệu định mức chỉ nằm trong DB, không ghi vào repo.

## Sinh danh mục

`app.sync_transport_catalog()` (db/0148) chạy sau mỗi lần lưu tuyến / định mức / biểu giá / cao tốc / ngày lễ (`syncTransportCatalog`, xếp hàng bằng khoá để hai người lưu cùng lúc không ra giá trùng đôi):

- `product`: 1 dịch vụ / tuyến × loại xe có giá ở ít nhất 1 biểu giá (`transport_route_id`, `vehicle_type_id`, mã `TRN-<tuyến>-<loại xe>`,
  mã dịch vụ = mã tuyến, nhãn lựa chọn = tên loại xe). Không còn giá → Ngưng (không xoá).
- `product_price` có `tariff_id` (xoá / sinh lại mỗi lần): giá NCC theo từng biểu giá (hiệu lực = hiệu lực biểu giá);
  giá chuẩn = định mức; loại xe chưa có định mức thì theo biểu giá ưu tiên của miền tuyến, không có nữa thì giá thấp nhất.
- `supplier_product`: nhà xe có giá → cung cấp dịch vụ; nhà xe ưu tiên của miền → NCC ưu tiên.

Báo giá, tour mẫu, phiếu điều tour dùng các dịch vụ / giá này như mọi dịch vụ khác — không sửa gì phía đó. Tuyến có giá lần đầu tự hiện sẵn ở cuối nhóm Xe trong bảng tính giá.

Phần tự sinh **không sửa tay được ở đường nào** (`isAutoPriced`, server chặn trong `priceEditError` và các action gắn NCC): giá, NCC cung cấp, NCC ưu tiên, trạng thái, ghi chú. Trang dịch vụ chỉ sửa được tên / mô tả tiếng Anh; thứ tự ở bảng tính giá sửa ở *Sửa tuyến*.

## Màn hình

Không có mục menu riêng (12/2026 gộp vào 2 chỗ quen thuộc; `/transport`, `/transport/tariffs/<id>` chỉ còn chuyển hướng):
- **Dịch vụ & giá › tab Xe** (`/catalog?tab=transport`, `catalog/transport/std-panel.tsx`): đơn giá/km theo miền + danh sách tuyến với giá định mức. Mặc định chỉ hiện tuyến có trong bảng tính giá, *Hiện thêm* mở phần còn lại, *Ngưng* xem tuyến đã ngưng. Đây là nơi duy nhất thêm / sửa tuyến.
- **Nhà cung cấp › tab Nhà xe** (`/suppliers?tab=transport&sub=…`, `transport-panel.tsx`): Biểu giá nhà xe · So với định mức (biểu giá còn hiệu lực) · Cao tốc · Ngày lễ · Loại xe. Không cho Sales (`canViewTransport`). Link cũ `/catalog?tab=transport&sub=…` tự chuyển sang đây.
- **Hồ sơ nhà xe › tab Biểu giá xe** (`/suppliers/<id>?tab=transport&tariff=<id>`, `catalog/transport/tariff-panel.tsx`; hiện khi NCC loại Xe hoặc đã có biểu giá): chọn biểu giá, thông tin + lưới đơn giá/km, km riêng, giá trọn (ô trống hiện giá tính theo km). *Chép sang kỳ mới* (`copyTariff`) tạo bảng giá năm sau từ biểu giá đang xem, tăng %, giữ phụ phí và ưu tiên. Link: `tariffHref`.
- Trang dịch vụ của xe có thông báo giá tự tính + link về tab Xe.

Quyền: tuyến — Quản lý / Quản trị (`canManageCatalog`); biểu giá, cao tốc — Ops Manager / Quản lý / Quản trị (`canEditSupplierRates`).

## GĐ2 — phụ phí (db/0149)

Tính sẵn vào giá danh mục (chỉ **giá theo km** — giá trọn coi như nhà xe đã gồm):

| Phụ phí | Nguồn | Cách tính |
|---|---|---|
| Miền núi | `transport_route.mountain` + `transport_tariff.mountain_pct` | + km × đơn giá × % |
| Cao tốc | `toll_segment` (phí 1 chiều theo hạng xe: 1 dưới 12 chỗ · 2 từ 12–30 · 3 từ 31 — `vehicle_type.toll_class`), `transport_route_toll` (đoạn × số lượt) | + Σ phí × lượt, khi biểu giá ghi **chưa gồm** cao tốc (`toll_included = false`; chưa rõ → không cộng) |
| Lưu đêm lái xe | `transport_tariff.overnight_fee` | tuyến nhiều ngày: + phí × (số ngày − 1), khi chưa gồm lưu đêm |
| Lễ tết | `transport_tariff.holiday_pct` + lịch lễ dùng chung `app.holiday` (cột `surcharge` TET / PEAK; sửa ở Thông số kinh doanh › Nhân sự, view `transport_holiday` cho hàm sinh giá) | thêm dòng giá mùa Tết / Cao điểm trong khoảng ngày lễ (cả giá trọn), + % trên phần xe (không tính cao tốc / lưu đêm). Chỉ áp cho giá nhà xe (điều hành); định mức báo giá không cộng, màn báo giá nhắc dịp lễ kèm % và nút cộng; nhà xe chưa ghi % thì vẫn nhắc, sales tự sửa giá |
| Đón / tiễn đêm, ngoài giờ, lưu đêm lẻ | `night_fee`, `overtime_fee_hour`, `overnight_fee` | dịch vụ **Phụ phí xe <miền>** (`product.transport_fee`, mã `TRN-FEE-<MIỀN>-<NIGHT\|OVERTIME\|OVERNIGHT>`), giá chuẩn theo nhà xe ưu tiên / thấp nhất — sales tick khi cần |

Ghi chú giá (`product_price.note`) ghi cách tính: `1000 km × 6800đ/km + miền núi … + cao tốc … + lưu đêm 2 đêm …`.
Màn: tab **Cao tốc** và **Ngày lễ** (chỉ xem) ở Nhà cung cấp › Nhà xe; hộp thoại tuyến có ô số lượt từng đoạn cao tốc + ô Tuyến miền núi. Hàm TS cùng quy tắc: `tariffQuote`, `routeTolls`, `quoteHow` (`src/lib/domain/transport.ts`).

## Còn lại

- Cao tốc chưa có giá: Đà Nẵng – Quảng Ngãi, La Sơn – Túy Loan, CT06 / 07 / 08, TP.HCM – Trung Lương, Biên Hòa – Vũng Tàu…
- Phú Quốc: giá theo khu khách sạn xuất phát (hiện nhập thành tuyến riêng theo khu).
- "Đã gồm cao tốc" theo từng loại xe (vd. nhà xe gồm cho 16–29c nhưng không cho 7c) — hiện 1 cờ cho cả biểu giá.
