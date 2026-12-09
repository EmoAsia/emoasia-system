> ⚠️ **Đã gỡ (12/2026)**: module này (cờ `settlement`, trang quyết toán, sổ quỹ, khoá sổ, MISA, P&L) đã bị xoá khỏi code. Giữ file làm tài liệu tham khảo; thiết kế thay thế: [`ACCOUNTING-BASIC.md`](ACCOUNTING-BASIC.md). Bảng DB cũ vẫn còn, app không dùng.

# Kế toán & Quyết toán tour (F1–F3) — spec

Trạng thái: **đã code F1–F3** (branch `feature/settlement`), tắt bằng feature flag `features.settlement` (Quản trị › Tính năng). Quy tắc hạch toán (mục "Cần kế toán xác nhận") sẽ chốt khi có kế toán in-house.

## Mặc định đã chọn (khi chưa có kế toán)
| Câu hỏi | Mặc định |
|---|---|
| Ai duyệt quyết toán | ADMIN (và role mới **ACCOUNTANT**). Người gửi: điều hành (ops.edit) |
| Dự toán chụp lúc nào | Khi sales bấm **Gửi điều hành** (booking đang điều lúc chạy migration: chụp chi phí hiện có) |
| Phí cổng / Wise / POS | **Trừ vào lãi tour** (kể cả hoa hồng) |
| Chi phí guide | Điều hành nhập thay (sổ guide trên trang quyết toán) |
| Ngày X | Migration đánh dấu tour **đã điều xong & đã kết thúc** trước ngày chạy là "quyết toán trên sổ cũ" |
| Ghi nhận doanh thu | Ngày kết thúc tour |

## Màn hình
| Đường dẫn | Ai | Nội dung |
|---|---|---|
| `/bookings/[id]/settlement` | điều hành, kế toán, quản lý (sales: xem nếu thấy lợi nhuận) | Dự toán ↔ thực tế, doanh thu + phát sinh, thanh toán (quỹ/phí/người thu), chi phí theo NCC, sổ guide, hoá đơn VAT, điều kiện; Gửi / Rút lại / Trả lại / Duyệt / Mở lại; In phiếu (có ô ký) |
| `/finance/settlements` | xem tài chính | Chờ duyệt (duyệt nhiều), cần lập, đã duyệt 60 ngày |
| `/finance/report?m=` | xem tài chính | Doanh thu / giá vốn / phí / lãi theo tháng ghi nhận, theo thị trường & sales, khách trả trước; **Khoá / mở khoá sổ** |
| `/finance/cashbook?a=&m=` | xem tài chính | Số dư từng quỹ, sổ quỹ có tồn luỹ kế, guide đang giữ tiền, bút toán khác, đối chiếu sao kê |
| `/finance/suppliers?m=` | xem tài chính | Công nợ NCC: phát sinh / đã trả kỳ, luỹ kế, còn nợ, thiếu HĐ — xuất Excel (cùng nguồn tính với Trả NCC / Tài chính / hồ sơ NCC: `src/lib/domain/supplier-ledger.ts`) |
| `/finance/invoices?m=` | xem tài chính | HĐ đầu ra chờ xuất / đã xuất, HĐ NCC thiếu / đã nhận (thuế), chưa rõ VAT; **Xuất MISA** |
| `/finance/accounts` | kế toán / admin | Quỹ & tài khoản, TK kế toán |
| `/api/finance/misa?m=` | kế toán / admin | File .xlsx: Phiếu thu, Phiếu chi, Bán hàng, Mua hàng–giá vốn, Nghiệp vụ khác, Ghi chú (TK mặc định trong `src/lib/domain/misa.ts`) |

Hôm nay: điều hành thấy "Lập quyết toán" (tour kết thúc > 3 ngày / booking huỷ), kế toán thấy "Duyệt quyết toán". Thông báo `SETTLEMENT` khi gửi / trả lại / duyệt.

