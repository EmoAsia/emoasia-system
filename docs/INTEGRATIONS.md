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

## GĐ1 — Pancake Leads (`/leads`)

**Giao diện hộp thư 3 cột** (`src/app/(app)/leads/leads-inbox.tsx`):

- **Trái — danh sách** (01/2027, người dùng chốt: một danh sách thẳng như Pancake, không chia nhóm): inbox và comment chung, tin mới nhất của khách hoặc trang đứng trước; khách chưa được trả lời có nền xám xanh + chữ đậm; đã bỏ qua thì mờ, Rác không hiện. 4 tab *Tất cả* (mặc định) · *Chờ trả lời* · *Có request* · *Bỏ qua*, số theo bộ lọc đang bật (`chatTabCounts`); số trên menu = khách chờ trả lời. Inbox sắp hết hạn 24 giờ của Facebook (còn dưới 6 giờ — `URGENT_HOURS`) ghi *còn 2 giờ*. Mỗi lần nạp 100, *Xem thêm* ở cuối. Nút *Lọc*: Inbox, Comment, Từ quảng cáo, Chưa gán sales, Có SĐT / email, Chờ quá 2 giờ, Sắp hết hạn 24 giờ, Chưa gắn tag (`?inbox=1&comment=1&ad=1&none=1&contact=1&wait=1&urgent=1&untagged=1`) và tag theo nhóm (`?tag=FO3&tag=FO5`, có một trong các tag là hiện; số đếm tải khi mở — `chatTagCounts`). Ô tìm chạy ở server (`?q=`, `chatSearchSql`): mọi trạng thái, không dấu (`app.fold_text`), theo tên, SĐT (viết kiểu nào cũng ra), email, code request, tag, người được gán, nội dung tin.
- **Giữa — chat**: toàn bộ tin, ô trả lời (bản nháp giữ riêng từng hội thoại; mẫu tin là nút bấm, từ mẫu thứ 5 nằm trong *Mẫu khác*, chèn vào chỗ con trỏ, không ghi đè), dưới ô ghi còn bao lâu trong hạn 24 giờ; nút *Đã trả lời* (có Hoàn tác — `undoChatAnswered`) để bỏ dấu chờ khi đã trả lời qua WhatsApp / không cần trả lời; menu ⋯: Mở trên Pancake, Tải tin cũ. Mục Chat của chuyến đi dùng chung `ChatThread`.
- **Phải — xử lý**: form **Tạo request** 2 cột (kính lúp cạnh Tên khách = chọn khách có sẵn; báo trùng như form Request mới, `src/components/customer-form.tsx`; nguồn, ngày nhận, Ads ID, code tour, ghi chú nội bộ ở *Thêm chi tiết*), **Gắn request**, **Bỏ qua** kèm lý do 1 lần chạm. Sau khi AI đọc chat, hàng *Hỏi khách* liệt kê điều còn trống, bấm là chèn câu hỏi tiếng Anh vào ô trả lời. Tạo xong có *Hoàn tác* trong thông báo (`undoCreateLead`: 10 phút, đúng người tạo, request chưa ai làm gì, không có ghi chú nội bộ vì ghi chú không xoá được) — xoá request + khách mới tạo kèm, trả hội thoại về trạng thái cũ lưu ở `audit_log`. Hội thoại đã xử lý: tóm tắt chuyến + nút *Chuyến mới*.
- Nút **AI điền** đầu form Tạo request (cờ `aiAssist` ở Quản trị › Tính năng, dùng chung với nút AI lên chương trình / AI tính giá của báo giá — DESIGN.md D21; cần `ANTHROPIC_API_KEY`; model chọn ở Quản trị › Tích hợp (`settings.aiModels`), mặc định Haiku): gửi đoạn chat của đợt hiện tại sang Claude API, đã che email / SĐT / số hộ chiếu (`maskContacts`), kèm bài viết / quảng cáo / tag khách bấm vào và danh sách tour mẫu nhiều ngày (mã ngắn T1, T2…); prompt cố định trong code, kết quả JSON đúng khuôn; điền càng nhiều ô càng tốt, chỉ ô còn trống — tên (tên Facebook điền sẵn chưa sửa thì thay bằng tên khách tự xưng), SĐT / email (lấy thẳng từ chat, không qua AI, khi chỉ có đúng một — `onlyOne`), nguồn (AI chọn trong `settings.requestSources` khi khách nói biết công ty từ đâu; khách từ quảng cáo giữ nguồn quảng cáo), ghi chú nội bộ (thông tin còn thiếu để báo giá), số ngày: khách nói (trực tiếp hoặc từ ngày đến – ngày về) thì theo khách, không thì theo Ref package — tour đang chọn / AI vừa chọn, không có tour thì chữ Ref package / tag Pancake (`refDaysOf`); ngày đến lấy cả ngày không ghi năm, ngày tương đối, ngày đầu của khoảng ngày, ngày chuyến bay đến (quốc tịch, số khách, ngày đến, khoảng thời gian, số ngày, notes của khách — bản tóm đủ ý theo nhóm (Route / places · Interests · Hotels & rooms · Group · Budget · Flights / arrival · Special requests · Open questions), giữ mọi chi tiết cụ thể; thay bản chép từ tin khách khi người dùng chưa sửa, nếu bản AI ngắn bất thường (dưới 1/3 tin gốc dài) thì giữ cả tin gốc bên dưới — `notesWithRaw`; **tour mẫu** ở Ref package chỉ khi khớp rõ, thông báo ghi lý do), toast có Hoàn tác; không ghi gì vào request. Hội thoại chưa tải tin cũ thì tự tải từ Pancake trước. Bấm lại khi chat, lời dặn và model chưa đổi → dùng kết quả cũ, không gọi API; tối đa 100 lần gọi / người / 24 giờ. Mỗi lần ghi `audit_log` (`entity = 'chat'`, `action = 'lead_ai_fill'`, model + số token). Code: `src/lib/domain/lead-fill.ts` (test `tests/lead-fill.test.ts`), `src/lib/ai/lead-fill.ts`, `src/app/actions/lead-ai.ts`; gọi Claude qua `askJson` (`src/lib/ai/scan.ts`).
- Nút **AI soạn tin** trước các mẫu tin ở ô trả lời (Leads + mục Chat, người được trả lời khách, cùng cờ `aiAssist`): viết nháp bằng ngôn ngữ của khách, không gửi; dùng được cả khi cờ `chatReply` tắt (chép sang Pancake). Bấm lại khi nháp chưa sửa = cách viết khác. Model ở Quản trị › Tích hợp (*Pancake chat · soạn tin*). Quy ước: [`AI.md`](AI.md).
- Nút *Chọn nhiều hội thoại* cạnh ô tìm: tick nhiều dòng chưa xử lý → Bỏ qua một lượt.
- Xử lý xong → tự mở hội thoại kế tiếp. Hội thoại đang mở, bộ lọc, từ khoá đều nằm trên địa chỉ. Phím **J / K**: hội thoại sau / trước. Tự tải tin mới mỗi 20 giây.
- Màn < 1280px: cột xử lý thành ngăn trượt. Điện thoại: danh sách → chạm mở chat (nút ← về danh sách).

