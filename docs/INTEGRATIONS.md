# Tích hợp kênh chat — Pancake

Nhận tin nhắn / comment mới từ các trang đang chạy trên Pancake (pages.fm) qua **webhook**, gọi **API Pancake** bằng token trang.
Tài liệu Pancake: <https://developer.pancake.biz> (REST `openapi/openapi.yaml`, webhook `openapi/webhook.yaml`).

## Cấu hình (Quản trị) — Quản trị › Tích hợp

1. **Khoá mã hoá (1 lần):** biến `APP_ENCRYPTION_KEY` trên Vercel, **chỉ môi trường Production** (32 byte ngẫu nhiên, base64 —
   tạo bằng `openssl rand -base64 32`). Bản preview / local dùng chung database nhưng **không có khoá** nên không giải mã được token.
   Mất / đổi khoá → token đã lưu không dùng được nữa, phải nhập lại.
2. **Thêm trang:** tên, `page_id`, kênh, **token trang** (Pancake › Cài đặt trang › Công cụ › *Public API access token*).
   Token được mã hoá AES-256-GCM trước khi lưu; giao diện chỉ hiện 4 ký tự cuối, không xem lại được; để trống khi sửa = giữ token cũ.
3. **Kiểm tra kết nối:** gọi thử `GET /public_api/v2/pages/{page_id}/conversations` (1 phút gần nhất).
4. **URL webhook:** bấm *Tạo URL webhook* → dán vào Pancake › Cài đặt trang › Công cụ › Webhook. URL chứa mã bí mật,
   **chỉ hiện 1 lần** (database chỉ lưu bản băm SHA-256); tạo lại thì URL cũ hết hiệu lực.
   Mỗi trang bật webhook tốn thêm **1 connection slot** của gói Pancake.

Mọi thao tác ghi `audit_log` (entity `integration`), không ghi token.

## Webhook — `POST /api/integrations/pancake/<mã bí mật>`

- Pancake **không ký** sự kiện → xác thực bằng mã bí mật trong URL + **IP nguồn** `203.171.22.6` (bỏ kiểm tra IP khi chạy local không có `DATABASE_URL`).
- Chỉ **lưu sự kiện thô** vào `app.chat_event` và trả 200 ngay (Pancake tự tắt webhook nếu > 80% lỗi và ≥ 300 lỗi trong 30 phút).
  Chống trùng theo `(channel_id, dedupe_key)` — `request_id` của Pancake hoặc id tin / hội thoại.
- Sự kiện của trang chưa nối / đang tắt: trả 200 và bỏ qua. Mã sai: 404. IP lạ: 403.
- Đường dẫn `/api/integrations/*` không qua middleware đăng nhập.

## Dữ liệu (`db/0108_integrations.sql`)

- `app.integration_channel`: trang, `token_enc` (mã hoá), `token_hint`, `webhook_secret_hash`, trạng thái kiểm tra, lần cuối nhận sự kiện.
- `app.chat_event`: sự kiện webhook thô (`payload` jsonb), `processed_at` cho bước xử lý sau.

## GĐ1 — Pancake chat (`/leads`)

**Giao diện hộp thư 3 cột** (`src/app/(app)/leads/leads-inbox.tsx`):

- **Trái — danh sách**: tìm (tên, SĐT, nội dung), lọc Mới / Đã xử lý / Bỏ qua / Tất cả và Inbox / Comment. Mỗi dòng: avatar, tên, thời gian, tin cuối ("Trang: …" nếu là tin của trang), chấm xanh = khách đang chờ trả lời, nhãn request đã tạo / gắn, "có liên hệ" khi đã có SĐT / email.
- **Giữa — chat**: toàn bộ tin, ô trả lời (bản nháp giữ riêng từng hội thoại), tải tin cũ từ Pancake.
- **Phải — xử lý**: cảnh báo trùng lead / khách hàng kèm nút **Gắn** 1 click; form **Tạo request** điền sẵn (gợi ý SĐT / email tìm thấy trong tin, chọn sales kèm số request đang mở của từng người để chia đều; chi tiết ít dùng gom vào "Thêm chi tiết"); **Gắn vào request…** (code / link); **Bỏ qua** (có Hoàn tác). Hội thoại đã xử lý: tóm tắt request, sales, người xử lý.
- Xử lý xong → tự mở hội thoại kế tiếp. Hội thoại đang mở nằm trên địa chỉ `?c=<id>` (back / chia sẻ được; `/leads/<id>` cũ chuyển về đây). Phím **J / K**: hội thoại sau / trước. Tự tải tin mới mỗi 20 giây.
- **Ai thấy** (`chatLeadScope` trong `src/lib/rbac.ts`): Quản trị / Quản lý / Sales Manager thấy mọi hội thoại và chia cho sales. **Sales** chỉ thấy hội thoại Pancake đang gán cho mình (nhân viên Pancake đã ghép với người dùng ở Quản trị › Tích hợp): tạo request giao cho chính mình, gắn vào request của mình, bỏ qua, trả lời khách. Badge menu và banner Hôm nay đếm theo phạm vi đó.
- Màn < 1280px: cột xử lý thành ngăn trượt (nút "Tạo request" trên đầu khung chat). Điện thoại: danh sách → chạm mở chat (nút ← về danh sách).