## Code
- `db/0103_finance.sql` — bảng/cột mới + map `payment.method` → quỹ + dự toán cho booking đang điều + đánh dấu legacy.
- `src/lib/domain/accounting.ts` (quyết toán, sổ guide, sổ quỹ, báo cáo tháng, đối chiếu NCC, hoá đơn), `misa.ts`, `src/lib/xlsx.ts` (ghi .xlsx không cần thư viện).
- `src/app/actions/finance.ts`, khoá: `src/lib/data/finance-guard.ts` (chỉ khi bật flag).
- Test: `tests/accounting.test.ts`, `tests/today.test.ts`.

## Bối cảnh (hiện trạng)
- Kế toán: đang thuê ngoài, sắp tuyển in-house; phần mềm **MISA**.
- Chưa có file quyết toán mẫu → app định nghĩa quy trình.
- Dòng tiền khách: **cọc chuyển khoản trước** (Bank transfer, OnePay, 9Pay, Wise, Western Union…), **phần còn lại trả khi sang VN bằng tiền mặt hoặc thẻ** → thường do guide/văn phòng thu hộ.
- Có **tạm ứng tiền mặt cho guide**.
- Dữ liệu `payment.method` hiện là chữ tự do (`Onepay`, `Wise`, `Bank Transfer cá nhân`, `BT to Tracy`…), 211/400 dòng balance không ghi hình thức.

## Khái niệm
| | Ý nghĩa |
|---|---|
| **Dự toán** | Snapshot giá bán + từng dòng chi phí tại thời điểm chốt/gửi điều hành. Không sửa. |
| **Thực tế** | Phiếu điều tour + thu/chi phát sinh sau khi tour kết thúc. |
| **Quỹ / tài khoản tiền** (`fin_account`) | Nơi tiền nằm: Tiền mặt VP, TK công ty VND/USD, cổng OnePay/9Pay, Wise, WU, TK cá nhân (nếu còn dùng), **Guide đang giữ** (ảo, theo từng guide). |
| **Tạm ứng guide** | Công ty đưa tiền mặt cho guide chi trên tour. |
| **Thu hộ** | Guide/văn phòng nhận tiền khách (tiền mặt/thẻ) tại VN, phải nộp về công ty. |
| **Quyết toán** | Chốt doanh thu + chi phí thực tế, tạm ứng/thu hộ của guide về 0, kế toán duyệt → khoá booking. |

## F1 — Quyết toán tour

### 1. Thu tiền khách có cấu trúc
- `payment.method` → chọn từ **danh mục quỹ** (`fin_account`), giữ text cũ làm ghi chú (map tự động các giá trị đang có).
- Thêm: `fee` (phí cổng/phí ngân hàng/phí POS), `collected_by_resource_id` (guide thu hộ) / `collected_by_user_id` (nhân viên VP thu), `remitted_at` (đã nộp về quỹ công ty).
- Tiền thu bằng thẻ tại VN: ghi quỹ POS + phí %.
- Lãi tour trừ phí thu tiền (cổng, ngân hàng, POS). Chênh lệch tỷ giá: ghi nhận theo `fx_rate` ngày thu (F2 mới tính lãi/lỗ tỷ giá).

### 2. Tạm ứng & thu hộ của guide (sổ guide theo tour)
Bảng `guide_ledger` (booking × guide):
- **Tạm ứng** (công ty → guide), **chi hộ** (guide trả NCC/chi phí tour, gắn vào dòng Phiếu điều tour; có ảnh/link chứng từ), **thu hộ** (guide nhận tiền khách — chính là payment có `collected_by`), **nộp lại / công ty trả thêm**.
- Số dư guide = tạm ứng + thu hộ − chi hộ − đã nộp. **Quyết toán yêu cầu số dư = 0** (hoặc ghi rõ chuyển sang tour sau).
- Phiếu guide (đã có link `/g/[token]`) thêm mục: số tiền tạm ứng, khoản cần thu của khách, form khai chi phí (tuỳ chọn ở bước sau — bước đầu điều hành nhập thay).

