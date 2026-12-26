# Kế hoạch UX — rail icon, panel, thao tác tại chỗ

Trạng thái: **đang làm** (12/2026) — xem mục *Tiến độ* cuối file. Cờ `uxShell` đã gỡ (12/2026): giao diện mới là giao diện duy nhất, sidebar cũ đã xoá. Mockup: [`docs/mockups/topnav/`](mockups/topnav/)
— `menu-options.html` (các cách bố trí menu — đã chốt B4: rail dọc, mỗi trang một icon, rê chuột chỉ hiện chữ), `index.html` (nav ngang + panel, bản đầu), `ideas.html` (7 ý tưởng panel), `quick-actions.html` (popup thao tác nhanh),
`ux-audit.html` (rà soát: 23 điểm phải đổi trang + 8 mẫu thay thế).

Mục tiêu: người dùng làm việc nhỏ **không phải rời trang đang đứng**; thông tin cần để quyết định luôn ở trong tầm mắt.

## Nguyên tắc

1. Việc nhỏ (≤ 6 ô nhập) làm trong popup / ngăn bên, không chuyển trang.
2. Xem trước rồi mới mở: thẻ di chuột; bấm dòng mở thẳng trang chi tiết (ngăn xem nhanh đã gỡ 12/2026).
3. Sửa tại chỗ từng giá trị thay hộp thoại "Sửa" dài.
4. Một form, nhiều lối vào: cùng một component mở từ trang, dòng (⋯), thông báo, nút +, ⌘K.
5. Xong việc → đưa sẵn việc tiếp; việc đảo ngược được → làm ngay + Hoàn tác.
6. Quyền vẫn kiểm tra ở server như hiện nay; UI chỉ hiện thao tác người dùng làm được.

## Vị trí panel (đã chốt 12/2026)

| Loại màn | Panel | Nội dung |
|---|---|---|
| Trang chi tiết: booking, request, phiếu điều tour | **Phải**, đóng / mở (làm lại 12/2026) | Bản 340px trước đó đã gỡ vì chiếm chiều ngang và lặp thông tin; bản mới đóng thành thanh icon, mặc định đóng dưới 1720px. Booking: Việc cần làm · Hoạt động · Khách & lưu ý (+ NCC · Giấy tờ · Guide ở Phiếu điều tour); request: Hoạt động · Khách & nhu cầu. Mockup: `docs/mockups/booking-panel` |
| Danh sách để chọn rồi xem | Bên trái | Báo giá: danh mục dịch vụ · Pancake Leads: hội thoại · Thu chi: hàng chờ |
| Bảng danh sách (Bookings, Requests, Khách hàng…) | **Không có** | Bảng dùng hết chiều ngang; bấm dòng → mở trang chi tiết |
| Ngăn tạm (thông báo, soạn invoice) | Trượt từ phải | Đè lên nội dung, đóng là xong |

- Header trang chi tiết giữ như hiện nay (tên khách + trạng thái; dòng phụ: số booking · code · ngày · khách · ghi chú ngắn · link request gốc); panel không lặp lại các thông tin này.
- Panel phải thu gọn được thành thanh icon 44px, nhớ trạng thái theo người dùng + loại trang; màn Pricing (bảng tick) mặc định thu gọn.
- Đổi sang booking / request khác: ⌘K hoặc ↑ ↓, giữ mục đang xem (không dùng panel làm danh sách).

## Quy ước bảng (cột thao tác)

