# Invoice gửi khách (thanh toán, USD)

Theo mẫu invoice của sales (vd. `221226-S7-DENA-5D-7P-invoice`): thông tin công ty, Supplier / Customer, **Package Rate (1)** + **Other Service (2)** (số khách × đơn giá USD), Total Cost, cọc **X% land tour** + **Y% dịch vụ khác** (vé máy bay, hành lý…), Total deposit, Remaining balance.

## Dùng
- Trang chuyến đi › tab **Thanh toán** › **Invoice** (hoặc trang booking) → **Tạo invoice**.
- Invoice đầu tiên lấy giá từ booking: land tour VN (+ nước ngoài) → Package; vé máy bay → Other; quy USD theo tỉ giá (Cài đặt), chia theo số khách. Sales sửa mô tả, tách dòng (hành lý…), % cọc (mặc định % cọc trong Cài đặt / 100% vé), notes.
- Invoice sau (đòi phần còn lại): copy invoice trước, bật **Amount received / Balance due** (lấy từ thanh toán đã ghi; khoản USD lấy đúng số USD, khoản VND chia tỉ giá của invoice).
- **Tạo link cho khách** → `/i/<mã>` (không cần đăng nhập, nút Download PDF = in trình duyệt). **Gửi khách**: soạn sẵn tin WhatsApp / email kèm link + số tiền, ghi vào Hoạt động, đánh dấu invoice "Đã gửi". Đếm số lần khách mở link.
- Thông tin công ty + hướng dẫn thanh toán (tài khoản, OnePay / Wise) ở **Cài đặt › Thông số**.

Quyền: như ghi thanh toán (sales của booking, quản lý, kế toán).

## Code
`db/0105_customer_invoice.sql` · `src/lib/domain/invoice.ts` (test `tests/invoice.test.ts`, khớp số mẫu DENA) · `src/components/invoice-document.tsx` · `src/app/actions/invoice.ts` · `src/app/(app)/bookings/[id]/invoices/**` · `src/app/i/[token]/page.tsx`.