### 3. Dự toán
- Snapshot tự tạo khi **gửi điều hành** (hoặc khi chốt từ báo giá) — bảng `booking_budget` (giá bán, từng dòng chi phí, người/lúc chụp).
- Booking đang điều lúc release: snapshot = chi phí hiện có (thường là dòng "Chi phí chuẩn (import)").
- Phiếu quyết toán so **dự toán ↔ thực tế** theo hạng mục (khách sạn, xe, guide, vé, ăn, khác) và tổng lãi.

### 4. Phát sinh, giảm giá, huỷ
- `booking_adjustment`: thu thêm của khách / giảm giá / phí huỷ khách chịu — có lý do, ngày, người nhập. Cộng vào doanh thu thực tế.
- Phí huỷ phía NCC: dòng Phiếu điều tour category `CANCELLATION`.
- Hoàn tiền: `payment.kind = REFUND` (đã có) + quỹ chi ra.
- Booking `CANCELLED` vẫn đi qua quyết toán (doanh thu = phí huỷ giữ lại, chi phí = phí huỷ NCC).

### 5. Luồng trạng thái
```
Điều xong (COMPLETED)  →  Chờ quyết toán  →  Đã quyết toán (khoá)
                                  ↑ trả lại (có lý do)     ↓ mở lại (ADMIN/ACCOUNTANT, có lý do, audit)
```
- Cột mới `booking.settlement_status`: `OPEN | SUBMITTED | APPROVED`, `settled_at`, `settled_by_id`, `settlement_snapshot` (số liệu lúc duyệt).
- **Điều kiện gửi quyết toán**: tour đã kết thúc, ops COMPLETED, khách trả đủ (hoặc có điều chỉnh/công nợ được duyệt), mọi dòng chi phí có giá cuối, sổ guide = 0, không còn dòng "Chi phí chuẩn (import)" (trừ booking cũ — xem Chuyển đổi).
- **Khoá**: booking APPROVED không sửa được giá bán, thanh toán, dòng chi phí, sổ guide. Vẫn được: ghi chú, tài liệu, trả NCC (chỉ ghi nhận tiền ra, không đổi số phải trả), hoá đơn NCC.
- Hôm nay: nhắc điều hành tour kết thúc > 3 ngày chưa gửi quyết toán; nhắc kế toán phiếu chờ duyệt.

### 6. Phiếu quyết toán (in/PDF)
Header booking · bảng doanh thu (giá bán, phát sinh, phí thu tiền) · chi phí theo NCC (dự toán / thực tế / chênh lệch / đã trả / còn nợ / số HĐ) · sổ guide · lãi thực tế & % · chữ ký Điều hành / Kế toán / Giám đốc.

### 7. Role ACCOUNTANT (đưa lên F1 vì cần người duyệt)
- Xem: tất cả booking, tài chính, báo cáo; sửa: thanh toán, quỹ, hoá đơn, sổ guide; duyệt/mở lại quyết toán.
- Không: sửa booking/điều hành, sửa người dùng. ADMIN có toàn quyền như cũ.

## F2 — Kỳ kế toán
- **Khoá sổ tháng** (`fin_period`): sau khi khoá, không thêm/sửa thanh toán, chi trả NCC, quyết toán có ngày trong kỳ; điều chỉnh ghi vào kỳ mở.
- **Báo cáo tháng**: doanh thu / giá vốn / lãi gộp theo **ngày ghi nhận** (mặc định: ngày kết thúc tour) — theo sales, thị trường, VN/quốc tế; kèm danh sách khách trả trước (cọc của tour chưa đi) và công nợ.
- **Sổ quỹ**: thu/chi theo từng `fin_account`, số dư đầu/cuối kỳ, đối chiếu sao kê (nhập số dư sao kê → chênh lệch).
- **Đối chiếu công nợ NCC** theo tháng → xuất file gửi NCC.
- Lãi/lỗ tỷ giá khi thu USD (ghi nhận theo tỷ giá ngày thu vs ngày ghi nhận doanh thu — chờ kế toán).
- Hoa hồng/KPI: giữ theo tháng chốt booking (như hiện tại); điều chỉnh sau quyết toán (nếu có) ghi vào tháng duyệt.