- **Cột cuối = nút ⋯** mở menu thao tác của dòng (cùng menu khi bấm chuột phải lên dòng). Đã có kiểu này ở phiếu điều tour (`ops/row-menu.tsx`) và Dịch vụ của booking; đưa thành prop `rowActions` của `DataTable` cho mọi danh sách.
- Nút ⋯ **luôn hiện** (mờ, đậm lên khi rê chuột) — không ẩn tới khi hover vì điện thoại / máy tính bảng không có hover.
- Bảng cuộn ngang: cột ⋯ **dính bên phải**; cột đầu (mã / tên) dính bên trái.
- Bấm dòng = mở trang chi tiết (Ctrl / Cmd bấm: tab mới); bấm ⋯ mở menu thao tác của dòng.
- Dòng có **1 việc chính hay làm** (vd. Thu chi: *Xác nhận*; Trả NCC: *Đề nghị TT*) → nút chữ hiện sẵn ngay trước ⋯; các việc còn lại trong ⋯.
- Người dùng không có thao tác nào trên bảng → **không có cột ⋯** (không để menu rỗng); trong menu chỉ hiện việc người đó làm được.
- Không dùng ⋯ cho bảng nhập liệu (bảng tick báo giá, danh sách khách, rooming): ở đó giữ nút ✕ xoá dòng / sửa tại ô.
- Cột đầu là ô tick khi bảng có thao tác hàng loạt (2.10).
- Menu ⋯ sắp xếp: việc hay làm trước → việc đổi trạng thái / gán người → *Mở trang đầy đủ* → việc nguy hiểm (huỷ, xoá) cuối, chữ đỏ, có bước xác nhận.

## Cách triển khai

- Tất cả sau **feature flag `uxShell`** (Quản trị › Tính năng, mặc định tắt) — bật dần để thử, tắt là về giao diện cũ.
- Mỗi việc dưới đây = 1 branch `feature/ux-…` từ `main` → PR riêng (nhỏ, dễ review). Thứ tự theo cột "Cần trước".
- Không đổi luồng nghiệp vụ / dữ liệu trừ chỗ ghi **Migration**.
- Mỗi PR: typecheck + test, Playwright 1440px / 390px, quét lỗi JS / tràn ngang / nút thiếu nhãn.

## GĐ0 — Nền tảng (không đổi gì người dùng thấy khi cờ tắt)

| # | Việc | Phạm vi / file chính | Cần trước | Cỡ |
|---|---|---|---|---|
| 0.1 | Cờ `uxShell` | `src/lib/features.ts`, `/admin/features` | — | S |
| 0.2 | Ngăn bên dùng chung `SidePanel` (mặc định bên phải; bên trái cho danh sách để chọn; thu gọn, nhớ trạng thái) + trạng thái trên URL (`?peek=booking:<id>`) để Back / chia sẻ link được | `src/components/side-panel.tsx` (dựa `ui/sheet`) | 0.1 | M |
| 0.3 | Toast có **Hoàn tác** (`undoable(action, undo)`) | `src/lib/undo.ts`, `ui/sonner` | — | S |
| 0.4 | Ô chọn đối tượng `EntityPicker` (booking / request / NCC) có danh sách mặc định theo việc (đến hạn thu, follow-up đến hạn, NCC còn nợ) — tách từ bước chọn booking ở Thu chi | `src/components/entity-picker.tsx`, `src/app/(app)/cash/cash-client.tsx`, action `pickList` | — | M |

## GĐ1 — Ưu tiên cao

