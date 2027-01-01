# Thiết kế lại giao diện — UX tinh gọn

Trạng thái: **đã làm và lên production** (12/2026, PR #329 — theme Indochine, font Be Vietnam Pro, `src/components/lean.tsx`, 8 màn + trang khách `/p` bố cục A). Mockup HTML tĩnh ở [`docs/mockups/ux/`](mockups/ux/) — mở trực tiếp bằng trình duyệt (dùng `base.css` + `sb.js` chung). Dữ liệu trong mockup là dữ liệu mẫu (seed), một số con số đặt giả định — xem mục "Dữ liệu cần kiểm tra".

## Quyết định đã chốt

| # | Quyết định |
|---|---|
| U1 | Hướng UX: bớt khung / số trùng lặp, **mỗi thông tin một cách hiển thị**, làm việc ngay trên dòng (không phải mở trang), chọn nhiều dòng → thanh nổi 1 hành động. |
| U2 | Gom component về **7 primitive** (bảng dưới). |
| U3 | Trang chương trình gửi khách `/p/<token>`: **bố cục như file chương trình sales gửi trên Drive** ("N-DAY … ADVENTURE AWAITS"; đổi 12/2026, thay bố cục A có cột giá bên phải). Một cột, nền trắng, theo thứ tự: logo · tiêu đề · bảng thông tin đoàn · Brief itinerary · Detailed itinerary (thanh navy "Day 1 \| …" + bữa, ảnh 3 cột, Notes) · Tour prices · Selected accommodations · Inclusion & exclusion · xác nhận (chỉ web) · chính sách · chuẩn bị · chân trang công ty. Màu navy / đỏ của file (`.program-doc`), font **Poppins** như file Drive và bản Word (chữ tiếng Việt có dấu mà Poppins không có thì lấy Be Vietnam Pro), chữ tiếng Anh. |
| U4 | Bảng Tour prices hiện đủ **mọi cỡ nhóm** (`pax_tiers`, dòng "Your group" màu đỏ), vé máy bay, tổng, phụ thu phòng đơn (không cộng vào tổng); dưới bảng là hạn giữ giá, cọc. |
| U6 | Font toàn bộ app + trang khách: **Be Vietnam Pro** (bỏ Inter và Playfair Display); riêng chương trình gửi khách dùng **Poppins** (U3). |
| U5 | Giữ quyết định cũ: booking **không** có dải gợi ý bước tiếp theo. Request: thẻ "Việc tiếp" đã bỏ (12/2026, người dùng yêu cầu) — trang báo giá RVn của request dùng cùng cụm đầu trang + hàng mục như các mục khác (`TripView` prop `content`). |

## Đã chốt sau (12/2026)

- **Sidebar cùng tông nền + có icon** (12/2026): giữ màu Indochine; sidebar không còn khối navy tối mà cùng nền xám xanh với nội dung, icon luôn hiện, mục đang chọn kiểu mặc định của shadcn, khối người dùng có avatar + mũi tên. Token `--inverse*` (navy) cho nền tối của SelectionBar và đầu trang `/p`. Đã thử Than chì cho cả app — người dùng không chọn. Các phương án màu so sánh giữ ở canvas mockup.

- Theme **Indochine**, font **Be Vietnam Pro** cho cả app và trang khách (chương trình gửi khách: Poppins).
- Giao trong 1 PR lớn.

## Còn lại (chưa làm — cần dữ liệu / tính năng mới, hỏi người dùng trước)

- SLA theo giờ ("còn 40 phút") — `request.received_at` chỉ có ngày.
- Cảnh báo "giá tour cũ N ngày" — cần cột riêng.
- "Dùng cho request…" từ tour mẫu; tab "Chương trình gửi khách" trong soạn tour.
- Đổi tình trạng dịch vụ ngay trên Pill ở phiếu điều tour; lọc dịch vụ.
- Trang khách: thời gian di chuyển trên dải route, chip kiểu tour, tóm tắt mục Before you go.
- Hôm nay: phím tắt J/K, ô chọn nhiều việc.

## Chương trình gửi khách: một nguồn cho từng thứ (12/2026)

- **Trạng thái ở phía khách** chỉ tính ở `programStatus` (`src/lib/domain/program-state.ts`), dùng chung cho trang `/p`, bản in và lúc khách bấm: OPEN · RECONFIRM (ngày tour đổi sau khi khách đồng ý) · CONFIRMED (đồng ý, chưa có tiền đã xác nhận) · BOOKED (đã nhận cọc) · REPLACED (có bản mới, kể cả bản của booking) · EXPIRED · CANCELLED · CLOSED. Hạn giữ giá chỉ hiện ở OPEN / EXPIRED.
- **Khách nhắn**: *Request changes*, *Ask for an updated price* (link hết hạn) và lời nhắn lúc xác nhận ghi vào Internal notes (`internal_note.author_id` trống = khách), báo sales (`QUOTE_MESSAGE` / `QUOTE_CONFIRMED`), kéo follow-up về hôm nay, request Không chốt thì mở lại. Tối đa 10 tin / chuyến / 24 giờ.
- **Bao gồm** suy từ dịch vụ ở Tính giá + bữa trong chương trình mỗi lần hiện (`src/lib/domain/included.ts`), không lưu nên không cũ. `quote_block` chỉ giữ đoạn sales tự thêm và dòng tự sinh đã sửa chữ / ẩn (`auto_key`, `auto_text`, `hidden`). Tips, e-visa, bảo hiểm đã tính trong giá thì mục tương ứng ở Không bao gồm tự ẩn. Đoạn tên "Included" viết tay cả danh sách (tour cũ) dùng nguyên, hộp Gửi nhắc nhóm dịch vụ chưa được kể.
- **Tên dịch vụ khách thấy**: `serviceNameEn` (`src/lib/domain/service-name.ts`) lấy Tên tiếng Anh ở danh mục, chưa nhập thì bỏ tiền tố + bỏ dấu; hộp Gửi liệt kê dịch vụ chưa có tên tiếng Anh.
- **Nơi nghỉ của ngày cuối** chỉ là nơi kết thúc: không tính đêm, trừ khi có khách sạn / tàu phủ đêm đó (`sleepsLastNight`).
- **Tự lưu** (báo giá, tour mẫu): không tới được máy chủ thì thử lại sau 3 / 10 / 30 giây và khi có mạng; lần lưu lỗi cất phần đang soạn ở máy (`localStorage`), tải lại trang thì có *Khôi phục*. Người khác vừa lưu trước → dừng, *Tải lại*.
- **Tour mẫu** mới tạo / chép / lưu từ báo giá là *Chưa dùng*, bấm *Đưa vào dùng* mới hiện cho sales (cần tên, ≥ 1 tiêu đề ngày, ≥ 1 dịch vụ); xoá được khi chưa request / báo giá nào dùng.

## Trước khi làm (lưu lại để tham khảo)

- **Theme màu**: mockup dùng bảng màu "Indochine" (navy + vàng, nền ngà, font Be Vietnam Pro). Đã đưa 3 phương án (Indochine · Midnight tối · Lotus coral) — chưa chọn.
- Theme áp cho cả app (đổi `globals.css`) hay cho người dùng tự chọn (có chế độ tối → phải rà màu cứng `bg-white`, nền cảnh báo…).

## Bộ component (GĐ1)

| Mới | Thay cho (số chỗ dùng lúc đếm 12/2026) | Ghi chú |
|---|---|---|
| `Metric` / `MetricRow` | `StatCard` (73) · `SumCard` (27) · `Stat` · `PeriodCountsBar` | số + nhãn + dòng phụ, tuỳ chọn thanh tiến độ (meter), bấm để lọc (`?quick=`) |
| `Pill` (`tone`, `menu`) | `Badge` · `StatusBadge` · cặp badge booking / điều hành | 6 tông; có `menu` → đổi trạng thái tại chỗ |
| `Section` | `Card`/`CardHeader`/`CardTitle` (143) cho khối nội dung | tiêu đề + đếm + 1 thao tác nằm trên nền trang; **nội dung luôn trên nền trắng** (người dùng chốt 12/2026): list / bảng dùng `ListBox`, chữ / thông tin thì thêm `box`; đầu trang chi tiết `HEAD_BOX`, dải 1 dòng `LINE_BOX` |
| `Tabs` + `Seg` | `ListTabs` · `UrlTabs` · `TripTabs` · `Tabs` | 1 kiểu gạch chân, nhớ `?tab=`; lọc trong danh sách dùng `Seg` |
| `FilterChips` | `quickFilters` + hàng đếm + tab nhóm | chip có số, đỏ khi quá hạn |
| `TaskRow` | `TaskSection` + banner "… cần xử lý →" | loại · ai · chi tiết · hạn · nút làm luôn |
| `SelectionBar` | thanh riêng của Đề nghị TT / Xác nhận tiền về / Đã lập lệnh | thanh nổi đáy, 1 hành động chính |

Cách chuyển: tạo component mới trong `src/components/ui-lean/` (hoặc tên chốt sau), component cũ thành lớp bọc gọi component mới → đổi dần từng màn, cuối cùng xoá lớp bọc. `InfoTip` (108) giữ nguyên.

## Màn hình (GĐ2) — mockup tương ứng

| Thứ tự | Màn | Mockup | Thay đổi chính |
|---|---|---|---|
| 1 | Hôm nay `/` | `today.html` | nhóm Quá hạn / Hôm nay / Sắp tới; nút làm luôn trên dòng; 1 hàng chip lọc; phím J/K/E/H; mobile có tab bar đáy |
| 2 | Phiếu điều tour | `ops.html` | thanh chi phí (đã chi / chờ kế toán / còn phải trả); dịch vụ nhóm theo ngày; `Pill` tình trạng đổi tại chỗ; `SelectionBar` đề nghị TT; chênh lệch so báo giá dưới giá đặt |
| 3 | Bookings | `bookings.html` | 4 `Metric`; cột Giai đoạn gộp (`Đang điều · 4/7`); cột tiền có meter; cut-off dạng "còn / quá N ngày"; avatar phụ trách |
| 4 | Tổng quan booking | `booking.html` | header 1 trạng thái; khối tiền có meter + đợt quá hạn + Ghi tiền về; tài liệu dạng chip; mobile 3 nút đáy |
| 5 | Requests | `requests.html` | 4 `Metric` việc cần làm; cột Việc tiếp + Báo giá (bản, giá, đã mở link); nút Chia ngay trên dòng |
| 6 | Hồ sơ request | `request.html` | stepper + trạng thái → 1 `Pill`; thẻ "Việc tiếp" có hạn; chọn sales ở dòng phụ; 3 cách bắt đầu báo giá |
| 7 | Tour mẫu | `tours.html` | `Seg` miền / độ dài; thành phố, khoảng giá USD/VND, % lãi, cảnh báo giá cũ; "Dùng cho request…" |
| 8 | Soạn tour mẫu | `tour.html` | 3 cột (mục lục ngày · nội dung · giá cố định); ngày gập 1 dòng; thông tin tour thu vào dòng phụ; tab Chương trình gửi khách |

## Trang chương trình gửi khách (GĐ3) — `program.html`

- Thanh navy mỏng cố định: logo · mục lục (Itinerary · Included · Before you go) · PDF · Confirm.
- Đầu nội dung: "Prepared for …", tên chuyến, chip ngày / số khách / kiểu tour, lời mở đầu; dải route (mobile: danh sách dọc).
- *(Đã thay bằng U3 mới)* Day by day: ô "Day N" navy + đường dọc; thẻ ngày có chip di chuyển + bữa, "Good to know", khách sạn đêm đó; ảnh nhỏ bên phải nếu có `Link ảnh` (bỏ mục "Where you'll stay" riêng).
- Cột phải cố định: khối giá theo U4 · Confirm / Request changes · người tư vấn + WhatsApp / Email / PDF. Mobile: thanh đáy giá của đoàn + WhatsApp + Confirm.
- Included / Not included 2 cột; Before you go + Policies gộp thành danh sách mở rộng có tóm tắt.
- Phải làm lại bản in PDF (`@media print`) cho bố cục mới; giữ các trạng thái: đã xác nhận, hết hạn giá, ẩn giá (`showPrice = false`), giá tay (`pricingMode MANUAL`).

## Dữ liệu cần kiểm tra trước khi làm

| Trong mockup | Hiện có? |
|---|---|
| Khách đã mở link báo giá N lần | **Có** — `quote.view_count`, `first_viewed_at`, `last_viewed_at` |
| Hạn liên hệ "còn 40 phút" | Có quy tắc chữ "liên hệ trong 1–2 giờ" (`domain/trip.ts`, `today.ts`) — chưa có hạn tính sẵn; tính từ giờ nhận request, **không cần migration** nếu chốt 2 giờ |
| Tour "giá cũ N ngày" | `tour_product.updated_at` là lần sửa bất kỳ, **không phải** lần cập nhật giá → cần cột mới (vd. `prices_refreshed_at`) hoặc bỏ cảnh báo |
| "replies in ~1h" của người tư vấn | Không có — bỏ |
| Chip "Birthday cake on board" | Ghi chú nội bộ không được tự hiện cho khách — chỉ hiện khi sales ghi vào nội dung ngày |

## Thứ tự làm đề xuất

1. Chốt theme + font (mục "Chưa chốt").
2. GĐ1 component (1 PR, chưa đổi màn nào ngoài trang mẫu) — test + Playwright.
3. GĐ2 mỗi màn 1 PR theo thứ tự bảng trên.
4. GĐ3 trang khách (1 PR, gồm in PDF); "Request changes" PR riêng sau khi người dùng đồng ý.
