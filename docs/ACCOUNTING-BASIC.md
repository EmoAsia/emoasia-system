# Kế toán cơ bản — kế hoạch làm lại (bản nháp)

> Trạng thái (12/2026): **đã làm code GĐ1–6** (xem "Đã làm" cuối mục 7); đã chạy `db/0134` lên Supabase, đã lên production, đã xoá bảng tiền cũ (`db/0135`). Trước đây: Thay cho module Kế toán hiện tại (docs/SETTLEMENT.md, INVOICE.md phần VAT / MISA) — quá phức tạp, người dùng không dùng.
> Prototype (dữ liệu giả, 6 màn bấm thử): canvas "Prototype — Kế toán cơ bản" trên Claude (link trong phiên thảo luận).

## 1. Mục tiêu

Kế toán cho tour ở mức cơ bản chỉ cần trả lời 4 câu (+ 1 ở cấp công ty):

| # | Câu hỏi | Tính từ |
|---|---|---|
| 1 | Tiền đang ở đâu, còn bao nhiêu? | Giao dịch tiền theo quỹ |
| 2 | Khách còn nợ bao nhiêu? | Invoice gửi khách − tiền khách trả |
| 3 | Mình còn nợ NCC bao nhiêu? | Chi phí dịch vụ (phiếu điều tour) − tiền trả NCC |
| 4 | Tour này lãi bao nhiêu? | Giá bán − chi phí tour |
| + | Tháng này công ty lãi / lỗ? | Σ lãi tour − chi công ty (văn phòng, lương, marketing…) |

Chỉ 3 loại dữ liệu gốc: **giá bán** (booking), **chi phí** (dịch vụ trong phiếu điều tour), **dòng tiền thực tế** (thu / chi theo quỹ). Mọi số khác tự tính, không nhập tay.

## 2. Việc thao tác & ai làm

| Việc | Ai làm | Ở đâu |
|---|---|---|
| Lập invoice gửi khách (số tiền, đợt thu) | Sales (booking mình), Sales Manager / Quản lý / Kế toán | Booking › Tài chính (giữ nguyên như hiện tại) |
| Ghi tiền khách trả | Sales, Kế toán | Booking › Tài chính |
| Trả NCC từng dịch vụ | Ops (booking mình phụ trách), Ops Manager / Quản lý, Kế toán | Phiếu điều tour |
| Trả NCC gộp (nhập tổng, app tự chia — hạn sớm trước) | Ops, Kế toán | Điều hành › Trả NCC |
| Chi công ty, chuyển quỹ, tạm ứng / hoàn ứng guide | Kế toán / thủ quỹ; guide ghi chi từ tạm ứng của mình | Tài chính › Thu chi |
| Chốt tour | Kế toán, Ops Manager, Quản lý (mở lại: Kế toán, Quản lý — bắt ghi lý do) | Booking (điều hành) + danh sách "Chờ chốt" ở Quản lý › Tài chính |
| Xem công nợ, lãi tour, báo cáo tháng | Kế toán, Quản lý | Tài chính |

## 3. Chia module (độc lập, phụ thuộc một chiều)

```
Bán hàng ──► Điều hành ──► Tài chính ──► Báo cáo
(giá bán)    (chi phí)     (dòng tiền)       (chỉ đọc)
                               └──► Kế toán (sau này, tuỳ chọn — mục 9)
```

| Module | Sở hữu (được ghi) | Đọc từ |
|---|---|---|
| **Bán hàng** | request, báo giá, booking (giá bán), invoice gửi khách, mẫu nội dung | — |
| **Điều hành** | dịch vụ (chi phí), NCC, danh mục & giá, phiếu, **Chốt tour** | Bán hàng |
| **Tài chính** (`finance`) | **1 bảng giao dịch tiền** `fin_txn`, quỹ, danh mục thu chi | chỉ giữ liên kết `booking_id` / `service_id` / `invoice_id` |
| **Báo cáo** | không ghi gì | cả 3 module trên |

Nguyên tắc:

1. **Mọi khoản tiền đi qua một cổng** `recordTxn()` của module Tài chính (`actions/finance.ts` là chỗ duy nhất ghi `fin_txn`). Nút ghi tiền khách ở booking, nút Trả ở phiếu điều tour, form "+ Thu / chi" đều gọi nó.
2. **Gộp 4 bảng tiền thành 1**: `payment`, `supplier_payment`, `guide_ledger`, `fin_entry` → một bảng giao dịch (loại, quỹ, số tiền, ngày, danh mục, liên kết tuỳ chọn booking / dịch vụ / invoice, `batch_id`, người ghi). Trả gộp NCC = nhiều dòng chung `batch_id`, hiển thị 1 dòng, mở ra xem phần chia.
3. **Số dẫn xuất tính ở một chỗ** — hàm thuần trong `lib/domain/` (công nợ khách, công nợ NCC, lãi tour, số dư quỹ). Màn hình chỉ gọi hàm.
4. **Chốt tour thuộc Điều hành**: booking lưu **1 trạng thái** `Chưa chốt` / `Đã chốt` (+ ai, lúc nào) — thay "Điều xong" (`opsStatus = COMPLETED`). Chốt = chụp số liệu (giá bán, chi phí, lãi, hoa hồng), khoá giá bán + chi phí. Các tình trạng `Chờ chốt` (tour đã kết thúc), `Còn nợ NCC`, `Khách còn nợ`, `Guide chưa hoàn ứng` **tự tính thành nhãn**, không lưu. Tài chính vẫn ghi được sau khi chốt (trả nốt nợ NCC, nhận hoàn ứng).
5. **Mỗi module một cờ bật / tắt**. Tắt Tài chính (cờ `finance`) → ẩn nút ghi tiền + menu Tài chính; Bán hàng / Điều hành chạy bình thường.
6. Sửa / xoá giao dịch được, luôn ghi `audit_log`.