**Ai thấy** (`chatLeadScope`): Quản trị / Quản lý / Sales Manager thấy mọi hội thoại và chia cho sales. **Sales** thấy hội thoại Pancake gán cho mình (nhân viên Pancake đã ghép ở Quản trị › Tích hợp) **hoặc của chuyến mình phụ trách** (request, sales chính / hỗ trợ của booking — `mineSql`). Sales chưa ghép: màn báo rõ + nút *Báo Quản trị*; Quản trị thấy danh sách sales chưa ghép ở thẻ Nhân viên Pancake.

**Trạng thái hội thoại** — mỗi khách chỉ có 1 hội thoại với 1 trang, dùng cho mọi chuyến:

| Trạng thái | Nghĩa |
|---|---|
| `NEW` | Chưa xử lý. Có `request_id` = **khách quay lại**: chuyến đang gắn đã đóng mà khách nhắn thêm |
| `LEAD` / `LINKED` | Đã tạo request từ chat / gắn vào request có sẵn |
| `IGNORED` | Bỏ qua, `ignored_reason`: Rác · Hỏi vu vơ · Ngoài dịch vụ · Trùng · Tuyển dụng (tab Bỏ qua có số 30 ngày qua) |

- **Khách nhắn thêm** (`customerWrote` trong `process.ts`, chỉ tin mới, không áp dụng khi tải lịch sử): hội thoại bỏ qua (trừ Rác) → về Mới; chuyến đang gắn đã đóng (`TRIP_OPEN`: request Không chốt, booking huỷ, hoặc đã về quá 14 ngày) → về Mới, giữ `request_id`. Có sales phụ trách → thông báo, 1 thông báo chưa đọc / hội thoại (gộp).
- **Khách quay lại**: *Tạo request* → chuyến mới, chuyến cũ vẫn xem được đoạn chat của mình (`chat_conversation_request.until`); *Mở lại request cũ* (request Không chốt → Đã liên hệ, follow-up hôm nay); *Bỏ qua* → chat trở về chuyến cũ. Chuyến cũ còn chạy mà khách hỏi thêm chuyến khác: nút *Chuyến mới*.
- **Chờ trả lời** = tin cuối của khách sau `last_reply_at`. Tin trang gửi tự động (`chat_message.auto`: `is_automated` / `ai_generated`, hoặc tin của trang không có nhân viên gửi: thiếu cả `uid`, `admin_id`, `admin_name`; tin trước 26/12/2026 gắn lại từ webhook gốc ở db/0212) **không tính** là đã trả lời. Chat đã gắn chuyến còn chạy cũng tính, trong 14 ngày từ tin cuối của khách (lâu hơn thường đã trả lời qua WhatsApp / email). Cùng một điều kiện cho tab Chờ trả lời, chữ đậm ở danh sách, bộ lọc *Chờ quá 2 giờ* và ô *Khách chờ trả lời* ở Dashboard.
- **Ngày nhận + Notes** chỉ lấy đợt trao đổi hiện tại (`currentThread` trong `src/lib/inbox.ts`): từ tin khách đầu tiên sau lần xử lý trước hoặc sau khoảng lặng trên 30 ngày. Dùng chung cho Pancake Leads, form Request mới, AI (`leadThread`).
- **Cùng một người vừa comment vừa inbox** (`SAME_PERSON`: cùng trang + cùng mã khách Pancake / mã người dùng): tạo / gắn request thì gắn cả các hội thoại còn tự do của người đó; đã gắn request thì gợi ý *Gắn*.
- **Trùng khách** (`matchCustomer`): báo là lead hay khách hàng, các chuyến còn chạy và **sales nào đang theo** (khách của sales khác: không kèm link, tiền, liên hệ). Không chặn; tạo request cho khách đang có sales khác theo thì Sales Manager nhận thông báo (`notifySharedCustomer`).