| # | Việc | Phạm vi / file chính | Cần trước | Cỡ |
|---|---|---|---|---|
| 1.0 | **Tách Ghi chú và Nhật ký** trong khung Hoạt động (người dùng báo: log quá nhiều, không thấy ghi chú). Tab **Ghi chú** (mặc định): chỉ chữ người viết — ghi chú nội bộ, nhật ký điều hành gõ tay, nội dung follow-up; ô soạn + @; badge chưa đọc. Thông tin quan trọng **giữ ở header như hiện nay** (dòng dưới tên khách: số booking · code · ngày · khách · ghi chú ngắn). Tab **Nhật ký**: việc hệ thống tự ghi (audit, tiền, báo giá, tin đã gửi khách, tài liệu), nhóm theo ngày, gộp thay đổi liên tiếp của cùng người trong 30 phút, lọc theo loại. **Không cần cờ** — làm được ngay trên giao diện hiện tại. | `src/app/(app)/_trip/activity.tsx` (tách `evs` thành 2 danh sách), `ActivityFilter` | — | S–M |
| 1.1 | **Menu: rail dọc + thanh ngang mỏng — ĐÃ CHỐT B4** (12/2026; mockup `menu-options.html` B4, ⚙ / avatar theo B3). **Thanh ngang 48px**: logo góc trái · ô tìm kiếm rộng ở giữa (⌘K) + nút **Tạo** · chuông · ⚙ · avatar; breadcrumb nằm trong trang. **Rail 56px — cùng một danh sách khi thu gọn và mở rộng**: mỗi trang 1 icon theo đúng thứ tự (Dashboard · Bán hàng · Điều hành · Kế toán · Danh mục · Báo cáo), tên nhóm thu thành vạch ngăn cùng chiều cao; bấm icon = vào thẳng trang. **Rê chuột** (~200ms) chỉ **giãn ngang** 56 → 240px đè lên nội dung: icon đứng yên, chữ hiện dần bên phải, vạch thành tên nhóm — không dòng nào đổi chỗ; rời ~300ms / Esc thu lại. Không có Ghim / Gần đây trong rail (hồ sơ gần đây tìm ở ⌘K). Số đếm chỉ việc chờ mình, gắn trên icon. **⚙**: Thông số kinh doanh, Quản trị, Nhân sự (theo quyền); **Avatar**: ngày phép, xin nghỉ, Kết nối AI, phím tắt, đăng xuất. Phím `[` mở / đóng, `?` phím tắt. **Không có chế độ giữ mở**: menu luôn là rail 56px. Chỉ hiện trang người dùng có quyền (Sales ~10 dòng; Quản trị ~20 dòng — dòng 32px). Mobile: thanh tab dưới + Menu. Giữ chế độ `releaseMenu` | `src/app/(app)/layout.tsx` (`navFor` → nhóm mới + icon từng trang), `src/components/app-rail.tsx`, `top-bar.tsx`, `user-menu.tsx` mới (dựa `ui/sidebar` collapsible="icon") | 0.1 | L |
| 1.2 | **Ngăn thông báo** thay link `/notifications`: nhóm theo booking / request, tab Cần làm · Tất cả · @Tôi, nút làm luôn theo loại (trả lời @, NCC đã xác nhận → Đã đặt, duyệt nghỉ phép), Đọc hết; trang `/notifications` giữ làm "Xem tất cả" | `notification-bell.tsx`, `src/lib/data/notifications.ts`, `notifications/page.tsx` | 0.2 | M |
| 1.3 | **Thao tác nhanh toàn cục**: nút + trên header, nhóm "Thao tác" trong ⌘K (gõ "ghi tiền emma"), menu ⋯ cuối dòng của mọi `DataTable`. Popup: Ghi tiền khách về (dùng lại `AddPaymentDialog`), Ghi follow-up, Ghi chú nội bộ (@), Request mới, Đề nghị TT NCC, Gửi tin khách, Xin nghỉ phép | `command-palette.tsx`, `data-table.tsx` (prop `rowActions`), `booking-actions.tsx`, `follow-up-form.tsx`, `internal-notes-client.tsx`, `requests/new-request-dialog.tsx`, `operations/payables/payables-client.tsx`, `hr/hr-client.tsx` | 0.4, 1.1 | L |
| 1.4 | **Xem nhanh dòng**: bấm dòng ở danh sách mở ngăn (Cần làm · thuộc tính sửa được · hoạt động gần đây), ↑ ↓ đổi dòng, Enter / "Mở trang đầy đủ" mới chuyển trang; bảng + bộ lọc giữ nguyên | `data-table.tsx` (prop `rowPeek` bên cạnh `rowHref`), `src/components/peek/booking-peek.tsx`, `request-peek.tsx`, action tải tóm tắt | 0.2 | L |
| 1.5 | **Panel thuộc tính bên phải ở trang booking / request** (ý tưởng A): trạng thái, người phụ trách, ngày đi, khách, tiền, bước tiếp — sửa tại chỗ; đổi trạng thái có câu báo hậu quả trong panel (ý tưởng B); tab phụ Ghi chú · Nhật ký · Chat (xem 1.0); giữ header hiện tại (tên khách + trạng thái, dòng phụ số booking · code · ngày · khách · ghi chú ngắn); panel không lặp lại thông tin của header | `bookings/[id]/booking-shell.tsx`, `booking-actions.tsx` (tách `BookingStatusDialog`, sửa sales / ops), `requests/[id]/…`, `components/trip-bar.tsx` | 0.2, 1.1 | L |
| 1.6 | **Chat là tab của panel phải** ở mọi mục của request / booking; panel thu gọn thì thành khung chat nổi góc dưới; báo tin mới — thay việc phải sang mục Chat | `chat-thread.tsx`, `booking-shell.tsx`, layout request | 1.5 | M |
| 1.7 | **Chế độ xử lý liên tục**: Thu chi › Xác nhận tiền về (phím Y / N / →, tự sang khoản kế, tiến độ x / n); Follow-up đến hạn (ghi + hẹn → sang request kế) | `cash/cash-client.tsx`, `payment-confirm.ts`, `follow-ups/page.tsx` | 0.3 | M |