Thư mục: `lib/domain/{sales,ops,finance,reports}/*`; booking / điều hành chỉ nhúng component của module Tài chính (`<PayButton>`, `<TxnHistory>`).

### Tên module (đã chốt)

| Module | Giao diện | Code |
|---|---|---|
| Bán hàng | Request / Booking | `sales` |
| Điều hành | Điều hành | `ops` |
| Tài chính | Quản lý › Tài chính | `finance` — thư mục `lib/domain/finance/`, `actions/finance.ts`, bảng `fin_txn` (cùng họ `fin_account`, `fin_category`), cờ `finance` |
| Báo cáo | các tab báo cáo trong Tài chính | `reports` |
| Kế toán (sau này) | Kế toán | `accounting` |

Không trùng code cũ vì module Kế toán cũ được gỡ trước (mục 7b): action kế toán cũ trong `actions/finance.ts` bị xoá rồi file dùng lại; `lib/domain/finance.ts` (công nợ, dòng tiền) giữ, chuyển vào `lib/domain/finance/`.

## 4. Menu

**Quản lý › Tài chính** — một mục, chia tab (`UrlTabs`, `?tab=`); bỏ nhóm menu "Kế toán":

| Tab | Nội dung | Module | Lấy từ màn cũ |
|---|---|---|---|
| Tổng quan | khách còn nợ, quá hạn thu, nợ NCC, dòng tiền 30 ngày / 8 tuần | Báo cáo | `/finance` |
| Thu chi | số dư quỹ (người giữ × nguồn × tiền tệ) + sổ thu chi chung, lọc, xuất Excel, "+ Thu / chi" | Tài chính | Sổ quỹ |
| Công nợ | Khách / NCC (theo tuổi nợ) | Báo cáo | tab công nợ `/finance` + Công nợ NCC |
| Lãi tour | lãi từng tour, Đã chốt / Tạm tính, cột chi thực tế | Báo cáo | phần lãi của Quyết toán |
| Báo cáo tháng | lãi gộp − chi công ty = lãi ròng; tiền đầu / cuối tháng; thu chi theo danh mục | Báo cáo | Báo cáo tháng + Kết quả kinh doanh |
| Chờ chốt | tour đã kết thúc chưa chốt + nhãn còn vướng, nút Chốt (Kế toán / Ops Manager / Quản lý) — có thể là bộ lọc trong tab Lãi tour | Điều hành (đọc qua Báo cáo) | danh sách Quyết toán tour |
| Quỹ & danh mục (chỉ Quản lý) | quỹ, số dư đầu kỳ, danh mục thu chi | Tài chính | Quỹ & danh mục thu chi |

Các mục khác trong menu Quản lý thuộc module: Hoa hồng & KPI → Báo cáo (đọc số chụp lúc Chốt tour); Danh mục & giá → Điều hành; Mẫu nội dung → Bán hàng; Thông số kinh doanh → cài đặt dùng chung (mỗi tab cấu hình một module). Menu Quản lý chỉ là cửa vào báo cáo / cấu hình, không có dữ liệu riêng.

Quyền riêng của Quản lý: sửa mọi booking / giá sau khi gửi điều hành; mở lại tour đã chốt (cùng Kế toán); sửa / xoá giao dịch người khác (có nhật ký); quản lý quỹ & danh mục.

## 5. Bỏ

Quy trình quyết toán nộp → duyệt (thay bằng Chốt tour), khoá kỳ, MISA, đối chiếu sao kê (`fin_statement`), phí cổng thanh toán tách riêng, sổ guide riêng (thành dòng thu chi), Hoá đơn VAT đầy đủ (xem mục 6).

## 6. Hoá đơn

| Loại | Xử lý |
|---|---|
| Invoice gửi khách | Giữ nguyên (sales làm) |
| VAT đầu ra | Đề xuất (b): chỉ ghi số / ngày HĐ, không tính thuế |
| VAT đầu vào (NCC) | Đề xuất (b): giữ nhãn VAT + ô số HĐ trên dịch vụ để biết còn thiếu HĐ; Chốt tour chỉ nhắc, không chặn |

Hiện tại nhãn VAT trên dịch vụ phiếu điều tour **không ảnh hưởng số tiền nào** — chỉ dùng để nhắc thiếu HĐ NCC (checklist quyết toán, Hoá đơn & MISA, Công nợ NCC).