**Xử lý sự kiện** (`src/lib/integrations/process.ts`): webhook lưu `chat_event` rồi xử lý ngay; trang `/leads` xử lý nốt sự kiện còn tồn (sự kiện lỗi trong 1 ngày đầu vẫn để chờ xử lý lại). Mỗi sự kiện → upsert `chat_conversation` và `chat_message` (theo id tin, không trùng). Cron hằng ngày xoá sự kiện đã xử lý quá 1 ngày (tin đã nằm ở `chat_message`, tải lại được từ Pancake; giữ lâu chỉ tốn chỗ), sự kiện lỗi quá 90 ngày.

- **SĐT / email**: lấy từ `phone_info` của Pancake hoặc dò trong tin của khách (`findPhones` — bỏ ngày tháng, khoảng ngày, số tiền trước khi dò; số không có `+` chỉ nhận khi bắt đầu bằng 0 hoặc dài 9–12 số). Số có mã nước thay số đoán không có mã nước. Chỉ là gợi ý, người tạo request kiểm tra lại.
- **Webhook im lặng** (`catch-up.ts`): trang đang bật không nhận sự kiện quá 6 giờ ban ngày (8–22h) → dải cảnh báo ở `/leads`; quá 1 ngày → cron báo Quản trị + Sales Manager. Mở `/leads` khi webhook im quá 30 phút: app hỏi API danh sách hội thoại (`GET v2/…/conversations?since=`, 15 phút / lần / trang) và tải tin bị lỡ — cần token nên chỉ chạy ở production.
- **Tải chat cũ** (`history-job.ts`, db/0220; Quản trị › Tích hợp › *Tải chat cũ*, chọn Từ ngày): tải tin cũ của hội thoại đang có trước, rồi lật danh sách hội thoại (`GET v2/…/conversations?order_by=updated_at&last_conversation_id=`, 60 / trang, mới → cũ) thêm cái chưa có, tối đa 300 tin / hội thoại.
  - Chạy nền từng đợt 50 giây sau webhook và khi mở trang Tích hợp (Vercel chỉ có cron hằng ngày); `lease_until` giữ một nơi chạy / trang. Dừng / chạy tiếp được; chọn ngày xa hơn thì đi tiếp từ chỗ đã tới (`cursor_at`, `anchors`).
  - Khách nhắn lần cuối quá 7 ngày: `IGNORED` + `ignored_reason = 'OLD'` (*Chat cũ*), không báo ai, không tính vào Mới; khách nhắn thêm thì về Mới. Trong 7 ngày: vào Mới.
  - Hội thoại lỗi 5 lần thì bỏ qua; lỗi liên tiếp thì nghỉ 5 phút, 12 lần thì dừng (Lỗi). Database tới 400 MB thì tự dừng (Supabase Free giới hạn 500 MB; nâng gói thì đặt biến `CHAT_HISTORY_MAX_DB_MB`).
  - Tìm theo nội dung tin dùng chỉ mục `chat_message_body_trgm` (`pg_trgm`, chỉ có trên Supabase).
