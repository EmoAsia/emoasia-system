# Kế toán cơ bản — kế hoạch làm lại (bản nháp)

> Trạng thái: **đề xuất, chưa làm code**. Thay cho module Kế toán hiện tại (docs/SETTLEMENT.md, INVOICE.md phần VAT / MISA) — quá phức tạp, người dùng không dùng.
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
| Chốt tour | Ops Manager / Quản lý (mở lại: Quản lý) | Booking (điều hành) |
| Xem công nợ, lãi tour, báo cáo tháng | Kế toán, Quản lý | Tài chính |

## 3. Chia module (độc lập, phụ thuộc một chiều)

```
Bán hàng ──► Điều hành ──► Tiền ──► Báo cáo
(giá bán)    (chi phí)     (dòng tiền)   (chỉ đọc)
```

| Module | Sở hữu (được ghi) | Đọc từ |
|---|---|---|
| **Bán hàng** | request, báo giá, booking (giá bán), invoice gửi khách, mẫu nội dung | — |
| **Điều hành** | dịch vụ (chi phí), NCC, danh mục & giá, phiếu, **Chốt tour** | Bán hàng |
| **Tiền** | **1 bảng giao dịch tiền**, quỹ, danh mục thu chi | chỉ giữ liên kết `booking_id` / `service_id` / `invoice_id` |
| **Báo cáo** | không ghi gì | cả 3 module trên |

Nguyên tắc:

1. **Mọi khoản tiền đi qua một cổng** `recordTxn()` của module Tiền (`actions/money.ts` là chỗ duy nhất ghi bảng tiền). Nút ghi tiền khách ở booking, nút Trả ở phiếu điều tour, form "+ Thu / chi" đều gọi nó.
2. **Gộp 4 bảng tiền thành 1**: `payment`, `supplier_payment`, `guide_ledger`, `fin_entry` → một bảng giao dịch (loại, quỹ, số tiền, ngày, danh mục, liên kết tuỳ chọn booking / dịch vụ / invoice, `batch_id`, người ghi). Trả gộp NCC = nhiều dòng chung `batch_id`, hiển thị 1 dòng, mở ra xem phần chia.
3. **Số dẫn xuất tính ở một chỗ** — hàm thuần trong `lib/domain/` (công nợ khách, công nợ NCC, lãi tour, số dư quỹ). Màn hình chỉ gọi hàm.
4. **Chốt tour thuộc Điều hành**: chụp số liệu (giá bán, chi phí, lãi, hoa hồng), khoá giá bán + chi phí. Tiền vẫn ghi được sau khi chốt (trả nốt nợ NCC, nhận hoàn ứng).
5. **Mỗi module một cờ bật / tắt**. Tắt Tiền → ẩn nút ghi tiền + menu Tài chính; Bán hàng / Điều hành chạy bình thường.
6. Sửa / xoá giao dịch được, luôn ghi `audit_log`.

Thư mục: `lib/domain/{sales,ops,money,reports}/*`; booking / điều hành chỉ nhúng component của module Tiền (`<PayButton>`, `<TxnHistory>`).

## 4. Menu

**Quản lý › Tài chính** — một mục, chia tab (`UrlTabs`, `?tab=`); bỏ nhóm menu "Kế toán":

| Tab | Nội dung | Module | Lấy từ màn cũ |
|---|---|---|---|
| Tổng quan | khách còn nợ, quá hạn thu, nợ NCC, dòng tiền 30 ngày / 8 tuần | Báo cáo | `/finance` |
| Thu chi | số dư quỹ (người giữ × nguồn × tiền tệ) + sổ thu chi chung, lọc, xuất Excel, "+ Thu / chi" | Tiền | Sổ quỹ |
| Công nợ | Khách / NCC (theo tuổi nợ) | Báo cáo | tab công nợ `/finance` + Công nợ NCC |
| Lãi tour | lãi từng tour, Đã chốt / Tạm tính, cột chi thực tế | Báo cáo | phần lãi của Quyết toán |
| Báo cáo tháng | lãi gộp − chi công ty = lãi ròng; tiền đầu / cuối tháng; thu chi theo danh mục | Báo cáo | Báo cáo tháng + Kết quả kinh doanh |
| Quỹ & danh mục (chỉ Quản lý) | quỹ, người được ghi vào quỹ, danh mục thu chi | Tiền | Quỹ & danh mục thu chi |

Các mục khác trong menu Quản lý thuộc module: Hoa hồng & KPI → Báo cáo (đọc số chụp lúc Chốt tour); Danh mục & giá → Điều hành; Mẫu nội dung → Bán hàng; Thông số kinh doanh → cài đặt dùng chung (mỗi tab cấu hình một module). Menu Quản lý chỉ là cửa vào báo cáo / cấu hình, không có dữ liệu riêng.