## 7. Kế hoạch triển khai (mỗi giai đoạn = 1 PR, chạy được độc lập)

Cách làm: **đọc trước, ghi sau** — giai đoạn đầu chỉ gom dữ liệu tiền đang có (4 bảng) để hiện màn Thu chi, chưa đổi nghiệp vụ; khi màn mới ổn mới chuyển chỗ ghi sang bảng mới và gỡ bảng / màn cũ. Cờ mới `finance` (Quản trị › Tính năng) bật màn mới; cờ `settlement` cũ giữ đến GĐ6.

| GĐ | Làm gì | Migration | Xong khi |
|---|---|---|---|
| 0 | Chốt 8 điểm ở mục 8; cập nhật prototype + file này | — | người dùng duyệt |
| 1 | **Thu chi (chỉ đọc)**: `lib/domain/finance/ledger.ts` gom `payment` + `supplier_payment` + `guide_ledger` + `fin_entry` thành một danh sách giao dịch chuẩn (ngày, quỹ, thu / chi / chuyển, danh mục, liên kết, lô, người ghi); số dư quỹ; tab Thu chi ở Quản lý › Tài chính: lưới số dư + sổ chung, lọc, lô trả gộp hiện 1 dòng, xuất Excel | không | số dư khớp Sổ quỹ cũ (test) |
| 2 | **Quỹ & số dư đầu kỳ**: tab Quỹ & danh mục; nhập số dư đầu kỳ từng quỹ tại một ngày bắt đầu (không import sheet cũ). Ai ghi được thu chi đều thấy mọi quỹ | không | số dư quỹ khớp thực tế ngày bắt đầu |
| 3 | **Một cổng ghi**: bảng `fin_txn` + `recordTxn()` (`actions/finance.ts`) — có sẵn các cột chuẩn bị cho Kế toán (mục 9), sửa / xoá có `audit_log`; form "+ Thu / chi" (gắn booking → tự là tiền khách / trả NCC); chuyển các nút ghi tiền khách, Trả NCC, trả gộp, tạm ứng / hoàn ứng guide sang `recordTxn()`; `ledger.ts` đọc bảng mới | bảng mới; xoá dữ liệu tiền cũ trên production (môi trường thử — báo trước) | không còn chỗ nào ghi vào 4 bảng cũ |
| 4 | **Trả NCC**: nhập tổng → tự chia hạn sớm trước, bỏ tick để chia lại; lô sửa / huỷ; thẻ "Lịch sử trả NCC" ở phiếu điều tour; cảnh báo TK NCC chưa xác minh | không | ví dụ 100tr / 10 booking chạy đúng (test) |
| 5 | **Báo cáo**: tab Tổng quan (giữ `/finance`), Công nợ (khách + NCC theo tuổi nợ), Lãi tour (Đã chốt / Tạm tính, cột chi thực tế), Báo cáo tháng (tái dùng `finance.ts`, `pnl.ts`) | không | số khớp với màn cũ |
| 6 | **Chốt tour**: trạng thái Chưa chốt / Đã chốt thay "Điều xong"; nút ở điều hành + danh sách Chờ chốt ở Tài chính (Kế toán / Ops Manager / Quản lý); checklist nhắc; chụp số liệu + khoá giá / chi phí; Kế toán / Quản lý mở lại (ghi lý do). Xoá 4 bảng tiền cũ (module Kế toán cũ đã gỡ ở mục 7b) | xoá bảng cũ (sau khi người dùng xác nhận) | menu chỉ còn Quản lý › Tài chính |

Phạm vi code bị đụng (ước tính): `payment` ~13 file, `supplier_payment` ~6, `fin_entry` ~5, `guide_ledger` ~4, `fin_account` ~4. Mỗi GĐ có test trong `tests/` + quét Playwright 1440 / 390px.

### Đã làm (12/2026)

