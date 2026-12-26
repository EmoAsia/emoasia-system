# Invoice gửi khách & đợt thanh toán

Theo mẫu invoice của sales: thông tin công ty, Supplier / Customer, **Package Rate (1)** + **Other Service (2)**, Total Cost, cọc **X% land tour** + **Y% dịch vụ khác** (vé máy bay thường 100%), Total deposit, Remaining balance — làm linh hoạt để thay hẳn bảng lịch thanh toán cũ (`payment_due`, đã bỏ ở `db/0113`).

## Mô hình
- **Nhiều invoice / booking**: mỗi invoice cho 1 người trả (Người thanh toán khác khách chính) hoặc 1 phần dịch vụ (vd. vé máy bay riêng). Tiêu đề tuỳ chọn. Tiền tệ **USD hoặc VND** theo từng invoice; tỉ giá để quy đổi tiền khách trả và quy VND cho báo cáo.
- **Dòng dịch vụ** có **FOC**: 14 khách, 1 FOC → tính 13 (hiện "– 1 FOC (14 pax)").
- **Giảm trừ / phụ thu** sau Remaining balance (vd. "Offered bank fee" −50) → **Total remaining balance**.
- **Đợt thanh toán** (cọc / còn lại), bao nhiêu đợt cũng được:
  - để trống số tiền = **tự tính** phần còn thiếu (đợt cọc: tổng cọc − các đợt cọc trước; đợt còn lại: tổng − các đợt trước). Mỗi phần chỉ 1 đợt tự tính;
  - để trống hạn = **ngày đến** (tự theo khi dời tour); hạn ghi đúng ngày đến cũ cũng được dời theo;
  - **Chốt theo số đã nhận**: đợt khách trả thiếu coi như xong, phần thiếu dồn sang đợt tự tính sau (kiểu "The rest deposit").
- **Trạng thái từng đợt** tự tính: tiền khách trả (của invoice) khớp lần lượt từ đợt đầu (cọc trước) → Đã trả ngày … / Đã trả một phần / Quá hạn / Sắp đến hạn (≤ 7 ngày) / Chưa đến hạn. Trả thừa hiện "Credit".
- **Tiền thuộc invoice nào**: `fin_txn.invoice_id`. Booking chỉ có 1 invoice còn hiệu lực thì khoản tiền tự gán vào invoice đó (`claimForOnlyInvoice`, gọi khi ghi tiền và trước khi tạo thêm invoice). Có ≥ 2 invoice: chọn khi ghi tiền, đổi được ngay trên dòng tiền kể cả khi đã xác nhận (`assignPaymentInvoice` — chỉ đổi gán, không đổi số tiền).
- **Công nợ khách** (`src/lib/domain/receivable.ts`, `customerAr`) — nơi duy nhất tính còn phải thu, từng đợt, quá hạn, trả thừa, số lẻ; kết quả nằm trong `BookingFinance` (`receivable`, `dues`, `overdue`, `overpaid`, `credited`, `fxDiff`), màn nào cần thì đọc, không tính lại:
  - tính theo **tiền tệ khách phải trả**: 1.000 USD nhận đủ 1.000 USD là hết nợ. `credited` = đã thu theo tỷ giá booking / invoice (dùng với giá bán), `paid` = VND thực vào quỹ; lệch là `fxDiff` (chênh tỷ giá, dòng riêng ở Báo cáo tháng, không đổi lãi tour và hoa hồng);
  - tổng phải thu = invoice đã gửi + invoice nháp trong phạm vi giá bán còn thiếu + phần giá bán chưa có invoice (hạn = ngày đến). Bản nháp trùng không nhân đôi nợ; giảm trừ trên invoice làm giảm nợ;
  - còn thiếu dưới 5 USD và dưới 1% (`isSmallRest`) không phải nợ: đợt trước thiếu số lẻ thì dồn sang đợt sau, đợt cuối thì bỏ;
  - đợt có khoản sales đã báo, chờ Kế toán xác nhận (`waiting`): vẫn còn phải thu nhưng không tính quá hạn; link khách ghi "Payment being verified".