- **Xử lý sự kiện** (`src/lib/integrations/process.ts`): webhook lưu `chat_event` rồi xử lý ngay; trang `/leads` xử lý nốt sự kiện còn tồn (sự kiện lỗi trong 1 ngày đầu vẫn để chờ xử lý lại). Mỗi sự kiện → upsert `chat_conversation` (theo kênh + id hội thoại Pancake) và `chat_message` (theo id tin, không trùng). Tin của trang / nhân viên (`from.id` = page_id hoặc có `admin_id`) không tính là tin của khách.
- **SĐT / email**: lấy từ `phone_info` của Pancake hoặc dò trong tin của khách (`findPhones`, `findEmails` — bỏ qua chuỗi giống ngày tháng). Chỉ là gợi ý, người tạo request kiểm tra lại.
- **Ai dùng**: Sales Manager / Quản lý / Quản trị (`canManageChatLeads`). Menu "Pancake chat" (đầu nhóm Bán hàng, badge số mới) chỉ hiện khi đã nối ít nhất 1 trang; trang Hôm nay hiện "N tin mới ở Pancake chat".
- **Chỉ hiện hội thoại có tin của khách.** Lọc trạng thái Mới / Đã tạo request / Đã gắn request / Đã bỏ qua / Tất cả, và loại Inbox / Comment.
- **Tạo request** (trước gọi là "Tạo lead" — chính là tạo request `NEW`): form điền sẵn tên, SĐT, email, nguồn (theo nền tảng, từ danh sách nguồn ở Thông số kinh doanh), ngày nhận = tin đầu của khách, notes = tin của khách. **Bắt buộc chọn sales**; sales được gán nhận thông báo `LEAD_ASSIGNED`. Tạo khách (hoặc dùng khách cũ trùng SĐT / email) + request `NEW` như form Request mới. Khoá hàng hội thoại để 2 người không tạo trùng.
- **Chống trùng**: nếu SĐT / email trùng người có sẵn → ghi rõ là **lead** hay **khách hàng** (đã đặt N chuyến), gợi ý các request của người đó, nút **Gắn vào request** (chọn gợi ý hoặc nhập code / dán link request) → trạng thái `LINKED`.
- **Bỏ qua** (tin rác) → `IGNORED`, khôi phục được. Mọi thao tác ghi `audit_log`.
- Không tự tạo request; comment cũng tạo bằng tay. Nút "Mở trên Pancake" dựng link `pancake.vn/<page_id>?c_id=<id hội thoại>` (cần kiểm tra lại định dạng).
- Dữ liệu: `db/0109_chat.sql`. Dữ liệu mẫu local có 1 trang mẫu (`demo-fanpage`) + 3 hội thoại (1 trùng SĐT khách mẫu).

## GĐ2 — Chat trong request / booking (`/requests/<id>/chat`, `/bookings/<id>/chat`)

- Mục **Chat** hiện khi có hội thoại gắn với request, hoặc khi đã nối Pancake và người xem gắn chat được (khi đó mục trống có nút gắn). Booking cũ không có request thì không có chat.
- Hiện **toàn bộ tin đã nhận** (tối đa 1000 tin / hội thoại), chia theo ngày; ảnh khách gửi hiện thẳng, tệp khác là link.
- **Tải tin cũ từ Pancake**: lấy lịch sử qua API Get messages (tối đa 300 tin gần nhất, 30 tin / lần, cách nhau 250ms vì giới hạn 5 lần/giây), không trùng theo id tin, tính lại số tin của khách. Cần token → chỉ chạy được trên production.
- Ai xem: ai xem được chuyến đi, trừ Marketing (`canViewChat`). **Điều hành chỉ xem**.

## Gắn / gỡ / chuyển chat (`src/app/actions/chat-link.ts`, `src/lib/integrations/link.ts`)