Quyền riêng của Quản lý: sửa mọi booking / giá sau khi gửi điều hành; mở lại tour đã chốt; xem số dư mọi quỹ; sửa / xoá giao dịch người khác (có nhật ký); quản lý quỹ & danh mục.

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

Cách làm: **đọc trước, ghi sau** — giai đoạn đầu chỉ gom dữ liệu tiền đang có (4 bảng) để hiện màn Thu chi, chưa đổi nghiệp vụ; khi màn mới ổn mới chuyển chỗ ghi sang bảng mới và gỡ bảng / màn cũ. Cờ mới `money` (Quản trị › Tính năng) bật màn mới; cờ `settlement` cũ giữ đến GĐ6.

| GĐ | Làm gì | Migration | Xong khi |
|---|---|---|---|
| 0 | Chốt 8 điểm ở mục 8; cập nhật prototype + file này | — | người dùng duyệt |
| 1 | **Thu chi (chỉ đọc)**: `lib/domain/money/ledger.ts` gom `payment` + `supplier_payment` + `guide_ledger` + `fin_entry` thành một danh sách giao dịch chuẩn (ngày, quỹ, thu / chi / chuyển, danh mục, liên kết, lô, người ghi); số dư quỹ; tab Thu chi ở Quản lý › Tài chính: lưới số dư + sổ chung, lọc, lô trả gộp hiện 1 dòng, xuất Excel | không | số dư khớp Sổ quỹ cũ (test) |
| 2 | **Quỹ & quyền**: `fin_account` thêm người giữ + danh sách người được ghi; lọc theo quyền (1b); tab Quỹ & danh mục | cộng thêm cột | Ops / guide chỉ thấy quỹ mình |
| 3 | **Một cổng ghi**: bảng `money_txn` + `recordTxn()` (`actions/money.ts`), sửa / xoá có `audit_log`; form "+ Thu / chi" (gắn booking → tự là tiền khách / trả NCC); chuyển các nút ghi tiền khách, Trả NCC, trả gộp, tạm ứng / hoàn ứng guide sang `recordTxn()`; `ledger.ts` đọc bảng mới | bảng mới; xoá dữ liệu tiền cũ trên production (môi trường thử — báo trước) | không còn chỗ nào ghi vào 4 bảng cũ |
| 4 | **Trả NCC**: nhập tổng → tự chia hạn sớm trước, bỏ tick để chia lại; lô sửa / huỷ; thẻ "Lịch sử trả NCC" ở phiếu điều tour; cảnh báo TK NCC chưa xác minh | không | ví dụ 100tr / 10 booking chạy đúng (test) |
| 5 | **Báo cáo**: tab Tổng quan (giữ `/finance`), Công nợ (khách + NCC theo tuổi nợ), Lãi tour (Đã chốt / Tạm tính, cột chi thực tế), Báo cáo tháng (tái dùng `finance.ts`, `pnl.ts`) | không | số khớp với màn cũ |
| 6 | **Chốt tour**: 1 nút ở điều hành thay "Điều xong" + quyết toán; checklist nhắc; chụp số liệu + khoá giá / chi phí; Quản lý mở lại. Gỡ menu Kế toán, màn quyết toán / khoá sổ / MISA / sao kê; bỏ cờ `settlement`; xoá 4 bảng cũ | xoá bảng cũ (sau khi người dùng xác nhận) | menu chỉ còn Quản lý › Tài chính |
| 7 | (Tuỳ chọn) Import sheet thu chi cũ vào `money_txn` | không | — |

Phạm vi code bị đụng (ước tính): `payment` ~13 file, `supplier_payment` ~6, `fin_entry` ~5, `guide_ledger` ~4, `fin_account` ~4. Mỗi GĐ có test trong `tests/` + quét Playwright 1440 / 390px.

## 8. Chờ người dùng quyết

| # | Câu hỏi | Đề xuất |
|---|---|---|
| 1 | Ai thấy quỹ nào | 1b: người giữ quỹ chỉ thấy quỹ mình; mỗi quỹ có danh sách "người được ghi" (VD VCB công ty: Kế toán + Ops) |
| 2 | Trả gộp hiện thế nào | 2a: 1 dòng, bấm mở |
| 3 | Lãi tour tính theo | 3a: chi phí phiếu điều tour + cột chi thực tế |
| 4 | Chuyển dữ liệu sheet cũ | sau bước 1 |
| 5 | Quyết toán | B: 1 nút Chốt tour, checklist nhắc (không chặn), Quản lý mở lại |
| 6 | Hoá đơn VAT | (b): chỉ ghi số HĐ |
| 7 | Có cần module Tiền | A: bỏ module Kế toán cũ, thêm Tài chính gọn như mục 4 |
| 8 | Gộp 4 bảng tiền thành 1 | đồng ý → viết kế hoạch migration chi tiết |
