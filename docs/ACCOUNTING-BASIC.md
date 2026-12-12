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
- **Thu chi — tiền tệ, tháng ghi nhận, hoá đơn** (`db/0138`): mọi loại giao dịch chọn VND / USD (USD lưu `original_amount` + `fx_rate` lúc ghi → số dư quỹ USD không trôi theo tỉ giá cài đặt), cảnh báo khi tiền tệ khác quỹ; ô tỉ giá đọc được dấu chấm nghìn. Chi / Thu khác có **tháng ghi nhận** (`recognized_month`, Báo cáo tháng tính theo `plMonthOf`; trống = theo ngày) và ô **có hoá đơn / chứng từ** (`has_invoice`; Thu chi lọc "Chưa có hoá đơn" `?inv=missing`).
- **Số dư theo người giữ** (tab Quỹ & danh mục): người giữ × loại quỹ × tiền tệ + tổng quy VND theo tỉ giá cài đặt (`balancesByHolder`).
- **Màn** (tab dạng link, không dùng `UrlTabs`): `/finance` Tổng quan · `/finance/txns` Thu chi (+ xuất Excel `/api/finance/txns`) · `/finance/debts` Công nợ · `/finance/tours` Lãi tour · `/finance/monthly` Báo cáo tháng (lương lấy từ bảng lương HR) · `/finance/close` Chờ chốt · `/finance/funds` Quỹ & danh mục. Quyền: `financeTabs` trong `src/app/(app)/finance/_lib/context.ts`.
- **Trả NCC gộp**: ô "Tổng tiền đã chuyển" → chia vào các khoản, hạn sớm trước (`allocateTotal`); lô gộp hiện 1 dòng ở Thu chi, mở ra xem từng khoản.
- **Chốt tour** = `opsStatus COMPLETED` (nhãn "Đã chốt") + `booking.close_snapshot`; chỉ Kế toán / Quản lý chốt (`canCloseTour`) và mở lại có lý do (`canReopenTour`). Cảnh báo trước khi chốt: `closeCheck` (khách còn nợ, còn nợ NCC, guide còn giữ tiền, dịch vụ chưa xác nhận, thiếu số HĐ VAT, khoản chờ Kế toán xác nhận, điều hành chưa báo Điều xong).
- **Kế toán kiểm soát điều hành** (`db/0139`):
  - **Chờ xác nhận**: mọi khoản do người ngoài Kế toán / Quản lý ghi (điều hành trả NCC, tạm ứng guide, sales ghi tiền khách, chi / thu…) lưu `needs_confirm` (`txnNeedsConfirm`). Kế toán xác nhận (✓) hoặc **đánh dấu sai** kèm lý do (`flag_note`, báo người ghi huỷ và ghi lại) — `confirmTxns` / `flagTxns` trong `src/app/actions/finance.ts`. Thu chi lọc `?confirm=pending`, tab Thu chi có số đếm. Người ghi tự huỷ được khoản của mình khi còn chờ xác nhận (`canVoidTxn`).
  - **Duyệt đề nghị chi** (12/2026): trả NCC, chi / thu khác loại chi (`EXPENSE`), tạm ứng guide do người ngoài Kế toán ghi là *đề nghị chi* (`awaitsApproval` trong `src/lib/domain/finance/txn.ts`) — **chưa tính** cho tới khi Kế toán duyệt: chưa trừ quỹ, chưa vào "Đã trả" / công nợ NCC / lãi tour / guide đang giữ / báo cáo tháng (`isCounted`). Phần đã đề nghị vẫn trừ khỏi số còn ghi trả được (`toRequestedSupplierPayments` — chống trả trùng ở phiếu điều tour, Trả NCC, form Thu chi). Phiếu điều tour hiện "chờ duyệt X" dưới cột Đã trả. Duyệt từng khoản: sửa ngày / quỹ / số tiền (số tiền: một khoản VND, không vượt phần còn của dịch vụ), báo người ghi khi có sửa — `confirmTxns(target, edit)` / `approveTxnForm`. **Duyệt cả tour**: hộp tick các khoản chờ của một booking (`pendingByBooking` trong `src/lib/data/finance-ledger.ts`) ở phiếu điều tour + mục "Theo tour" ở Thu chi khi lọc Chờ duyệt. Từ chối = đánh dấu sai (khoản vẫn không tính). Tiền khách, guide chi từ tạm ứng, hoàn ứng vẫn tính ngay, Kế toán xác nhận sau.
  - **Tạm ứng guide**: điều hành (tour mình) và Kế toán đều ghi được ở trang điều hành (`saveGuideTxn`).
  - **Chi phí tăng**: mỗi lần sửa dịch vụ làm tăng chi phí → báo Kế toán (`notifyAccountants`, `src/lib/data/trip-notify.ts`).
  - **Điều xong** (`booking.ops_done_at` / `ops_done_by_id`): điều hành bấm khi xong việc → báo Kế toán rà và chốt. Chỉ là trạng thái: vẫn sửa được, nhưng sửa / xoá dịch vụ sau đó báo Kế toán. Kế toán bỏ Điều xong được để trả lại điều hành (`setOpsDone`, `canMarkOpsDone`). VAT chỉ ghi số HĐ (`booking.vat_invoice_no`).
- Hàm thuần + test: `src/lib/domain/finance/{txn,reports,types}.ts`, `tests/finance-txn.test.ts`, `tests/accountant-control.test.ts`.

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