## F3 — VAT & MISA
- **Hoá đơn đầu ra**: booking lấy VAT / không; thông tin xuất HĐ (tên, MST, địa chỉ, email); số HĐ, ngày, giá trị; trạng thái chờ xuất → đã xuất. Thay `vat_note` chữ tự do.
- **Hoá đơn đầu vào**: từ `ops_service.vat` + `invoice_no` (đã có) → danh sách NCC còn thiếu HĐ, tổng thuế đầu vào theo tháng.
- **Xuất MISA** (Excel theo mẫu import MISA SME): phiếu thu, phiếu chi, chứng từ bán hàng (doanh thu theo tour), mua hàng (chi phí NCC), danh mục khách/NCC. Mẫu cột lấy từ MISA khi có kế toán.
- Tuỳ chọn sau: API hoá đơn điện tử MISA meInvoice.

## Chuyển đổi
- Áp dụng quy trình cho tour **kết thúc từ ngày X** (mặc định: ngày release F1).
- 213 booking đã "Điều xong" + tour kết thúc trước X: đánh dấu `APPROVED` dạng **legacy** (snapshot = số hiện có, ghi chú "quyết toán trên sổ cũ"), không yêu cầu sổ guide.
- Map `payment.method` cũ → `fin_account` (Onepay, 9pay, Wise, Western Union, Bank Transfer công ty/cá nhân, Cash); dòng trống → "Chưa rõ".
- Feature flag `features.settlement` (giống `features.quotes`) để bật khi team sẵn sàng.

## Data model (dự kiến, migration 0103–0105)
- `fin_account(id, name, kind CASH|BANK|GATEWAY|PERSONAL|POS, currency, active, sort)`
- `payment` + `account_id`, `fee`, `collected_by_resource_id`, `collected_by_user_id`, `remitted_at`
- `guide_ledger(id, booking_id, resource_id, kind ADVANCE|SPEND|RETURN|TOPUP, amount, date, account_id, ops_service_id, receipt_url, note, created_by_id)`
- `booking_budget(id, booking_id, price, lines jsonb, created_at, created_by_id)`
- `booking_adjustment(id, booking_id, kind EXTRA|DISCOUNT|CANCEL_FEE, amount, date, reason, created_by_id)`
- `booking` + `settlement_status`, `settled_at`, `settled_by_id`, `settlement_snapshot jsonb`, `settlement_legacy bool`
- `ops_service.category` + `CANCELLATION`
- role `ACCOUNTANT`
- (F2) `fin_period(month, locked_at, locked_by_id)`, `fin_account_statement(account_id, date, balance)`

## Cần kế toán xác nhận (không tự đoán)
1. Ngày ghi nhận doanh thu: ngày kết thúc tour (đề xuất, theo VAS: dịch vụ hoàn thành) hay ngày bắt đầu?
2. Tiền vào **tài khoản cá nhân** (`Bank Transfer cá nhân`, `BT to …`) — còn dùng không, hạch toán thế nào?
3. Tỷ giá ghi sổ khi thu USD/EUR.
4. Phí cổng/POS/Wise: tính vào chi phí tour (giảm lãi tour) hay chi phí chung?
5. Mẫu import MISA đang dùng (phiên bản, danh mục tài khoản).

## Chi phí công ty & kết quả kinh doanh (lãi ròng)
Migration `db/0124_fin_category.sql`, code `src/lib/domain/pnl.ts` (test `tests/pnl.test.ts`), trang `/finance/pnl` (chỉ Kế toán / Quản lý / Quản trị — có tổng lương theo bộ phận).

