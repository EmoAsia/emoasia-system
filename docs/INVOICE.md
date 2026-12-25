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
- **Tiền thuộc invoice nào**: `payment.invoice_id`. Booking chỉ có 1 invoice còn hiệu lực thì mọi khoản chưa gán tính cho invoice đó; có ≥ 2 invoice thì chọn invoice khi ghi tiền (khoản chưa gán bị cảnh báo).
- **Huỷ invoice** (VOID): giữ để tra cứu, link khách hiện "Cancelled", không tính vào lịch thu. Invoice nháp chưa gửi thì xoá được.
- **Phiên bản**: mỗi lần gửi khách lưu lại đúng bản đã gửi (Invoice hoặc Receipt, số liệu lúc đó) — xem lại ở trang invoice (Bản đã gửi: v1, v2…).
- **Invoice / Receipt**: Receipt thêm danh sách khoản đã nhận + Amount received / Balance due ("Paid in full"). Link khách `/i/<mã>` luôn là bản hiện tại (trạng thái các đợt theo tiền đã nhận), dạng theo lần chọn gần nhất.

## Dùng
- Tab **Thanh toán** của booking: các invoice (đợt + trạng thái, nút **Ghi tiền** điền sẵn số còn thiếu / loại / tiền tệ / invoice), rồi **Tiền khách đã trả**. Cảnh báo khi tổng các invoice (quy VND) lệch giá bán booking.
- **Số invoice** = số booking + `-INV{n}` (`EA26-0142-INV1`, `nextInvoiceNumber`), không phụ thuộc code tour; invoice tạo trước 12/2026 giữ số cũ (ghép từ code tour).
- **Chốt booking** tự tạo invoice nháp INV1 từ giá booking (land tour → Package, vé → Other; quy USD theo tỉ giá ở Thông số kinh doanh; cọc % ở Thông số kinh doanh + 100% vé; 1 đợt cọc hạn 3 ngày + phần còn lại ngày đến). **Tạo invoice** (USD / VND) để thêm invoice khác.
- Trang invoice: sửa → **Lưu** → **Tạo link cho khách** → chọn **Invoice / Receipt** → **Gửi** (soạn sẵn tin WhatsApp / email kèm link + đợt tiếp theo; ghi vào Hoạt động, lưu phiên bản). Đếm số lần khách mở link.
- **Booking đổi giá / số khách / ngày sau khi có invoice**: invoice nháp duy nhất, chưa có tiền, dòng còn đúng bản app tự sinh (`invoiceFollowsBooking`) → tính lại theo booking lúc lưu. Đã gửi, đã sửa tay, đã có tiền → giữ nguyên, Tổng quan và mục Thu báo lệch, bấm *Lấy theo giá booking* để dựng lại dòng (giữ dòng sales tự thêm — `linesFromBooking`). Hạn đúng ngày đến cũ, hoặc rơi sau ngày đến mới, chuyển sang ngày đến mới.
- **Lịch thu** (VND) cho **Hôm nay** (nhắc đợt quá hạn / sắp đến hạn), công nợ (Tài chính), Pipeline sinh từ các đợt của invoice còn hiệu lực (`invoiceDues`, đọc trong `repo.ts`).
- Thông tin công ty + hướng dẫn thanh toán ở **Quản lý › Thông số kinh doanh**.

Quyền: như ghi thanh toán (sales của booking, quản lý, kế toán).

## Code
`db/0105_customer_invoice.sql`, `db/0113_invoice_dynamic.sql` · `src/lib/domain/invoice.ts` (`computeInvoice`, `invoiceDues`…; test `tests/invoice.test.ts`) · `src/lib/invoice-view.ts` (gom tiền theo invoice, dữ liệu dựng bản in) · `src/lib/invoice-create.ts` · `src/components/invoice-document.tsx` · `src/app/actions/invoice.ts` · `src/app/(app)/_trip/payments-panel.tsx` · `src/app/(app)/bookings/[id]/invoices/[invId]/**` · `src/app/i/[token]/page.tsx`.
