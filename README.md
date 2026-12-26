# EmoAsia System

Webapp nội bộ thay cho bộ Google Sheets (Manage Requests, Manage Bookings, sales_x, Tour Operation) của EmoAsia Travel.
Thiết kế & các quyết định: [`docs/DESIGN.md`](docs/DESIGN.md).

## Trạng thái

- **Production:** https://emoasia-system.vercel.app (Vercel, vùng Singapore) — tự deploy khi merge vào `main`.
- **Preview:** mỗi Pull Request có link xem thử riêng (cần đăng nhập Vercel).
- **Database:** Supabase Postgres (Singapore), schema `app`, migration trong [`db/`](db/README.md).
- **Đăng nhập:** Google Workspace (cần `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) và email + mật khẩu. Quản trị tạo người dùng và đặt mật khẩu tạm trong **Cài đặt** (người dùng phải đổi ở lần đầu). Sai 5 lần → khoá 15 phút. Chọn nhanh vai trò (demo) chỉ bật khi `DEMO_LOGIN=1` hoặc chạy local.
- **Dữ liệu:** dữ liệu mẫu (tên giả) tự nạp khi DB trống (`DEMO_SEED=1`): chỉ 1 tài khoản Quản trị (kiêm Sales + Ops) và 1 chuyến đi mẫu đi trọn quy trình (request → báo giá RV1/RV2 có lịch trình → khách xác nhận → booking → cọc + invoice → gửi điều hành → dịch vụ NCC, guide/tài xế, đoàn + phòng, ghi chú, thông báo), kèm danh mục & giá, quỹ, guide/tài xế mẫu. Quản trị có nút "Reset dữ liệu mẫu".

## Biến môi trường (Vercel)

| Biến | Ý nghĩa |
|---|---|
| `DATABASE_URL` | Postgres (Supabase pooler, role `emo_app`) |
| `DATABASE_CA` | Chứng chỉ gốc (PEM) tải ở Supabase › Database › SSL Configuration: app kiểm đúng máy chủ Supabase. Chưa đặt thì kết nối vẫn mã hoá nhưng không kiểm; đặt sai thì app không vào được database, thử ở Preview trước |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client (Google Cloud Console). Redirect URI: `https://<domain>/api/auth/google/callback` |
| `GOOGLE_HOSTED_DOMAIN` | (tuỳ chọn) `emoasiatravel.com` — gợi ý chọn tài khoản Workspace |
| `DEMO_SEED` | `1` = nạp dữ liệu mẫu khi DB trống, cho phép "Reset dữ liệu mẫu" |
| `CRON_SECRET` | Khoá để Vercel Cron gọi `/api/cron/daily` (tự chuyển booking sang Done sau tour). Chỉ đặt trên Vercel |
| `APP_ENCRYPTION_KEY` | Khoá mã hoá bí mật lưu trong DB (token Pancake…), 32 byte base64. **Chỉ đặt ở Production** — xem [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md) |
| `DEMO_LOGIN` | `1` = hiện nút chọn nhanh vai trò (chỉ dùng khi demo; Production luôn tắt) |

## Quy trình làm việc

1. Làm trên branch riêng tạo từ `develop` → Pull Request vào `develop`.
2. GitHub Actions chạy typecheck + test; Vercel tạo bản preview.
3. Lên production: Pull Request `develop` → `main` → Vercel deploy production; sau đó đồng bộ `main` → `develop`.
4. Migration (`db/`) chạy lên Supabase **trước** khi merge (preview dùng chung database production).

Hướng dẫn chi tiết cho Claude Code: [`CLAUDE.md`](CLAUDE.md).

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