- **Ai** (`canLinkChat`): Sales Manager / Quản lý / Quản trị, hoặc sales phụ trách request / booking (kể cả sales hỗ trợ). Điều hành, kế toán, marketing: không.
- **Gắn từ chuyến đi**: mục Chat › *Gắn chat Pancake* → danh sách hội thoại: trùng SĐT (9 số cuối, không khác mã nước — `samePhone`) / email của khách lên đầu, rồi chưa xử lý, rồi mới nhất; tìm theo tên / SĐT / email / code request / nội dung tin. Hội thoại đang gắn request khác → *Chuyển về đây* (cần quyền ở cả request cũ). Sales chỉ thấy hội thoại Pancake gán cho mình, của chuyến mình, hoặc trùng SĐT / email của khách chuyến này (`findLinkableChats` `mine`, `mayHandleChat`).
- **Dán link / mã hội thoại Pancake** (`https://pancake.vn/<page_id>?c_id=<mã>` hoặc mã `<page_id>_<id>`): đã có trong app → gắn; chưa có (chat cũ trước khi nối webhook) → tải tin qua API Get messages bằng token trang rồi tạo hội thoại (inbox nếu mã bắt đầu bằng `<page_id>_`, khác → comment). Cần token → chỉ chạy trên production.
- **Menu từng hội thoại** (⋯): *Chuyển sang request khác…* (nhập code / link request hoặc booking), *Gỡ khỏi chuyến đi* (về "Mới" ở `/leads`).
- **Form "Request mới"** (khi đã nối Pancake, người có `chatLeadScope`; Marketing không): phạm vi như Pancake Leads. Hội thoại của sales khác chỉ hiện khi trùng SĐT / email vừa nhập, báo Pancake đang gán ai, không kèm SĐT và nội dung, không chọn được. *Chọn hội thoại…* (chọn được hội thoại chưa gắn; hội thoại đã gắn request khác hiện mờ kèm code / trạng thái / sales + nút *Mở request* để tránh tạo trùng) → điền các ô còn trống (tên, SĐT, email, nguồn theo kênh, notes = tin của khách) + ngày nhận = ngày khách nhắn đầu tiên; tạo xong hội thoại thành *LEAD* của request (cùng transaction — người khác vừa xử lý thì không tạo request). Gõ SĐT / email trùng hội thoại chưa gắn → gợi ý "Khách này đang nhắn trên Pancake → Gắn vào request này"; trùng hội thoại **đã gắn** request khác → khung vàng cảnh báo (request nào, trạng thái, sales, *Mở request đó*).
- Nhật ký: `audit_log` entity `request`, action `chat.link` / `chat.unlink` (hiện trong Hoạt động; sau khi chốt → nhật ký booking).

## GĐ3 — Trả lời khách từ app

- **Feature flag `features.chatReply`** (Quản trị › Tính năng › "Gửi tin trả lời khách qua Pancake từ app"). **Mặc định TẮT**: ô trả lời vẫn hiện (soạn / chọn mẫu được) nhưng nút **Gửi qua Pancake** bị khoá, kèm ghi chú "trả lời khách trên Pancake"; server cũng chặn gửi. Xem chat, tải lịch sử, tạo request, gắn, bỏ qua vẫn dùng được.

- Ô trả lời dưới khung chat (tab Chat của chuyến đi; trang `/leads/<id>` cho hội thoại chưa gắn để Sales Manager hỏi thêm thông tin).
- Ai trả lời (`canReplyChat`): Quản trị, Quản lý, Sales Manager; Sales phụ trách request / booking hoặc sales hỗ trợ. Điều hành (kể cả Ops Manager), Kế toán, Marketing: không.
- Gửi qua `POST /pages/<page_id>/conversations/<id>/messages`: inbox → `reply_inbox`; comment → `reply_comment` (trả lời **công khai** dưới comment gần nhất của khách). Pancake trả HTTP 200 vẫn có thể `success: false` → báo lỗi, ghi `audit_log` (`reply_failed`).
- Gửi được → lưu tin vào `chat_message` (`sent_by_id` = người gửi, id tin Pancake trả về nên khi webhook báo lại tin này không bị trùng); `audit_log` action `reply`.
- **Mẫu tin**: dùng mẫu ở *Mẫu nội dung › Tin nhắn*, điền sẵn biến của chuyến đi; còn biến trống thì cảnh báo.
- **Quy tắc 24h** (inbox): quá 24h kể từ tin cuối của khách → cảnh báo (Facebook có thể từ chối), vẫn cho gửi; nên chuyển WhatsApp / email. Comment không áp dụng.
- Dữ liệu: `db/0110_chat_reply.sql` (`chat_message.sent_by_id`, `chat_conversation.history_synced_at`).