- **Bảng chung `fin_txn`** (`db/0134_fin_txn.sql`): 9 loại giao dịch (tiền khách / hoàn tiền / trả NCC / chi / thu công ty / chuyển quỹ / tạm ứng – chi – hoàn ứng guide), huỷ = `voided_at` + lý do (không xoá). Migration chép dữ liệu `payment` + `supplier_payment` sang (chạy lại được). App chỉ đọc / ghi `fin_txn`; `d.payments` / `d.supplierPayments` là dữ liệu suy ra (`toPayments` / `toSupplierPayments` trong `src/lib/domain/finance/txn.ts`). Ghi qua `recordTxn` / `voidTxns` (`src/lib/data/fin-txn.ts`).
- **Quỹ**: `fin_account` thêm người giữ, số dư đầu kỳ + ngày; số dư = đầu kỳ + giao dịch từ ngày đó (`fundBalances`). Chọn quỹ khi ghi tiền khách, trả NCC (lẻ / gộp) — chỉ khi bật cờ `finance`. **Người giữ** chọn từ danh sách `settings.fundHolders` (Thông số kinh doanh › Danh mục chọn; tên đã bỏ khỏi danh sách vẫn giữ ở quỹ đang gán); ô chọn quỹ gom nhóm theo người giữ (`groupFundsByHolder`, `src/components/fund-select.tsx`); Thu chi lọc theo người giữ (`?holder=`). Chi / Thu khác gắn booking được (không bắt buộc) → **cộng vào lãi tour** (`bookingExtras`, tham số `extras` của `bookingFinance`: chi vào `cost`, thu cộng doanh thu; còn nợ NCC chỉ tính dịch vụ) và **không** tính lại ở chi / thu công ty của Báo cáo tháng; tour đã chốt thì không gắn được (mở lại tour trước).
- **Thu chi — tiền tệ, tháng ghi nhận, hoá đơn** (`db/0138`): mọi loại giao dịch chọn VND / USD (USD lưu `original_amount` + `fx_rate` lúc ghi → số dư quỹ USD không trôi theo tỷ giá cài đặt), cảnh báo khi tiền tệ khác quỹ; ô tỷ giá đọc được dấu chấm nghìn. Chi / Thu khác có **tháng ghi nhận** (`recognized_month`, Báo cáo tháng tính theo `plMonthOf`; trống = theo ngày) và ô **có hoá đơn / chứng từ** (`has_invoice`; Thu chi lọc "Chưa có hoá đơn" `?inv=missing`).
- **Tiền khách vào** (`db/0167`): Kế toán xác nhận từng khoản ở Thu chi (Đối chiếu / Xử lý lần lượt) với **thực nhận, tỷ giá, ngày về, quỹ**. Nhận thiếu do phí: mặc định công ty chịu (khách vẫn tính trả đủ, app ghi thêm `EXPENSE` danh mục Phí ngân hàng `system_key = 'BANK_FEE'` gắn booking, `batch_id` = id khoản khách nên huỷ khoản khách thì phí huỷ theo; tour đã quyết toán thì ghi chi phí công ty), hoặc đổi sang Khách trả thiếu (sửa số đã nhận). Module Tài chính bật và có quỹ thì ghi / xác nhận tiền khách, trả NCC, Đã chi **bắt buộc chọn quỹ** (`fundError`); quỹ nhận gợi ý theo phương thức (`fin_account.methods`, `suggestFund`), quỹ chi điền sẵn quỹ vừa dùng (`usePayFund`). Các khoản đang chờ của một booking vượt số khách còn phải trả thì Thu chi báo có thể ghi trùng. Sales không chọn quỹ. Giao dịch cũ thiếu quỹ: Sổ thu chi › lọc Chưa ghi quỹ (`?acc=none`), chọn quỹ ngay trên dòng.
- **Bấm Lưu lại không ghi hai lần**: form ghi tiền đặt `once` ở `ActionDialog` → gửi kèm `opId` = id giao dịch sẽ ghi; action gọi `sentBefore` trước khi kiểm số tiền, `recordTxn({ id: opId })` khoá theo id. Mất mạng khi server đã ghi thì lần Lưu sau trả OK, đổi số rồi Lưu lại thì báo lần trước đã ghi. Form ghi tiền mới phải làm theo.
- **Số dư theo người giữ** (tab Quỹ & danh mục): người giữ × loại quỹ × tiền tệ + tổng quy VND theo tỷ giá cài đặt (`balancesByHolder`).
- **Màn** (tab dạng link, không dùng `UrlTabs`): `/finance` Tổng quan · `/finance/txns` Sổ thu chi (đổi tên 12/2026 cho khác màn việc chờ `/cash` Thu chi; + xuất Excel `/api/finance/txns`; Công nợ, Lãi tour xuất ở `/api/finance/report`) · `/finance/debts` Công nợ · `/finance/tours` Lãi tour · `/finance/monthly` Báo cáo tháng (lương lấy từ bảng lương HR) · `/finance/funds` Quỹ & danh mục. Quyền: `financeTabs` trong `src/app/(app)/finance/_lib/context.ts`.
- **Nợ NCC** (`owesSupplier` + `src/lib/domain/supplier-ledger.ts`, một quy tắc cho Trả NCC, Chi, Công nợ, hồ sơ NCC): dịch vụ không huỷ, NCC không từ chối, không phải dòng Chi phí chuẩn của booking import. Dịch vụ chưa xác nhận vẫn tính (dự trù), ghi rõ tình trạng, không tick sẵn.
- **Hạn trả** (`serviceDueDate`): hạn cọc nhập ở dịch vụ, tới khi đã trả đủ cọc (`depositMet`: đủ % cọc của NCC, NCC chưa ghi % thì có trả là đủ); sau đó theo điều khoản: Trả trước = N ngày trước ngày dùng, Sau dịch vụ / Cuối tháng tính từ ngày dùng xong (khách sạn: ngày trả phòng). *Hạn trả NCC* ở Dashboard điều hành dùng cùng hàm.
- **Trả NCC** tick sẵn khoản đã xác nhận, đến hạn trong 7 ngày; ghi xong thì xoá lựa chọn. Loại Cọc = % cọc của thành tiền − đã trả − đang đề nghị (`depositAsk`, NCC chưa ghi % thì 30). Danh sách *Thiếu hoá đơn* (`?inv=1`, `missingInvoice`): tick nhiều dịch vụ của 1 NCC, ghi một số hoá đơn (`setInvoices`; điều hành phụ trách hoặc Kế toán).
- **Đối chiếu với NCC** (hồ sơ NCC › Công nợ, `supplierStatement`): theo tháng hoặc nửa tháng, đầu kỳ + phát sinh theo ngày dùng − đã trả = cuối kỳ (âm = NCC giữ tiền công ty); Excel `/api/suppliers/<id>/statement`. Tab Booking của hồ sơ NCC gộp vào đây.
- **Trả NCC gộp**: ô "Tổng tiền đã chuyển" → chia vào các khoản, hạn sớm trước (`allocateTotal`); lô gộp hiện 1 dòng ở Thu chi, mở ra xem từng khoản.
- **Hoàn tất tour** = `opsStatus COMPLETED` + `booking.close_snapshot` (chụp doanh thu / chi phí / lãi, chốt hoa hồng); điều hành phụ trách / Ops Manager / Quản lý bấm ở phiếu điều tour (`canOperateBooking`), mở lại cũng vậy, bắt ghi lý do. Tour đã hoàn tất thì không gắn thêm chi / thu vào lãi tour.
- **Lãi tour theo VND thực nhận** (chủ app quyết 26/12/2026; `settings.profitRate`, sửa ở Thông số kinh doanh › Giá & báo giá): lãi = giá bán theo tỷ giá booking + chênh tỷ giá của phần tiền khách đã về (`realizedFx`) + thu khác − chi phí. Phần chưa thu tạm tính tỷ giá booking; tiền còn phải hoàn khách giữ theo tỷ giá đã nhận nên chưa sinh lãi / lỗ. Vd. bán 2.000 USD tỷ giá 25.000, về 600 USD ở 25.400: +240.000. Hoa hồng tính trên lãi này; KPI doanh số giữ tỷ giá booking. Chọn *Theo tỷ giá booking* thì chênh tỷ giá nằm ở dòng riêng của Báo cáo tháng (`unbooked`).
- **Quyết toán tour** (Kế toán / Quản lý, `settleTours`, `booking.settled_at` / `settled_by_id`, db/0192): sau khi điều hành Hoàn tất, đối chiếu đủ tiền thì chốt hẳn — chụp lại `close_snapshot` và hoa hồng theo sổ lúc đó, giữ tỷ lệ hoa hồng của lúc hoàn tất (`settledCommission`). Không chặn cứng: hộp thoại kể việc còn vướng (`settleIssues`: khách còn nợ, tiền chờ xác nhận, còn trả NCC, guide, thiếu hoá đơn), bảng lương nhắc tour chưa quyết toán. Bấm ở Tài chính › Lãi tour (chip *Chờ quyết toán* gồm mọi tháng, có nút quyết toán các tour đủ điều kiện một lần) hoặc booking › Chi. Tiền về / huỷ sau đó không tự đổi số đã chốt: hiện *Lãi tính lại … lệch …* và nút *Quyết toán lại*, phần lệch nằm ở dòng riêng của Báo cáo tháng. Mở lại tour thì mất dấu quyết toán và báo Kế toán.
- **Đã bỏ (12/2026, theo yêu cầu người dùng)**: phần Kế toán kiểm soát điều hành (`db/0139`) — khoản chờ Kế toán xác nhận / đánh dấu sai / Xác nhận cả tour, nút "Điều xong", Chốt tour do Kế toán, tab "Chờ chốt", báo Kế toán khi chi phí tăng. Cột DB (`fin_txn.needs_confirm`, `confirmed_*`, `flag_*`, `booking.ops_done_*`) giữ nguyên nhưng không dùng. VAT chỉ ghi số HĐ (`booking.vat_invoice_no`).
- **Tiền ra** (12/2026, `db/0168`):
  - **NCC hoàn tiền** `SUPPLIER_REFUND` gắn dịch vụ, là số âm trong `d.supplierPayments`; không quá số đã trả (`assertSupplierRefund`). Mục *NCC phải hoàn* (`supplierOverpaid`: dịch vụ huỷ, giảm giá sau khi trả, phí huỷ nhỏ hơn cọc) ở Chi, Trả NCC, Công nợ, hồ sơ NCC. Điều hành ghi thì chờ Kế toán xác nhận. Không ghi bằng Thu khác (thành lãi ảo).
  - **Dòng dịch vụ đã có tiền** (`guardedServiceUpdate`, `src/lib/data/pay-guard.ts` — mọi đường sửa phiếu điều tour, import): đã trả thì không đổi NCC / guide và không huỷ trơn; đang đề nghị thanh toán thì không đổi NCC, không giảm xuống dưới số đang đề nghị (rút đề nghị trước: người gửi, điều hành phụ trách hoặc Kế toán). Huỷ với NCC một cách làm `cancelServiceTx`: ghi phí huỷ, tiền đã trả chuyển sang dòng Phí huỷ, phần dư thành *NCC phải hoàn*. Booking form mới bỏ / đổi dòng đang có tiền hoặc đề nghị → Cần huỷ / Cần đổi.
  - **Trả thẳng** (Kế toán, ở Trả NCC, Chi, Phiếu điều tour, Sổ thu chi) bị chặn khi dịch vụ còn đề nghị mở; Đã lập lệnh kiểm lại số còn phải trả. Ngày tiền ra / vào không sau hôm nay.
  - **Trả trước NCC** = quỹ loại `PREPAID` của một NCC (`fin_account.supplier_id`, tự tạo bằng `ensurePrepaidFund`): nạp / rút là chuyển quỹ (`movePrepaid`, hồ sơ NCC › Công nợ), dùng = trả NCC từ quỹ đó, NCC giữ lại tiền hoàn = `SUPPLIER_REFUND` vào quỹ đó. `recordTxn` chặn dùng sai NCC và chi quá số dư. Không cộng vào tiền công ty đang có (`isPrepaid`); ô chọn quỹ chỉ hiện khi trả đúng NCC đó (`payFunds`).
  - **Tiền guide theo guide × booking** (`src/lib/domain/finance/guide.ts`): còn giữ = tạm ứng + thu hộ khách − đã quyết toán − đã hoàn ứng; âm = công ty nợ guide. *Tạm ứng* điền sẵn vé + ăn + chi hộ (`advanceGuide`). *Quyết toán guide* `/bookings/<id>/costs/guide/<guideId>` (mở từ Phiếu điều tour, Chi, Trả NCC, Công nợ, Việc cần làm ở Dashboard; in ra ký): thực chi từng dịch vụ → `GUIDE_SPEND`, khác dự kiến thì chi phí của dòng theo thực chi, khoản phát sinh thành dòng phiếu điều tour; thừa → hoàn ứng, thiếu → chi bù (điều hành gửi đề nghị `SETTLE`) — `settleGuide`. Phần guide đang giữ tính vào dòng của guide (`guideCover`, vé / ăn trước, công guide sau): không còn "còn phải trả", trả thẳng thì `assertPayable` chặn.
  - **Guide thu hộ**: ghi tiền khách với `accountId = guide:<id>` → `CUSTOMER_IN` có `resource_id`, không vào quỹ, cộng vào số guide giữ.
  - **Hoàn tiền khách** là tiền ra: sales gửi đề nghị `REFUND` (Chờ lập lệnh → Đã chi mới ghi `CUSTOMER_REFUND`), Kế toán / Quản lý ghi thẳng; không quá số khách đã trả trừ phần đang đề nghị (`assertRefundable`; khách trả USD thì so theo USD) — `src/app/actions/refunds.ts`. Khôi phục booking thì đề nghị hoàn còn chờ lập lệnh tự rút; đã lập lệnh thì báo Kế toán dừng.
  - **Sửa giao dịch** (`updateTxn` → `editTxns`, quyền tài chính): ngày, quỹ, danh mục, tháng ghi nhận, phương thức, mã giao dịch, nội dung, đối tượng, có hoá đơn, link chứng từ (`fin_txn.attachment`, db/0177). Số tiền / booking / dịch vụ thì huỷ rồi ghi lại. Lô trả gộp sửa cả lô, đề nghị thanh toán (`paid_date`, `paid_account_id`) và phí ngân hàng ghi kèm tiền khách đi theo. Quỹ của khoản chuyển quỹ, tiền ở guide, trả trước NCC không đổi được (`fundFixed`). Lọc *Chưa ghi quỹ* / *Chưa có hoá đơn* có ô tick để ghi nhiều dòng một lần.
  - **Sổ quỹ**: Sổ thu chi lọc đúng 1 quỹ (không lọc loại / từ khoá) → theo tiền tệ quỹ, cũ → mới, có số dư từng dòng; đầu kỳ + thu − chi = cuối kỳ = thẻ quỹ (`fundLedger`, test mọi quỹ mẫu). Excel cùng dữ liệu; khoản không tính (chuyển quỹ, chờ xác nhận, đã huỷ) ở cột riêng nên cộng cột ra đúng số trên màn. Tìm theo số booking, số tiền, không dấu (`textMatcher`).
  - **Báo cáo tháng — tiền**: quỹ VND và quỹ USD hai cột, mỗi tiền tệ tự khớp; cột *Ngoài quỹ* (chưa ghi quỹ, khách trả cho guide, trừ vào trả trước NCC); tổng từng loại = tổng loại đó ở Sổ thu chi. Chỉ quy VND ở *Tiền cuối tháng*. Tổng quan có *Tiền đang có*, dòng tiền 8 tuần cộng dồn từ số đó.
  - **Cảnh báo khi ghi** (`fundWarning`, form Thu / chi và Sửa giao dịch): quỹ không đủ tiền, ngày trước ngày mở quỹ, ngày cũ hơn 60 ngày → tick xác nhận mới ghi; quỹ chưa nhập ngày bắt đầu thì không nhắc âm quỹ. Hộp Đã chi và Trả NCC báo quỹ không đủ ngay ở ô chọn quỹ (`FundSelect spend`).
  - **Huỷ giao dịch** chỉ một đường `voidTxn` (bắt lý do, báo người ghi): Quản lý huỷ mọi khoản, Kế toán huỷ tiền khách + khoản mình ghi / xác nhận, người ghi huỷ khoản của mình khi chưa xác nhận (`canVoidTxn`). Huỷ hết khoản chi của một đề nghị → đề nghị về Chờ ngân hàng duyệt. Chặn huỷ khoản trả đã được hoàn, tiền khách đã hoàn, tạm ứng / thu hộ guide đã hoàn ứng, khoản nạp trả trước đã dùng.
  - **Thu chi › Tiền về chờ xác nhận** gồm tiền khách, NCC hoàn, guide hoàn ứng do sales / điều hành báo; tiền còn ở guide (thu hộ) hoặc ở NCC (giữ lại trừ kỳ sau) thì xác nhận không chọn quỹ.
  - **TK chưa xác minh**: hỏi lại lúc *Đã lập lệnh* (`confirmUnverified`), không hỏi nữa khi Đã chi hoặc khi trả bằng tiền trả trước.
