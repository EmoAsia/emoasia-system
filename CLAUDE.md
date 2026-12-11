# CLAUDE.md — hướng dẫn cho Claude Code trong repo này

Webapp nội bộ EmoAsia Travel (thay bộ Google Sheets): request → báo giá → booking → điều hành → tài chính, kèm nhân sự.
Người dùng là developer, trao đổi bằng **tiếng Việt** (thuật ngữ kỹ thuật tiếng Anh vẫn được).
Thiết kế & quyết định (D1–D18…): [`docs/DESIGN.md`](docs/DESIGN.md). Tài liệu theo mảng: `docs/SETTLEMENT.md`, `INVOICE.md`, `IMPORT.md`, `IMPORT-NCC.md`, `CATALOG.md` (NCC & danh mục thiết kế lại — D22; GĐ1 xong: `/suppliers`, ô chọn NCC ở phiếu điều tour; GĐ2 xong: mã dịch vụ / lựa chọn, `supplier_product` (NCC ưu tiên), giá riêng NCC trong `product_price.supplier_id` — giá chuẩn khi trống, tự điền NCC + giá NCC ở điều tour, `src/app/actions/rates.ts`; GĐ3 xong: import / xuất theo mẫu `.xlsx` ở `/catalog/import` — `src/lib/import/catalog-template.ts`, thư viện `exceljs`; §8b: lưới lựa chọn × giá ở trang dịch vụ + tạo nhanh lựa chọn trong báo giá (cờ cần rà) — `src/lib/domain/catalog-grid.ts`, `src/app/actions/catalog-grid.ts`); GĐ4 xong: tuổi nợ NCC ở Trả NCC, mục Cần xử lý ở `/suppliers` + banner Hôm nay, chặn mềm khi trả vào TK chưa xác minh — `src/lib/domain/supplier-alerts.ts`, `HR.md`, `OPS-RELEASE.md`.

> ⚠️ Repo **public**: không ghi tên khách / nhân viên thật, lương, số liệu kinh doanh, secret hay mã project vào file trong repo.

## Cách làm việc (bắt buộc)

- **Hỏi trước khi làm** những gì ngoài yêu cầu (đổi UI, đổi luồng, thêm tính năng). Đề xuất ngắn kèm lựa chọn, chờ người dùng chọn.
- Branch tính năng tạo từ **`develop`** (`feature/…`, `fix/…`, `docs/…`).
- **Làm xong là merge luôn vào `develop`** (người dùng dặn 12/2026): PR branch → `develop` (squash), không cần hỏi lại. Lên production vẫn **chỉ khi người dùng bảo**. Quy trình:
  1. PR branch → `develop` (squash) — migration (nếu có) phải chạy lên Supabase trước khi merge.
  2. Khi được bảo lên production: PR `develop` → `main` (merge commit) — Vercel tự deploy production; chờ status Vercel = success.
  3. Đồng bộ lại: PR `main` → `develop` (merge commit).
  - **Không dùng nhánh `staging` nữa** (không merge vào đó).
- PR / merge qua `gh api` (REST): `repos/EmoAsia/emoasia-system/pulls`, `PUT …/pulls/<n>/merge`. Merge đôi khi trả 405 "Base branch was modified" → đợi vài giây rồi thử lại.
- Không force-push. PR vào `develop` tạo khi làm xong; PR lên `main` chỉ khi được yêu cầu.
- Commit / PR kết thúc bằng dòng attribution theo hướng dẫn của phiên.

## Migration database (quan trọng)

- **Production hiện chỉ là môi trường thử, chưa đưa vào dùng thật** (người dùng xác nhận 12/2026): dữ liệu trên production có thể xoá / làm lại bất cứ lúc nào, không cần giữ tương thích với dữ liệu cũ khi thiết kế lại. Vẫn nói rõ sẽ xoá gì trước khi chạy. Khi đưa vào dùng thật, người dùng sẽ báo để bỏ dòng này.
- Migration là file SQL trong `db/NNNN_ten.sql` (đánh số tăng dần), chạy tự động khi app local khởi động (PGlite).
- **Bản preview trên Vercel dùng chung database production** → migration phải **chạy lên Supabase trước rồi mới merge** (dùng Supabase MCP `apply_migration`, project tên *emoasia-system* — tra bằng `list_projects`). Kiểm tra lại sau khi chạy.
- Chỉ thay đổi dạng cộng thêm (thêm cột / bảng / constraint), tránh xoá dữ liệu. Thay đổi dữ liệu hàng loạt trên production: đếm trước, xin xác nhận, ghi `audit_log` để hoàn tác được.