## Người được gán trên Pancake (`db/0132_pancake_staff.sql`, `src/lib/integrations/staff.ts`)

- Webhook `messaging` / `conversation` có `data.conversation.assignee_ids` (UUID nhân viên Pancake) → lưu `chat_conversation.assignee_ids` (jsonb).
  Sự kiện không có trường này thì giữ giá trị cũ. Migration điền lại từ `chat_event` đã nhận.
- Danh sách nhân viên: Quản trị › Tích hợp › **Nhân viên Pancake** › "Tải nhân viên từ Pancake" gọi
  `GET /public_api/v1/pages/{page_id}/users` (token trang) cho mọi trang có token → `app.pancake_staff` (tên, fb_id, đã tắt).
  Nhân viên chưa ghép được tự ghép với người dùng app trùng tên (bỏ dấu, chỉ khi đúng 1 người khớp — `matchStaffByName`); Quản trị chỉnh tay bằng ô chọn.
- Hiển thị: tên người được gán (tên người dùng app nếu đã ghép, không thì tên Pancake) ở danh sách `/leads`, đầu khung chat
  (Lead + mục Chat của request / booking). Khi tạo request từ chat, ô "Giao cho sales" chọn sẵn người được gán nếu đã ghép với người dùng team Sales.
- App chỉ đọc việc gán; chưa gán ngược lên Pancake (API có `POST …/conversations/{id}/assign`).

## Khách đến từ quảng cáo (`db/0133_chat_ads.sql`, `src/lib/integrations/ads.ts`)

- Khách bấm quảng cáo Facebook để nhắn → Pancake gắn vào tin một đính kèm `{ type: "ad_click", ad_id, click_from }` (`adIdOf`).
  Hội thoại giữ **quảng cáo gần nhất** (`chat_conversation.ad_id`, `ad_clicked_at`); migration điền lại từ tin đã lưu.
  (Phần `conversation` của webhook không có `ad_ids`.)
- Tên quảng cáo / chiến dịch: `GET /public_api/v1/pages/{page_id}/ads?ad_ids=…` (tối đa 20 id / lần), lưu `app.pancake_ad`.
  Tra khi mở `/leads` cho quảng cáo chưa có; Pancake chưa có thông tin (hoặc lỗi) → tra lại sau 1 ngày.
- Request có cột `ad_id`. Tạo request từ chat: hội thoại có quảng cáo → nguồn chọn sẵn "FB Ads" (`adsSource`) + ô Ads ID điền sẵn;
  tạo request từ form "Request mới" có chọn chat mà không nhập Ads ID → lấy của hội thoại. Sửa được ở "Sửa request";
  trang request hiện dòng "Quảng cáo" (tên · chiến dịch · Ads ID). Request đã tạo trước đây không cập nhật.

## Tag hội thoại (`db/0153_pancake_tags.sql`, `src/lib/integrations/tags.ts`)

- Webhook chỉ gửi **mã tag** (số) ở `data.conversation.tags` (cả sự kiện `conversation` lẫn `messaging`) → lưu `chat_conversation.tag_ids` (sự kiện mới nhất; migration điền lại từ `chat_event`).
- Tên / màu tag: `GET /public_api/v1/pages/{page_id}/tags` → `app.pancake_tag` (theo trang; tag không còn trên trang → `removed`).
  Tải sau khi trả trang `/leads` (`after`, không bắt chờ): trang chưa tải / quá 6 giờ / có mã tag chưa biết tên (cách lần trước ≥ 10 phút).
  Môi trường không giải mã được token (preview / local) không đánh dấu đã tải. Mã tag không còn trên trang → ghi `#mã`, `removed`.
- Webhook đến không theo thứ tự (~4%): `chat_conversation.meta_at` (thời điểm sự kiện `timestamp`) — người gán / tag chỉ ghi đè từ sự kiện không cũ hơn (`db/0154_chat_meta_at.sql`).
- `/leads`: tag hiện ở danh sách + đầu panel, tìm được theo tên tag; tag dạng `7D6N` (`daysFromTag`) điền sẵn ô Ref package khi tạo request (không điền Số ngày).
- Form tạo request ở `/leads` có các ô như form Request mới: Ref package / tour mẫu, Code tour (gợi ý, sửa tay được), Quốc tịch (hiện sẵn), báo khách cũ khi rời ô SĐT / email.

## Tiếp theo (chưa làm)

Gửi ảnh / tệp (cần API upload_contents), trả lời riêng (private reply) cho comment, thông báo cho sales khi khách nhắn thêm vào hội thoại đã gắn.