- Hàm thuần + test: `src/lib/domain/finance/{txn,guide,reports,types}.ts`, `tests/money-out-db.test.ts`, `tests/finance-txn.test.ts`, `tests/tour-complete.test.ts`.

## 7b. Gỡ module Kế toán cũ (làm trước, độc lập với module Tài chính mới)

> **Trạng thái (12/2026): đã xoá code (bước xoá code xong).** Người dùng chọn xoá thẳng, không tắt cờ trên production trước. Bảng DB cũ đã xoá ở `db/0135` (người dùng xác nhận 12/2026).

Code đã được viết để chạy khi **tắt** cờ `settlement` (mọi chỗ kiểm tra `settlementEnabled()` đều có nhánh "chế độ đơn giản"), nên gỡ theo thứ tự: **tắt cờ → dùng thử → xoá code → (sau) dọn dữ liệu**.

### Bước 1 — Tắt cờ trên production (không code, hoàn tác được)

Quản trị › Tính năng › tắt "Kế toán & quyết toán". Dữ liệu giữ nguyên, bật lại là về như cũ.

| Chỗ | Khi tắt |
|---|---|
| Menu "Kế toán" (Quyết toán, Báo cáo & khoá sổ, Kết quả kinh doanh, Sổ quỹ, Công nợ NCC, Hoá đơn & MISA, Quỹ & danh mục) | Ẩn; vào thẳng link bị chặn (`finance/guard.ts`) |
| Booking: mục Quyết toán, nhãn trạng thái quyết toán | Ẩn |
| Ghi tiền khách (`addPayment`) | Ô "Phương thức" chữ tự do thay cho chọn quỹ / phí / guide thu hộ |
| Trả NCC (từng dịch vụ, trả gộp) | Không chọn quỹ |
| Sổ guide (tạm ứng / chi / hoàn) ở phiếu điều tour | Ẩn |
| Khoá do quyết toán / khoá kỳ (`finance-guard.ts`) | Không khoá gì |
| Lương: "Đã trả" | Đánh dấu trực tiếp, không sinh phiếu chi |
| Hôm nay: việc "chờ quyết toán / chờ duyệt" | Ẩn |
| MCP: trường `settlement` | `false` |