## GĐ2 — Ưu tiên vừa

| # | Việc | Phạm vi / file chính | Cần trước | Cỡ |
|---|---|---|---|---|
| 2.1 | **Thẻ di chuột** cho mã booking, tên khách, tên NCC (tóm tắt + thao tác: ghi tiền, gửi tin, đề nghị TT, copy SĐT); bấm vẫn mở trang | `src/components/entity-hover.tsx` (`ui/popover`), action tải tóm tắt (cache ngắn) | 1.3 | M |
| 2.2 | **Lịch tour**: bấm ngày của tour → popover (lưu trú, xe, guide, tình trạng đặt) + gán guide tại chỗ | `operations/calendar/page.tsx`, `actions/resources.ts` | 2.1 | M |
| 2.3 | **Pipeline kéo thả** đổi giai đoạn; thả vào Lost hỏi lý do, Chốt mở bước chốt; Hoàn tác | `pipeline/page.tsx` (thêm client component), `actions/requests.ts` (`setRequestStatus`) | 0.3 | M |
| 2.4 | **Invoice soạn trong ngăn lớn** + xem trước bản khách cạnh bên; lưu xong đóng ngăn, không chuyển sang `/invoices/<id>` | `bookings/[id]/invoices/invoice-client.tsx`, `components/invoice-document.tsx` | 0.2 | M |
| 2.5 | **Sau khi chốt**: thay `redirect` sang booking bằng màn "Đã tạo EA26-…" với việc tiếp (tạo invoice cọc, gửi tin xác nhận, gửi điều hành) + Mở booking / Ở lại; "Tạo & ở lại" cho request mới / tour mẫu / dịch vụ | `actions/requests.ts` (`convertToBooking`, `createRequest`), `actions/tours.ts`, `actions/catalog.ts`, `follow-up-form.tsx` (kết quả Chốt) | 0.3 | M |
| 2.6 | **Nhớ bộ lọc + vị trí cuộn** khi quay lại danh sách; lưu bộ lọc thành chip "Bộ lọc ▾" | `data-table.tsx` (localStorage theo người dùng + trang) | — | S |
| 2.7 | **Trạng thái đề nghị thanh toán** hiện trên dòng dịch vụ ở phiếu điều tour / Chi; báo người đề nghị khi Kế toán đã chi / từ chối | `bookings/[id]/ops/*`, `actions/payment-requests.ts`, `notifications.ts` (loại mới) | 1.2 | S |
| 2.8 | **Sửa giá NCC trong popup** ngay ở ô giá của bảng tick báo giá (thêm vào tạo nhanh lựa chọn đã có) | `quotes/[id]/tick-grid.tsx`, `actions/rates.ts` | — | M |
| 2.9 | **Tự lưu nháp** popup / form (mở lại thấy "Tiếp tục nhập dở") | `components/action-dialog.tsx` | — | S |
| 2.10 | **Thao tác hàng loạt** trong panel khi tick nhiều dòng (gán sales / điều hành / nhãn, có câu báo hậu quả) thay `SelectionBar` khi cờ bật | `components/lean.tsx`, `data-table.tsx` | 0.2 | M |

## GĐ3 — Thấp / cần quyết thêm