## Bảo mật & dữ liệu

- Không in / commit secret (`DATABASE_URL`, `GOOGLE_CLIENT_SECRET`, `CRON_SECRET`…) — chỉ nằm trong biến môi trường Vercel. Cần secret thì người dùng nhập qua form bảo mật, không qua chat.
- Không đưa dữ liệu thật (khách, nhân viên, lương, CCCD, hộ chiếu, tài khoản ngân hàng) vào repo hay môi trường làm việc; file tạm phải xoá sau khi dùng. Không import thông tin cá nhân của guide (CCCD / ngày sinh / địa chỉ / ngân hàng).
- Truy vấn production: chỉ đếm / tổng hợp khi cần, không dump dữ liệu.
- Không tạo phiên đăng nhập giả vào production. Quản trị có tính năng "Đăng nhập thay" (có nhật ký) — đó là cách duy nhất.
- "Reset dữ liệu mẫu" chỉ chạy khi không có `DATABASE_URL` hoặc `DEMO_SEED=1`; production đặt `DEMO_SEED=0`.

## Chạy & kiểm tra

```bash
npm install
DATABASE_URL= npx next dev -p 3100   # local: Postgres nhúng (PGlite) + dữ liệu mẫu, đăng nhập nhanh "Admin EmoAsia"
npm test                             # vitest
npm run typecheck
```

- Dữ liệu mẫu (`src/lib/data/seed.ts`): booking mẫu chính "Ms. Emma Carter" đi trọn quy trình (đứng đầu danh sách) + nhiều case ở `seed-cases.ts` (người dùng mỗi vai trò — `seed-users.ts`, request mọi trạng thái, booking mọi chặng: chưa cọc / sắp đi / đang đi / kết thúc còn nợ / huỷ / import cũ, tiền USD-VND, trả NCC gộp, rải 6 tháng); ngày tương đối so với hôm nay. Test: `tests/seed.test.ts`.
- **Chữ trên giao diện**: chỉ giữ thông tin thật (số liệu, trạng thái, cảnh báo, câu báo hậu quả trước khi xác nhận). Câu giải thích cách hoạt động đặt trong ⓘ `InfoTip` (`src/components/info-tip.tsx`) — có sẵn prop `info` ở `PageHeader`, `Field`, `StatCard`, `ActionDialog`, `Fld` (màn báo giá); mô tả thẻ đặt `<InfoTip>` trong `CardTitle`. Không thêm `CardDescription` / `hint` dài.
- Kiểm tra giao diện bằng Playwright (`require('playwright')`, đã cài sẵn; chạy với `NODE_PATH=$(npm root -g)`), chụp ở 1440px và 390px; trước khi báo xong nên quét: lỗi JS, link hỏng, tràn ngang, nút / ô nhập thiếu nhãn.
- CI GitHub Actions chỉ chạy typecheck + test; deploy do Vercel Git integration (`main` → production, branch khác → preview có SSO).

## Kiến trúc ngắn

- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui; Postgres (Supabase, schema `app`), SQL thuần qua `src/lib/data/sql.ts` (pg trên Supabase / PGlite local).
- Đọc dữ liệu: `db()` trong `src/lib/data/repo.ts` (cache theo request). Ghi: `insertRow` / `insertMany` / `updateRow` / `nullify` trong `src/lib/data/rows.ts` (mảng cho cột jsonb phải `JSON.stringify`). Cột timestamptz đọc ra dùng `to_char` để thành chuỗi.
- Phân quyền: `src/lib/rbac.ts` (ma trận vai trò ADMIN, MANAGER, SALES_MANAGER, OPS_MANAGER — ngang cấp Sales Manager, nhánh điều hành (xem + điều hành mọi booking, xem request không sửa), SALES, OPERATOR — nhãn "Ops", xem mọi booking nhưng chỉ điều hành (sửa) booking mình phụ trách (`opsOwnerId`, `canOperateBooking`; `ops.edit_all` cho Ops Manager / Quản lý / Quản trị), MARKETING, ACCOUNTANT, USER — mặc định, không quyền nghiệp vụ; `can()`). **Role = quyền** (code & chức năng: `can()`, các helper `canX`); **Team = ai thuộc ban nào** (`app_user.teams`): dropdown chọn sales / điều hành, danh sách theo ban (báo cáo hoa hồng, "theo sales"), người nhận tin — không cấp quyền. Dropdown dùng `isSalesTeam` / `isOpsTeam` = team **và** vai trò làm được việc đó; server kiểm tra lại khi gán. Mọi kiểm tra quyền ở server.
- **Cài đặt chia 2 nhóm**: *Quản trị* (`/admin/*`, chỉ Quản trị — `isAdmin`): Người dùng & phân quyền, Tính năng (feature flag), Tích hợp, Import dữ liệu (request · follow-up · booking · tiền khách · chi phí theo mẫu `.xlsx`, sửa theo code, không xoá; chuyển sheet cũ sang mẫu — [`docs/IMPORT.md`](docs/IMPORT.md), `src/lib/import/trip-template.ts`); *Quản lý › Thông số kinh doanh* (`/settings`, Quản trị + Quản lý — `canManageBusinessSettings`), chia tab: Giá & báo giá (+ quy tắc chọn xe) · Công ty & invoice · Danh mục chọn (nguồn request, phương thức thanh toán). Bậc thưởng KPI sửa ở *Hoa hồng & KPI* (cùng quyền). *Mẫu nội dung* (`/templates`): tab Tin nhắn + Đoạn chương trình (thư viện content block). Menu Quản lý: Tài chính · Hoa hồng & KPI · Danh mục & giá · Mẫu nội dung · Thông số kinh doanh. Trang danh sách dùng `DataTable` (`src/components/data-table.tsx`): `period` (lọc Hôm nay / 7 ngày / tháng / tuỳ chọn theo cột ngày — `src/lib/domain/period.ts`), `quickFilters` + `summary(rows, ctl)` với ô số bấm để lọc `SumCard` / hàng đếm `PeriodCountsBar` (`src/components/summary-cards.tsx`); tab nhóm `ListTabs` (`src/components/list-tabs.tsx`). Link từ trang khác vào danh sách lọc sẵn: `?quick=<key>&per=<PeriodKey>&pf=<field>&f.<cột>=<giá trị>` (DataTable đọc rồi xoá khỏi URL; tháng: `monthPeriodKey`). Trang Tổng quan (`/overview`) số tháng + so tháng trước + phễu request: `src/lib/domain/overview.ts`; trang Hôm nay của quản lý có dải số tháng dẫn sang đó. Trang có tab dùng `UrlTabs` (`src/components/url-tabs.tsx`) + `pickTab` (`src/lib/tabs.ts`) để nhớ tab trên `?tab=`.
- Domain thuần + test: `src/lib/domain/*` (tài chính, hoa hồng, báo giá, invoice…), test trong `tests/`.
- Feature flag trong `app.setting.value.features`: `quotes` (báo giá & chương trình), `chatReply` (gửi tin trả lời khách qua Pancake từ app), `mcp` (kết nối AI qua MCP), `finance` (module Tài chính: thu chi, quỹ, báo cáo) — mặc định tắt, bật / tắt ở **Quản trị › Tính năng** (chỉ Quản trị).
- **Request và booking tách trang** (D18): request `/requests/<id>` là hồ sơ lead (+ `/quotes`, `/follow-up`, `/chat`, `/docs`), vẫn mở / sửa được sau khi chốt; booking `/bookings/<id>` chỉ có nghiệp vụ sau chốt, gom nhóm: Tổng quan (nguồn gốc + tài liệu) · Chương trình `/quotes` (bản chốt + bản sửa sau chốt) · Khách & phòng (`/travellers`, `/rooming`) · Điều hành (`/services`, `/ops`) · Tài chính (`/payments`, soạn invoice ở `/invoices/<id>`) · Chat. Nhật ký tách riêng. Phối hợp sales ↔ điều hành (ai sửa gì sau khi gửi, ai được báo): DESIGN.md D20, helper `src/lib/data/trip-notify.ts`. Dựng link bằng `requestUrl` (nơi đang làm việc) / `leadUrl` (hồ sơ request) / `bookingUrl` / `quoteUrl` / `leadQuoteUrl`, thanh mục `requestNavItems` / `bookingNavItems` (`src/lib/trip-nav.ts`); trang dùng chung `src/app/(app)/_trip/trip-view.tsx` (`scope` request | booking); thanh chuyến đi `src/components/trip-bar.tsx`. Không còn `/trips`.
- Bí mật lưu trong DB (token tích hợp) mã hoá bằng `src/lib/crypto.ts` (AES-256-GCM, khoá `APP_ENCRYPTION_KEY` chỉ ở Production). Webhook ngoài nằm dưới `/api/integrations/*` (không qua middleware đăng nhập).
- **Kết nối AI (MCP)** ([`docs/MCP.md`](docs/MCP.md)): `POST /api/mcp` (stateless) cho Claude / ChatGPT — AI làm thay người sở hữu token, đúng quyền người đó trong app; Quản trị chỉ đặt Đọc / Ghi theo vai trò (Quản trị › Tính năng, `settings.mcpAccess`, `src/lib/mcp/access.ts`); tool ghi: tạo request, ghi follow-up, ghi chú nội bộ (`src/lib/data/trip-writes.ts`) + **cầu nối action** `list_actions` / `run_action` chạy đúng server action của giao diện dưới tên người dùng (`actAs` trong `session.ts`; danh mục `src/lib/mcp/action-specs.ts` — không có quản trị hệ thống, tiền, xoá / huỷ, nhân sự), xác thực bằng **OAuth** (connector tùy chỉnh của Claude / ChatGPT: đăng ký client động, trang cho phép `/oauth/authorize`, `/api/oauth/token`, `.well-known/*` — `src/lib/auth/oauth.ts`; ai có vai trò được Đọc tự kết nối) hoặc token cá nhân `emo_…` (`app.api_token`; Quản trị cấp, người dùng tự nhận — token hiện 1 lần cho người nhận, Quản trị không thấy); thu hồi ở `/ai-connect`; tool là hàm thuần trong `src/lib/mcp/tools.ts`, lọc quyền như giao diện, không trả email / SĐT / hộ chiếu khách; mỗi lần gọi ghi `audit_log` (`entity = 'mcp'`).
- Link công khai (không cần đăng nhập): `/p/<token>` chương trình, `/i/<token>` invoice, `/s/<token>` NCC xác nhận, `/v/<token>` voucher, `/g/<token>` phiếu guide.
- Báo giá có 2 cách tính giá (`quote.pricing_mode`): từ danh mục hoặc **giá tay** (bảng giá sales tự nhập, `src/lib/domain/quote-price.ts`); chương trình gửi khách dùng chung một bảng giá; giá theo nhiều cỡ nhóm (`quote.pax_tiers`, `quote-tiers.ts`, snapshot lúc lưu) — xem DESIGN.md "Ghi chú D2b". Màn soạn: bản nháp tự lưu (`saveQuote(…, { quiet: true })`, không làm mới trang); "Gửi khách" = kiểm tra (`src/lib/domain/quote-check.ts`) → khoá + tạo link → soạn tin có `{{program_link}}` (`quotes/[id]/quote-send.tsx`); bản đã gửi hiện dạng xem gọn. Từ danh mục có 2 cách xem: Theo ngày / **Bảng tick** như sheet (chương trình từng ngày soạn ngay dưới bảng), số lượng tự tính (số xe, loại xe, guide, nước, tips…) ở `quote-auto.ts` — DESIGN.md "Ghi chú D2c". **Tour mẫu** (`/tours`, entity `tour_product`, `src/lib/domain/tour.ts`, `src/lib/data/tours.ts`): request chọn ở ô Ref package, báo giá đầu chép từ tour, "Chèn từ tour" lấy ngày bất kỳ của tour bất kỳ vào báo giá / tour khác — DESIGN.md D21. **Điểm đến**: danh mục thành phố `app.city`, sản phẩm gắn `city_ids`, mỗi ngày chọn `city_id` (nơi nghỉ đêm) và lọc dịch vụ theo thành phố — `src/lib/domain/city.ts`, DESIGN.md "Ghi chú điểm đến".
- **Invoice & thanh toán** ([`docs/INVOICE.md`](docs/INVOICE.md)): nhiều invoice / booking (USD / VND), đợt thanh toán trong invoice (tự tính, theo ngày đến) thay bảng `payment_due` cũ; lịch thu cho Hôm nay / công nợ sinh từ đó (`invoiceDues`). Tiền khách gán invoice qua `payment.invoice_id`.
- **Tài chính** (12/2026): module Kế toán cũ (cờ `settlement` — quyết toán, sổ quỹ, khoá sổ, MISA, P&L) **đã gỡ khỏi code và DB** (`db/0135` xoá bảng `payment`, `supplier_payment`, `fin_entry`, `fin_statement`, `fin_period`, `guide_ledger`, `sales_invoice`, `booking_budget`, `booking_adjustment` + cột `booking.settlement_*`; còn giữ `fin_account`, `fin_category` cho module mới). Module Tài chính mới ([`docs/ACCOUNTING-BASIC.md`](docs/ACCOUNTING-BASIC.md) mục "Đã làm"): mọi khoản tiền trong **một bảng `fin_txn`** (tiền khách, trả NCC, chi / thu công ty, chuyển quỹ, tạm ứng guide) — ghi qua `recordTxn` / huỷ qua `voidTxns` (`src/lib/data/fin-txn.ts`), `d.payments` / `d.supplierPayments` là dữ liệu suy ra từ `fin_txn`; quỹ có số dư đầu kỳ; màn `/finance/*` (Tổng quan · Thu chi · Công nợ · Lãi tour · Báo cáo tháng · Chờ chốt · Quỹ & danh mục); **Chốt tour** = `opsStatus COMPLETED` + `booking.close_snapshot` (`canCloseTour` / `canReopenTour`). Cờ `finance` (Quản trị › Tính năng): tắt thì chỉ còn tab Tổng quan và không có ô chọn quỹ.
- **Khách hàng** (`app.customer`) giữ tên / SĐT / email / **quốc tịch** (request không ghi quốc tịch nữa; booking vẫn có bản riêng). Form tạo request / booking / lead từ chat có ô chọn khách `CustomerPicker` (`src/components/customer-picker.tsx`, tìm qua `findCustomers`): chọn khách → cập nhật hồ sơ theo ô đã sửa; không chọn → tự ghép theo SĐT / email (`resolveCustomer` trong `src/lib/data/customers.ts`). Đổi khách của request: `changeRequestCustomer` (có thể xoá hồ sơ cũ không còn chuyến, ghi `audit_log`).
- Request ↔ booking là 2 bảng nối 1-1 (`request.booking_id` / `booking.request_id`); booking cũ import có thể không có request.