**Còn dùng bình thường:** Quản lý › Tài chính `/finance` (công nợ phải thu, dòng tiền dự kiến), invoice gửi khách + ghi tiền khách, Trả NCC (phiếu điều tour + Điều hành › Trả NCC), hoa hồng (`commissionSnapshot` lấy lúc "Điều xong", không phụ thuộc quyết toán), lương.
**Mất tạm thời** (quay lại sheet cho tới khi có module Tài chính mới): số dư quỹ, chi phí công ty, lãi ròng tháng.

Kiểm tra sau khi tắt: quét Playwright các màn trên với vai trò Sales / Ops / Kế toán / Quản lý; dùng thử 1–2 tuần.

### Bước 2 — PR "gỡ giao diện Kế toán"

- Xoá trang: `finance/{settlements,report,pnl,cashbook,suppliers,invoices,accounts}`, `bookings/[id]/settlement`, `api/finance/misa`.
- Xoá mục menu Kế toán (`layout.tsx`), mục Quyết toán ở `trip-nav.ts` / `trip-bar-data.ts`, việc quyết toán ở `today.ts`, trường `settlement` ở MCP.
- Bỏ nhánh "bật kế toán" ở: form ghi tiền khách (`booking-actions.tsx`), khối sổ guide ở `ops/page.tsx`, chọn quỹ ở `operations/payables`, dialog trả lương có quỹ (`hr/payroll/[id]`), `trip-view.tsx` / `legacy-sections.tsx` (payLocked).