- **Hai luồng chi phí tách bạch**: chi phí tour chỉ ghi trong booking (Phiếu điều tour, sổ guide, phí thu tiền) → giá vốn / lãi gộp. Chi phí công ty (văn phòng, marketing, phí ngân hàng…) ghi ở **Sổ quỹ › + Thu / chi** theo **danh mục** (`fin_category`) — không gắn booking.
- **Danh mục** (Kế toán › Quỹ & danh mục thu chi): chiều thu / chi, nhóm KQKD (`SELLING` 641 · `ADMIN` 642 · `FINANCE` 515/635 · `OTHER` 711/811 · `NON_PL` không vào lãi lỗ), TK MISA. Mặc định theo TT200 — **kế toán xác nhận**.
- **Dồn tích**: bút toán có *tháng hạch toán* và *phân bổ N tháng* (chi phí trả trước: thuê VP nhiều tháng, phần mềm năm, công cụ). KQKD chia đều theo tháng; MISA: khi chi Nợ 242, mỗi tháng Nợ TK chi phí / Có 242.
- **Lương** vào KQKD từ bảng lương HR của tháng (gross, gồm thưởng KPI + hoa hồng): Sales / Marketing → chi phí bán hàng, bộ phận khác → quản lý. Khoản chi trả lương trong sổ quỹ dùng danh mục "Trả lương nhân viên" (`NON_PL`, TK 334) nên không tính hai lần. Tương tự thuế TNCN / TNDN / GTGT, góp vốn, vay.
- **BH công ty đóng** (migration `0127`, cột `hr_payslip.employer_insurance`): tự tính 21,5% × lương đóng BH khi tạo / sửa phiếu lương, vào KQKD cùng tháng bảng lương thành dòng "BH công ty đóng" theo phòng ban (bán hàng / quản lý). Khoản nộp BH trong sổ quỹ (cả phần công ty và phần trừ lương) ghi danh mục "Nộp BHXH / BHYT / BHTN" (`NON_PL`, TK 338) để không tính hai lần; danh mục "Bảo hiểm phần công ty đóng (ghi tay)" chỉ tính ở tháng chưa có bảng lương.
- **Lương ghi tay** (migration `0125`, cột `fin_category.is_payroll`): 2 danh mục "Lương, thưởng — Sales & Marketing / quản lý, điều hành (ghi tay)". Chỉ tính vào KQKD ở tháng **chưa có bảng lương HR** (bảng lương ở trạng thái nào cũng tính là có); tháng đã có bảng lương thì bỏ số ghi tay + cảnh báo. Ghi tay lương = vừa chi phí vừa chi tiền (MISA Nợ 6411 / 6421, Có quỹ) — không ghi thêm "Trả lương nhân viên" cho cùng khoản.
- **Trả lương từ bảng lương → sổ quỹ** (migration `0126`): khi bật Kế toán, nút "Đã trả lương" ở Nhân sự › Bảng lương (bảng đã chốt) mở form chọn ngày trả + quỹ chi → đánh dấu PAID và sinh **1 phiếu chi = tổng thực lĩnh** (`fin_entry.payroll_id`, danh mục hệ thống `fin_category.system_key = 'SALARY_PAY'` "Trả lương nhân viên", NON_PL, TK 334 — không vào lãi lỗ). Phiếu này không sửa / xoá ở Sổ quỹ; "Bỏ đánh dấu đã trả" xoá phiếu (chặn nếu tháng của phiếu đã khoá sổ). Bảo hiểm phần trừ lương + thuế TNCN nộp sau, ghi tay theo danh mục riêng. Tắt Kế toán: nút chỉ đánh dấu như cũ.
- **Công thức**: Lãi gộp tour − CP bán hàng − CP quản lý = LN thuần KD; ± tài chính, khác = LN trước thuế; − thuế TNDN ước tính 20% (chỉ khi dương) = LN sau thuế (ước tính). Cột tháng + luỹ kế năm.
- Bút toán cũ chưa có danh mục: tính vào thu / chi khác (cảnh báo, phân loại lại bằng nút Sửa ở Sổ quỹ); `BANK_FEE` cũ → phí ngân hàng (quản lý).
- Chưa làm: thuế GTGT đầu vào của chi phí công ty, TSCĐ / khấu hao đúng chuẩn (211/214 — tạm dùng phân bổ), chi phí trích trước (335) khi hạch toán tháng trước ngày chi.
