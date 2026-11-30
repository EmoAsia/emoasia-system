# EmoAsia System

Webapp nội bộ thay cho bộ Google Sheets (Manage Requests, Manage Bookings, sales_x, Tour Operation) của EmoAsia Travel.
Thiết kế & các quyết định: [`docs/DESIGN.md`](docs/DESIGN.md).

## Trạng thái

- **Production:** https://emoasia-system.vercel.app (Vercel, vùng Singapore) — tự deploy khi merge vào `main`.
- **Preview:** mỗi Pull Request có link xem thử riêng (cần đăng nhập Vercel).
- **Database:** Supabase Postgres (Singapore), schema `app`, migration trong [`db/`](db/README.md).
- **Đăng nhập:** đang là bản demo (chọn vai trò; mật khẩu demo `demo1234`). Đăng nhập thật (Google Workspace + mật khẩu) ở giai đoạn tiếp theo — **chưa đưa dữ liệu thật lên** trước khi xong phần này.
- **Dữ liệu:** dữ liệu mẫu (tên giả) tự nạp khi DB trống (`DEMO_SEED=1`); Quản trị có nút "Reset dữ liệu mẫu".

## Quy trình làm việc

1. Làm trên branch riêng → mở Pull Request vào `main`.
2. GitHub Actions chạy typecheck + test; Vercel tạo bản preview.
3. Merge vào `main` → Vercel deploy production.

## Chạy

```bash
npm install
npm run dev        # http://localhost:3000 — không có DATABASE_URL thì chạy Postgres nhúng (PGlite) với dữ liệu mẫu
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