## Việc còn chờ người dùng quyết (cập nhật khi xong)

- OnePay (link thanh toán, duyệt trước, IPN tự ghi tiền) + MISA meInvoice (chỉ tạo nháp) — cần sandbox + quy tắc (thời điểm tạo nháp, VAT, USD/VND, mẫu / ký hiệu, người duyệt, hạn link, ai chịu phí).
- **Pancake**: GĐ1–3 xong — `/leads` (tạo lead + gán sales, gắn request, bỏ qua; Sales thấy / xử lý hội thoại Pancake gán cho mình — `chatLeadScope`), mục Chat trong request / booking (điều hành chỉ xem, tải lịch sử; gắn / gỡ / chuyển chat, dán link Pancake, chọn chat khi tạo request — sales phụ trách làm được), trả lời qua Pancake API (chỉ sales / quản lý, mẫu tin, cảnh báo 24h) — [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md). Có thể làm thêm: gửi ảnh, private reply, báo sales khi khách nhắn thêm.
- Email tóm tắt mỗi sáng — cần chọn dịch vụ email + tên miền gửi.
- Đóng thêm request không hoạt động theo ngưỡng 60 ngày (đã đóng theo 90 ngày, có `audit_log` action `bulk_lost` để hoàn tác).
- Chặn cứng "Reset dữ liệu mẫu" khi trỏ vào database production.
- Câu ghi chú cho ô team Ops trong form người dùng.
- Database riêng cho preview (hiện dùng chung production).
- Điền thông tin công ty + thông tin chuyển khoản ở Quản lý › Thông số kinh doanh (người dùng tự làm).