- **Danh bạ hội thoại** (`directory.ts`, db/0221; Quản trị › Tích hợp › *Tải danh bạ*): tên + mã hội thoại cũ chưa có trong app, không kèm tin (API Pancake không tìm được theo tên). Chạy như tải chat cũ và chạy trước nó. MCP `list_leads` trả mục `onPancake`, `get_chat` nhận `pancakeRef` (mã hoặc link Pancake) → `openPancakeChat` tải đúng cuộc đó; Sales chỉ hội thoại Pancake gán cho mình. *Gắn chat Pancake* bằng link cũng dùng hàm này.
- **Gắn hội thoại vào request đi qua một hàm** `attachChat` (`src/lib/data/chat-writes.ts`): khoá dòng, lịch sử chuyến, điền ô còn trống (SĐT, email, Ads ID), báo sales phụ trách; nơi gọi ghi `audit_log` entity `request` (`chat.link` / `chat.unlink`).
- Mọi thao tác ghi `audit_log`. Không tự tạo request; comment cũng tạo bằng tay. Nút "Mở trên Pancake" dựng link `pancake.vn/<page_id>?c_id=<id hội thoại>`.
- **Gỡ trang**: trang đã có hội thoại chỉ *Ngừng dùng* (bỏ token + URL webhook, giữ chat); xoá hẳn chỉ khi chưa có hội thoại nào (DB chặn thêm bằng khoá ngoại).
- Dữ liệu: `db/0109_chat.sql`, `db/0174_leads_customers.sql`. Dữ liệu mẫu local có trang mẫu `demo-fanpage` đủ ca: từ quảng cáo, trùng SĐT, vừa comment vừa inbox, đã gắn và chờ trả lời, khách quay lại, đã bỏ qua.