### Bước 3 — PR "gỡ logic Kế toán"

- `actions/finance.ts` (20 action): xoá quyết toán (gửi / trả lại / duyệt / mở lại), quỹ, sổ quỹ, danh mục, sao kê, khoá kỳ, sổ guide, hoá đơn VAT. **Cần rà trước khi xoá:** `booking_adjustment` (phụ thu / giảm giá / phí huỷ) — nếu sales dùng thì chuyển sang booking.
- Xoá `finance-guard.ts`, `settlementEnabled()` + cờ `settlement` trong `features.ts`; `bookings.ts` bỏ chặn "đang chờ duyệt quyết toán" ở mở lại điều hành; `hr.ts` bỏ `payPayroll` sinh phiếu chi.
- Domain: `accounting.ts` giữ hàm còn được `/finance` / báo giá dùng, xoá phần quyết toán / sổ quỹ / VAT; xoá `misa.ts`, `supplier-ledger.ts`, `pnl.ts` nếu không còn ai gọi. Xoá test tương ứng.
- Seed: `seed-cases.ts` bỏ dữ liệu kế toán (quỹ, sổ quỹ, quyết toán, sao kê, khoá kỳ); `tests/seed.test.ts` sửa theo.

### Bước 4 — Dữ liệu (để sau)