| # | Việc | Cần người dùng quyết |
|---|---|---|
| 3.1 | **Dán sao kê ngân hàng → tự khớp** khoản tiền về (theo số tiền + mã booking trong nội dung) | Ngân hàng nào, định dạng file / nội dung copy |
| 3.2 | **Thông báo "cần làm" theo hạn** (đợt thu đến hạn, cọc quá hạn, NCC chưa xác nhận trước ngày đi) + "Nhắc lại mai" | Ngưỡng ngày; **Migration**: cột `notification.snooze_until` + loại thông báo mới; cron tạo thông báo |
| 3.3 | So sánh 2 bản báo giá song song | — |
| 3.4 | Hoàn tác thay `confirm()` cho việc đảo ngược được (xoá follow-up, bỏ qua lead, bỏ gán…) | Danh sách việc được hoàn tác |
| 3.5 | Ghim booking lên thanh trên; phím tắt danh sách (J / K / E) | — |
| 3.6 | Bỏ hẳn sidebar + giao diện cũ khi `uxShell` ổn định | ✅ Đã làm 12/2026 (người dùng quyết) |

## Thứ tự PR đề xuất

1. 0.1 → 0.2 → 0.3 → 0.4 (nền, gộp được 1–2 PR)
2. 1.0 Tách Ghi chú / Nhật ký (làm được ngay, không cần cờ)
3. 1.1 Menu rail icon + thanh ngang mỏng
4. 1.2 Ngăn thông báo
5. 1.3 Thao tác nhanh (Ghi tiền trước, các popup khác sau)
6. 1.4 Xem nhanh dòng → 1.5 Panel booking / request → 1.6 Chat nổi
7. 1.7 Xử lý liên tục
8. GĐ2 theo nhu cầu; GĐ3 sau khi có quyết định

Cỡ: S ≈ ½–1 ngày · M ≈ 1–3 ngày · L ≈ 3–5 ngày (ước lượng thô, chưa gồm review / thử).

## Đã có sẵn, dùng lại

- @mention trong ghi chú nội bộ (`notification.kind = 'MENTION'`, `src/lib/data/trip-writes.ts`).
- Bước chọn booking rồi ghi tiền ở Thu chi (`cash-client.tsx` + `AddPaymentDialog`).
- "Tiếp theo" ở Pancake Leads (`leads-inbox.tsx` `goNext`) — mẫu cho chế độ xử lý liên tục.
- `ui/sheet`, `ui/popover`, `ui/command`, `ui/sonner` (shadcn).