## GĐ2 — Chat trong request / booking (`/requests/<id>/chat`, `/bookings/<id>/chat`)

- Mục **Chat** hiện khi có hội thoại gắn với request, hoặc khi đã nối Pancake và người xem gắn chat được (khi đó mục trống có nút gắn). Booking cũ không có request thì không có chat.
- Hiện **toàn bộ tin đã nhận** (tối đa 1000 tin / hội thoại), chia theo ngày; ảnh khách gửi hiện thẳng, tệp khác là link.
- **Tải tin cũ từ Pancake**: lấy lịch sử qua API Get messages (tối đa 300 tin gần nhất, 30 tin / lần, cách nhau 250ms vì giới hạn 5 lần/giây), không trùng theo id tin, tính lại số tin của khách. Cần token → chỉ chạy được trên production.
- Ai xem: ai xem được chuyến đi, trừ Marketing (`canViewChat`). **Điều hành chỉ xem**.

## Gắn / gỡ / chuyển chat (`src/app/actions/chat-link.ts`, `src/lib/integrations/link.ts`)

- **Ai** (`canLinkChat`): Sales Manager / Quản lý / Quản trị, hoặc sales phụ trách request / booking (kể cả sales hỗ trợ). Điều hành, kế toán, marketing: không.
- **Gắn từ chuyến đi**: mục Chat › *Gắn chat Pancake* → danh sách hội thoại: trùng SĐT (`samePhone`) / email của khách, hoặc cùng người trên Facebook với chat đã gắn, lên đầu, rồi chưa xử lý, rồi mới nhất; tìm theo tên / SĐT / email / code request / nội dung tin. Hội thoại đang gắn request khác → *Chuyển về đây* (cần quyền ở cả request cũ). Sales chỉ thấy hội thoại của mình (Pancake gán, hoặc chuyến mình phụ trách), hoặc trùng SĐT / email của khách chuyến này (`findLinkableChats` `mine`, `mayHandleChat`).
- **Dán link / mã hội thoại Pancake** (`https://pancake.vn/<page_id>?c_id=<mã>` hoặc mã `<page_id>_<id>`): đã có trong app → gắn; chưa có (chat cũ trước khi nối webhook) → tải tin qua API Get messages bằng token trang rồi tạo hội thoại (inbox nếu mã bắt đầu bằng `<page_id>_`, khác → comment). Cần token → chỉ chạy trên production.
- **Menu từng hội thoại** (⋯): *Chuyển sang request khác…* (nhập code / link request hoặc booking), *Gỡ khỏi chuyến đi* (về "Mới" ở `/leads`).
- **Form "Request mới"** (khi đã nối Pancake, người có `chatLeadScope`; Marketing không): phạm vi như Pancake Leads. Hội thoại của sales khác chỉ hiện khi trùng SĐT / email vừa nhập, báo Pancake đang gán ai, không kèm SĐT và nội dung, không chọn được. *Chọn hội thoại…* (chọn được hội thoại chưa gắn; hội thoại đã gắn request khác hiện mờ kèm code / trạng thái / sales + nút *Mở request* để tránh tạo trùng) → điền các ô còn trống (tên, SĐT, email, nguồn theo kênh, notes = tin của khách) + ngày nhận = ngày mở đầu đợt trao đổi hiện tại; tạo xong hội thoại thành *LEAD* của request (cùng transaction — người khác vừa xử lý thì không tạo request). Gõ SĐT / email trùng hội thoại chưa gắn → gợi ý "Khách này đang nhắn trên Pancake → Gắn vào request này"; trùng hội thoại **đã gắn** request khác → khung vàng cảnh báo (request nào, trạng thái, sales, *Mở request đó*).
- Nhật ký: `audit_log` entity `request`, action `chat.link` / `chat.unlink` (hiện trong Hoạt động; sau khi chốt → nhật ký booking).