**Đã xoá ở `db/0135`** (trừ `fin_account`, `fin_category` — module mới dùng tiếp). Trước đó: (`fin_account`, `fin_entry`, `fin_category`, `fin_period`, `fin_statement`, `guide_ledger`, `sales_invoice`, `booking.settlement_*`, `payment.account_id / fee / collected_by_resource_id`, `supplier_payment.account_id`). Dọn khi module Tài chính mới (GĐ3) thay thế, sau khi người dùng xác nhận.

### Bước 5 — Tài liệu

`SETTLEMENT.md` ghi "đã gỡ, xem ACCOUNTING-BASIC.md"; `INVOICE.md` bỏ phần VAT / MISA; `CLAUDE.md` bỏ cờ `settlement`, dòng "Chi phí công ty & lãi ròng", mục OnePay / MISA trong việc chờ.

## 8. Quyết định (đã chốt 12/2026)

| # | Câu hỏi | Chốt |
|---|---|---|
| 1 | Ai thấy quỹ nào | **Ai có quyền ghi thu chi đều thấy và ghi được mọi quỹ** (không phân quyền theo quỹ) |
| 2 | Trả gộp hiện thế nào | **1 dòng, bấm mở** xem phần chia từng booking |
| 3 | Lãi tour tính theo | **Chi phí trên phiếu điều tour** (+ cột "đã chi thực tế" để so) |
| 4 | Dữ liệu sheet thu chi cũ | **Không import** — nhập số dư đầu kỳ từng quỹ tại ngày bắt đầu; sheet cũ giữ để tra |
| 5 | Quyết toán | **1 trạng thái Chưa chốt / Đã chốt** + nhãn tự tính; danh sách Chờ chốt ở Tài chính; Chốt: Kế toán, Ops Manager, Quản lý; Mở lại: Kế toán, Quản lý (ghi lý do + nhật ký); checklist chỉ nhắc |
| 6 | Hoá đơn VAT | **Chỉ ghi số HĐ** (nhãn VAT + số HĐ NCC trên dịch vụ; số HĐ đầu ra trên booking), không tính thuế |
| 7 | Module Tài chính mới | **Có** — bỏ module Kế toán cũ, thêm Tài chính gọn như mục 4 |
| 8 | Gộp 4 bảng tiền | **Gộp** thành `fin_txn` ở GĐ3 (xoá dữ liệu tiền thử trên production — báo trước khi chạy) |

## 9. Mở rộng: module Kế toán sau này

Module thứ 5 `accounting`, đứng sau Tài chính: chỉ đọc Bán hàng / Điều hành / Tài chính, thêm phần sổ sách & thuế; người dùng nghiệp vụ không đổi gì.

| Phần | Nội dung |
|---|---|
| Hoá đơn VAT | Xuất HĐ đầu ra (MISA meInvoice), theo dõi HĐ đầu vào NCC, tính thuế GTGT |
| Hạch toán | Gán tài khoản kế toán cho danh mục, sinh bút toán, xuất MISA |
| Khoá kỳ | Chốt tháng; không sửa giao dịch tháng đã khoá |
| Đối chiếu ngân hàng | Nhập sao kê, khớp từng giao dịch |
| Phí & tỷ giá | Phí ngân hàng / cổng thanh toán, chênh lệch tỷ giá USD |
| Phân bổ chi phí | Chi phí trả trước chia nhiều tháng |
| Duyệt | (nếu cần) Kế toán duyệt sau Chốt tour |

**Chuẩn bị ngay ở GĐ3 (`fin_txn`)** để sau này chỉ thêm màn hình / báo cáo, không phải migration lớn:

1. Không xoá cứng giao dịch — đánh dấu huỷ + `audit_log`.
2. `fin_category.account_code` (để trống được) — sau điền mã TK MISA.
3. Giao dịch USD giữ tiền gốc + tỷ giá, không chỉ số VND đã quy đổi.
4. Cột `ref` (mã giao dịch ngân hàng / OnePay) để khớp sao kê.
5. Dịch vụ giữ ô số HĐ NCC (VAT phương án b).
6. Cột `period_locked_at` (để trống) — khi có khoá kỳ, `recordTxn()` chỉ kiểm tra thêm.