## Tiến độ (12/2026)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| 0.1 Cờ `uxShell` | ✅ | Quản trị › Tính năng |
| 0.2 Ngăn / panel dùng chung | ✅ một phần | Ngăn dùng `ui/sheet`; chưa ghi trạng thái lên URL (`side-panel.tsx` đã xoá cùng panel phải) |
| 0.3 Toast Hoàn tác | ⏳ | |
| 0.4 Ô chọn đối tượng | ✅ một phần | Dùng lại bước chọn booking của Thu chi + chọn chuyến đi theo chỉ mục Ctrl K |
| 1.0 Tách Ghi chú / Nhật ký | ✅ | Không cần cờ |
| 1.1 Menu B4 | ✅ | Phím `[` mở / đóng menu dọc, `g` + d/r/b/o/c/t/l/p tới trang. Thiếu: thanh tab dưới trên điện thoại (đang dùng nút ☰ mở ngăn) |
| 1.2 Ngăn thông báo | ✅ | Mở / Trả lời / Đã đọc + nút việc tiếp theo theo loại tin (Ghi follow-up, Chốt booking, Xem Booking form, Chat khách, Invoice). Chưa làm luôn trong ngăn (Đánh dấu đã đặt cần biết dòng dịch vụ — tin chưa lưu) |
| 1.3 Thao tác nhanh | ✅ một phần | Ghi tiền về, Request mới, Follow-up đến hạn, Ghi chú nội bộ, Xin nghỉ phép (link); menu ⋯ cuối dòng `DataTable` (Mở trang · Mở tab mới). Thiếu: Đề nghị TT NCC, Gửi tin |
| 1.4 Xem nhanh dòng | ❌ Đã gỡ | Người dùng quyết (12/2026): ngăn chỉ để xem vài thông tin thì không cần — bấm dòng đi thẳng trang chi tiết; `peek-drawer.tsx` đã xoá |
| 1.5 Panel phải trang booking / request | ✅ Làm lại | `src/components/side-panel.tsx` — thay cột Hoạt động ở Tổng quan và ngăn Hoạt động ở các mục khác (từ 1024px) |
| 1.6 Chat trong panel | ❌ Đã gỡ | Bỏ cùng panel phải; Chat dùng mục Chat của booking |
| 1.7 Xử lý liên tục | ✅ | Thu chi › Tiền về chờ xác nhận; Follow-up đến hạn (nút Tạo / Ctrl K) |
| 2.5 Màn thành công sau chốt | ✅ | Đầu Tổng quan booking mới: Invoice & đợt thu · Danh sách khách · Booking form |
| 2.6 Nhớ bộ lọc + vị trí | ✅ | Nhớ lâu dài: ô lọc, thời gian, cột, sắp xếp (`storageKey`). Chữ tìm, lọc nhanh và bộ lọc đến từ link (Dashboard…) chỉ sống trong lần xem đó; Back / F5 trả lại nguyên danh sách, trang + vị trí cuộn |
| 2.1 Thẻ di chuột | ✅ | `entity-hover.tsx`: một bộ nghe chung, mọi link booking / request / khách / NCC (trừ menu, hộp thoại, link của chính đối tượng dòng bảng); tóm tắt + link việc tiếp + sao chép SĐT NCC; chưa có nút làm luôn (ghi tiền, gửi tin) |
| 2.4 Invoice trong ngăn | ✅ | `invoice-sheet.tsx`: bấm link invoice / Tạo invoice → ngăn lớn (trình soạn + xem trước); lưu / gửi / huỷ tải lại ngăn, xoá thì đóng; bản đã gửi (`?v=`) và Ctrl bấm vẫn mở trang đầy đủ. Lưu xong giữ ngăn mở (để Gửi tiếp); còn thay đổi chưa lưu thì hỏi trước khi đóng |
| 2.7 Trạng thái đề nghị TT | ✅ | Trạng thái trên dòng dịch vụ đã có ở phiếu điều tour + Chi; thêm: Kế toán chi / từ chối thì báo cả người đề nghị (khi họ không phải điều hành phụ trách) |
| 2.2 Lịch tour | ✅ | *(12/2026: chuyển thành Bookings › Calendar, bỏ trang riêng)* Bấm thanh tour → popup lưu trú / xe / guide & tài xế / số dịch vụ đã đặt + Phân công tại chỗ (`calendar/tour-popover.tsx`, `calendarTour`); Ctrl bấm mở phiếu điều tour |
| 2.3 Pipeline kéo thả | ✅ | *(12/2026: chuyển thành Requests › Board, `requests/requests-board.tsx`; booking xem ở Bookings › Board)* `pipeline/board.tsx`: kéo request chưa chốt Lead ↔ Báo giá (Hoàn tác), thả Chốt → hộp thoại chốt booking (`?chot=1`), ô "Không chốt" hỏi lý do (Hoàn tác); thẻ đã thành booking không kéo; điện thoại không kéo được |
| 2.8 Sửa giá danh mục từ báo giá | ✅ | Nút ✎ ở ô Đơn giá bảng tick: *Chỉ báo giá này* hoặc *Lưu vào danh mục* — sửa đúng dòng giá chuẩn đang áp dụng ngày + số khách (`setCatalogCostFromQuote`, ghi `audit_log`); không có dòng giá áp dụng / dòng USD thì báo, không tự tạo |
| 2.9 Tự lưu nháp | ✅ | `ActionDialog`: nháp theo tab (sessionStorage), khoá theo tiêu đề + trang + giá trị ban đầu; bỏ ô ẩn / file / mật khẩu / tài khoản; chưa áp cho form ngoài `ActionDialog` |
| 2.10 Thao tác hàng loạt | ✅ | `DataTable` prop `bulk` (ô tick + thanh Đã chọn): Requests chia sales, Bookings giao điều hành; chạy action từng dòng (kiểm quyền từng dòng), xác nhận kèm hậu quả |
| Gọn đầu bảng (phương án J) | ✅ | Mockup `docs/mockups/topnav/list-toolbar.html`. Cả 2 giao diện: tab lên dòng tiêu đề (`ListTabs` → ô `data-header-tabs` của `PageHeader`, điện thoại giữ trong trang); dòng lọc: tìm · ô lọc · cụm [Lọc thêm \| Bộ lọc] · nút xổ *Cần xử lý* bên phải (`DataTable` prop `todo`, thay hàng chip); dòng 3: Nhóm theo + số dòng / phân trang. Giao diện mới: chọn cột ở tiêu đề cột ⋯; giao diện cũ: icon cột trong cụm lọc |
| 3.6 Bỏ giao diện cũ | ✅ | Gỡ cờ `uxShell`, `app-sidebar.tsx`, `ui/sidebar.tsx`, `shell-context.tsx`, `use-mobile.ts`; mọi nhánh `shell === "b4"` thành mặc định; ô bật / tắt cờ ở Quản trị › Tính năng đã bỏ |
| GĐ3 còn lại | ⏳ | Cần quyết định thêm |

