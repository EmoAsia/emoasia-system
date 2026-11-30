# EmoAsia System

Webapp nội bộ thay cho bộ Google Sheets (Manage Requests, Manage Bookings, sales_x, Tour Operation) của EmoAsia Travel.
Thiết kế & các quyết định: [`docs/DESIGN.md`](docs/DESIGN.md).

## Trạng thái

**Giai đoạn frontend-first (D12):** giao diện thật bằng Next.js + shadcn/ui, chạy trên **dữ liệu giả trong bộ nhớ**
(`src/lib/data/seed.ts`). Dữ liệu reset khi server khởi động lại. Đăng nhập là giả lập — chọn vai trò ở trang `/login`
(mật khẩu demo cho tài khoản email: `demo1234`). Backend thật (Supabase + Auth.js) ở giai đoạn 4.

## Chạy

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # test công thức tài chính / hoa hồng / KPI / code tour
npm run typecheck
```

## Cấu trúc

```
src/lib/domain/     logic nghiệp vụ thuần (code tour, tài chính, hoa hồng, KPI) — có test
src/lib/rbac.ts     phân quyền theo vai trò
src/lib/data/       repository (hiện là dữ liệu giả; sau thay bằng Prisma/Supabase)
src/app/actions/    server actions (validate bằng zod + kiểm tra quyền)
src/app/(app)/      các màn hình: tổng quan, requests, follow-up, bookings, phiếu điều tour,
                    lịch tour, hoa hồng & KPI, cài đặt
src/components/ui/  shadcn/ui
```