- **Huỷ invoice** (VOID): giữ để tra cứu, link khách hiện "Cancelled", không tính vào lịch thu. Invoice nháp chưa gửi thì xoá được.
- **Phiên bản**: mỗi lần gửi khách lưu lại đúng bản đã gửi (Invoice hoặc Receipt, số liệu lúc đó) — xem lại ở trang invoice (Bản đã gửi: v1, v2…).
- **Invoice / Receipt**: Receipt thêm danh sách khoản đã nhận + Amount received / Balance due ("Paid in full"). Link khách `/i/<mã>` luôn là bản hiện tại (trạng thái các đợt theo tiền đã nhận), dạng theo lần chọn gần nhất.

## Dùng
- Tab **Thanh toán** của booking: các invoice (đợt + trạng thái, nút **Ghi tiền** điền sẵn số còn thiếu / loại / tiền tệ / invoice), rồi **Tiền khách đã trả**. Cảnh báo khi tổng các invoice (quy VND) lệch giá bán booking.
- **Số invoice** = số booking + `-INV{n}` (`EA26-0142-INV1`, `nextInvoiceNumber`), không phụ thuộc code tour; invoice tạo trước 12/2026 giữ số cũ (ghép từ code tour).
- **Chốt booking** tự tạo invoice nháp INV1 từ giá booking (land tour → Package, vé → Other; quy USD theo tỉ giá ở Thông số kinh doanh; cọc % ở Thông số kinh doanh + 100% vé; 1 đợt cọc hạn 3 ngày + phần còn lại ngày đến). Invoice theo tiền tệ booking (tiền tệ khác chọn ở mũi tên cạnh nút). **Tạo invoice** khi đã có invoice: bản mới là phần giá bán chưa có invoice; đã đủ thì là 1 dòng phát sinh ngoài giá bán (`uninvoiced`). Tách theo người trả: sửa INV1 còn phần của người thứ nhất rồi tạo invoice cho phần còn lại. Đổi tiền tệ của invoice thì quy đổi đơn giá, giảm trừ, số tiền đợt theo tỉ giá (`invoiceInCurrency`).
- Trang invoice: sửa → **Lưu** → **Tạo link cho khách** → chọn **Invoice / Receipt** → **Gửi** (soạn sẵn tin WhatsApp / email kèm link + đợt tiếp theo; ghi vào Hoạt động, lưu phiên bản). Đếm số lần khách mở link.
- **Ghi tiền khách** (booking, Thu chi, thanh trên) điền sẵn theo đợt gần nhất chưa trả (`paymentForm`, `src/lib/data/customer-pay.ts`); trùng khoản đã có trong 7 ngày hoặc lớn hơn 1,5 lần số còn phải thu thì hỏi lại, tick mới ghi (`customerPayWarning`). Khoản ghi sai: huỷ kèm lý do (`voidTxn`) — sales khi còn chờ xác nhận, Kế toán / Quản lý mọi lúc.
- **Booking đổi giá / số khách / ngày sau khi có invoice**: invoice nháp duy nhất, chưa có tiền, dòng còn đúng bản app tự sinh (`invoiceFollowsBooking`) → tính lại theo booking lúc lưu. Đã gửi, đã sửa tay, đã có tiền → giữ nguyên, Tổng quan và mục Thu báo lệch, bấm *Lấy theo giá booking* để dựng lại dòng (giữ dòng sales tự thêm — `linesFromBooking`). Hạn đúng ngày đến cũ, hoặc rơi sau ngày đến mới, chuyển sang ngày đến mới.
- **Lịch thu** ở Dashboard, Bookings, Công nợ, MCP đều đọc `BookingFinance.dues`.
- Thông tin công ty + hướng dẫn thanh toán ở **Quản lý › Thông số kinh doanh**.

Quyền: như ghi thanh toán (sales của booking, quản lý, kế toán).

## Code
`db/0105_customer_invoice.sql`, `db/0113_invoice_dynamic.sql` · `src/lib/domain/invoice.ts` (`computeInvoice`…; test `tests/invoice.test.ts`) · `src/lib/domain/receivable.ts` (`customerAr`; test `tests/receivable.test.ts`, luồng `tests/money-in-db.test.ts`) · `src/lib/invoice-view.ts` (gom tiền theo invoice, dữ liệu dựng bản in) · `src/lib/invoice-create.ts` · `src/components/invoice-document.tsx` · `src/app/actions/invoice.ts` · `src/app/(app)/_trip/payments-panel.tsx` · `src/app/(app)/bookings/[id]/invoices/[invId]/**` · `src/app/i/[token]/page.tsx`.