## Khung app: lỗi mạng, số tự cập nhật (12/2026)

- **Gọi server action từ client**: nút bấm dùng `useRun()` (thay `useTransition`), form có state bọc `guard(action)` — `src/components/use-run.ts`. Rớt mạng, hết phiên, app vừa cập nhật, server lỗi → báo tại chỗ, chữ đang nhập còn nguyên; không bắt thì React thay cả trang bằng trang lỗi. `tests/live-db.test.ts` quét code, gọi trần là đỏ. Lưới cuối: `(app)/error.tsx`, `app/error.tsx`, `global-error.tsx`; link công khai hỏng: `app/not-found.tsx` (song ngữ).
- **Hết phiên**: action trả 401 / digest `EMO_SESSION_EXPIRED` cho form tự báo; mở trang thì nhớ địa chỉ (cookie `emo_return`), đăng nhập xong quay lại đúng trang. Phiên tự gia hạn khi còn dùng, tối đa 90 ngày từ lúc đăng nhập.
- **Tự cập nhật**: `GET /api/pulse` (`src/lib/data/shell-counts.ts`) trả số trên chuông / menu, tin mới nhất, bản app đang chạy; `LiveProvider` (`src/components/live.tsx`) hỏi mỗi 30 giây khi tab đang hiện, khi quay lại tab, khi chuyển trang. Trang cần tự làm mới đặt `<AutoRefresh watch="trip:<id>" />` (hoặc `leads`): chỉ tải lại khi thứ đó đổi. App có bản mới thì hiện nút Tải lại, không tự tải lại trang.
- **Ctrl K**: thêm số invoice, nhà cung cấp, tour mẫu, guide & tài xế; chưa gõ gì thì hiện hồ sơ vừa mở.
- **Nội dung báo giá** (`quote_day` / `quote_line` / `quote_block`) không nằm trong `db()`: lấy bằng `quoteParts(ids)` / `withQuotes(d, ids)` cho đúng bản cần xem.

## Lỗi chuyển trang của Next 15.5 (12/2026)

Trang đích đã tải trước thì có lúc React (bản đi kèm Next) mất tín hiệu, lượt chuyển trang chờ mãi: bấm link không ăn, form lưu xong đứng ở "Đang lưu…". Đo bản build local: 20–45% lần bấm đầu sau khi tải trang. `src/components/nav-nudge.tsx` cập nhật vài lần sau mỗi lần bấm để React dựng lại: còn 0/135. Khi nâng lên Next 16: bỏ thành phần này và đo lại (bấm dòng đầu ở /requests, /bookings ngay sau khi tải trang, lặp 40 lần).

**Đã thử nâng Next 16.5.3 + React 19.3.1 trên bản sao (24/12/2026)**, đã bỏ `NavNudge`: treo 0/170 lần. Typecheck, build, toàn bộ test và quét trang (Quản trị 1440px, Sales 390px) đều qua, không phải sửa code; chỉ có cảnh báo đổi tên `middleware` → `proxy`. Chưa thử trên Vercel. Khi nâng: PR riêng, thử preview trước, xong thì gỡ `NavNudge`.