## GĐ3 — Trả lời khách từ app

- **Feature flag `features.chatReply`** (Quản trị › Tính năng › "Gửi tin trả lời khách qua Pancake từ app"). **Mặc định TẮT**: ô trả lời vẫn hiện (soạn / chọn mẫu được) nhưng nút **Gửi qua Pancake** bị khoá, kèm ghi chú "trả lời khách trên Pancake"; server cũng chặn gửi. Xem chat, tải lịch sử, tạo request, gắn, bỏ qua vẫn dùng được.

- Ô trả lời dưới khung chat (tab Chat của chuyến đi; trang `/leads/<id>` cho hội thoại chưa gắn để Sales Manager hỏi thêm thông tin).
- Ai trả lời (`canReplyChat`): Quản trị, Quản lý, Sales Manager; Sales phụ trách request / booking hoặc sales hỗ trợ. Điều hành (kể cả Ops Manager), Kế toán, Marketing: không.
- Gửi qua `POST /pages/<page_id>/conversations/<id>/messages`: inbox → `reply_inbox`; comment → `reply_comment` (trả lời **công khai** dưới comment gần nhất của khách). Pancake trả HTTP 200 vẫn có thể `success: false` → báo lỗi, ghi `audit_log` (`reply_failed`).
- Tin được giữ chỗ trong `chat_message` trước khi gọi Pancake: bấm gửi 2 lần cùng nội dung trong 15 giây chỉ gửi 1 tin; Pancake báo lỗi thì xoá chỗ giữ.
- Gửi được → lưu tin vào `chat_message` (`sent_by_id` = người gửi, id tin Pancake trả về nên khi webhook báo lại tin này không bị trùng); `audit_log` action `reply`.
- **Mẫu tin**: dùng mẫu ở *Mẫu nội dung › Tin nhắn*, điền sẵn biến của chuyến đi; còn biến trống thì cảnh báo. Khách chưa có booking thì ẩn mẫu cần thông tin booking (`needsBooking`).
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
- `/leads`: tag hiện ở danh sách (nhãn màu, Lost → tình trạng → follow-up trước) + thanh tag ở khung chat, tìm được theo tên tag; tag dạng `7D6N` (`daysFromTag`) điền sẵn ô Ref package khi tạo request (không điền Số ngày).
- **Nhóm tag** (`src/lib/domain/chat-tags.ts`, db/0223) chỉ có trong app: Tình trạng · Follow-up · Lost · Chương trình (mỗi khách một tag) · Nhãn (nhiều). App đoán theo tên tag, Quản trị xếp lại ở Quản trị › Tích hợp › *Nhóm tag Pancake* (`pancake_tag.grp`). `position` = thứ tự trên trang Pancake.
- **Gắn / gỡ tag từ app** (`ChatTagBar` trong `ChatThread`, dùng chung mục Chat của request / booking; quyền như trả lời khách): `POST /public_api/v1/pages/{page_id}/conversations/{id}/tags` body `{ action: add | remove, tag_id }`, trả danh sách tag sau khi đổi. Chọn tag ở nhóm chọn một → gắn tag mới rồi gỡ tag cũ cùng nhóm (`setChatTag`); lỗi giữa chừng thì hiện đúng tag đang có trên Pancake. Có Hoàn tác (`restoreChatTags`), ghi `audit_log` action `tags`. Trên Pancake gắn 2 tag cùng nhóm thì app hiện cả hai, không tự gỡ. API không tạo được tag mới.
- Form tạo request ở `/leads` có các ô như form Request mới: Ref package / tour mẫu, Code tour (gợi ý, sửa tay được), Quốc tịch (hiện sẵn), báo khách trùng khi rời ô SĐT / email.

## Tiếp theo (chưa làm)

Gửi ảnh / tệp (cần API upload_contents), trả lời riêng (private reply) cho comment.
