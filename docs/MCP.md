# Kết nối AI — MCP server (Claude / ChatGPT)

App mở một **MCP server** ở `POST /api/mcp`. Kết nối bằng 2 cách: **OAuth** (người dùng tự thêm connector tùy chỉnh trong
Claude / ChatGPT, đăng nhập app rồi bấm Cho phép) hoặc **token cá nhân** do Quản trị cấp. AI **làm việc thay người dùng sở hữu kết nối / token**: AI thấy / làm được **đúng những gì người đó làm được trong app**, trong giới hạn Quản trị đặt cho vai trò.
Mỗi tool kiểm quyền bằng chính các hàm của giao diện (`src/lib/rbac.ts`): sales chỉ thấy request / booking của mình, kế toán thấy công nợ toàn công ty…

Chưa hỗ trợ: khung chat AI trong app.

## Đọc / Ghi theo vai trò — Quản trị › Tính năng ("Quyền của AI theo vai trò")

Mỗi vai trò có 2 ô, lưu ở `app.setting.value.mcpAccess` (`{ ROLE: { read, write } }`), helper `aiAccessFor` (`src/lib/mcp/access.ts`). Có hiệu lực ngay.

- **Đọc**: AI xem được những gì người dùng xem được. Tắt → token của vai trò đó bị từ chối (403) và không tạo được token mới.
- **Ghi**: AI ghi được những gì người dùng ghi được (cần bật Đọc) — qua 3 tool ghi riêng và cầu nối action bên dưới. Tắt → tool ghi không được khai báo với AI.
- Chưa lưu lần nào: Đọc bật, Ghi tắt. Trang `/ai-connect` hiện "AI của bạn: Tắt / Chỉ đọc / Đọc + ghi".

Tool ghi dùng chung hàm ghi với giao diện (`src/lib/data/trip-writes.ts`: `writeNewRequest`, `writeFollowUp`, `writeInternalNote`) — cùng quy tắc
(request mới trạng thái Mới, trùng SĐT / email gắn khách cũ; follow-up: request đã báo giá → Đang follow up, chưa → Đã liên hệ, không ghi ngày hẹn thì tự tính theo ngày đến; ghi chú @Tên → thông báo),
kiểm `request.create` / `request.assign` / `canEditRequest` / `canSeeTrip`. AI được dặn chỉ gọi tool ghi khi người dùng yêu cầu rõ và nhắc lại nội dung trước khi ghi.

## Cầu nối action — AI ghi như bấm nút (`list_actions` / `run_action`)

Khi vai trò được **Ghi**, ngoài 3 tool ghi riêng (`create_request`, `add_follow_up`, `add_internal_note`) AI có 2 tool chung:

- `list_actions` — danh mục thao tác (nhóm, mô tả, tham số `args`, ô form `fields` + giá trị cho phép).
- `run_action { action, args, fields }` — chạy đúng **server action của nút trên giao diện** (`src/lib/mcp/actions.ts`) dưới tên người dùng sở hữu token:
  `actAs(userId, …)` trong `src/lib/session.ts` (AsyncLocalStorage) làm `requireUser()` trả người đó, không đọc cookie, không tính là "đăng nhập thay".
  Vì vậy cùng quy tắc nghiệp vụ, cùng kiểm quyền, cùng thông báo / nhật ký như giao diện. Mỗi lần gọi ghi `audit_log` (`run_action:<tên>`).
- Danh mục + tham số: `src/lib/mcp/action-specs.ts` (`ACTION_SPECS`, ~60 thao tác: request, booking, khách & bay, điều hành, báo giá & tour mẫu,
  danh mục & giá, NCC / guide, chat & mẫu tin). Thao tác sửa có `prefill`: lấy giá trị hiện tại rồi ghép trường AI gửi → AI chỉ gửi trường cần đổi,
  trường khác giữ nguyên (form giao diện luôn gửi đủ ô). `checkArgs` chặn tham số thiếu / sai kiểu / trường lạ.
  Trường `auto` (tiền tệ, số lượng…) không có giá trị thì không gửi để action lấy mặc định; `defaultOn` = form tạo mới tick sẵn; `marker` = ô ẩn form gửi kèm.
  `create_lead_from_chat` điền sẵn SĐT / email / nguồn / Ads ID từ hội thoại như form (AI không thấy SĐT / email). Test chạy action thật: `tests/mcp-run-action-db.test.ts`.
- **Không có trong danh mục** (Quản trị chọn loại trừ): quản trị hệ thống (người dùng, đăng nhập thay, token, tích hợp, tính năng, cài đặt, import),
  **tiền** (thu / chi, sổ quỹ, trả NCC, tài khoản ngân hàng NCC, invoice, quyết toán), **xoá / huỷ** (kể cả đổi trạng thái sang Huỷ — `deny`),
  **nhân sự & lương**; thêm: trả lời khách qua Pancake, email cho khách / NCC (gửi ra ngoài; thư nội bộ có tool `send_team_email` riêng) và thao tác hàng loạt (chép giá sang năm sau, tự gắn thành phố).
- Tool đọc phục vụ ghi: `get_quote_for_edit` / `get_tour_for_edit` (đúng dạng `save_quote` / `save_tour` nhận), `search_catalog` (dịch vụ + giá vốn chuẩn),
  `list_items` (id người dùng, tour, thành phố, NCC, guide / tài xế, đoạn nội dung, mẫu tin); `get_request` / `get_booking` trả id báo giá, dịch vụ, khách, chuyến bay.
- **Tính giá báo giá** (`src/lib/mcp/quote-pricing.ts`, không dùng Claude API): AI của sales đọc chương trình rồi chọn dịch vụ, app tính số.
  `price_sheet { quoteId }` = bảng tính giá gọn (dịch vụ có `quote_sort`, đúng nơi của chương trình, mỗi tuyến xe một dòng, giá đúng ngày đi); `more` = tuyến, vé ít dùng (không có `quote_sort`) ở cùng nơi; khách sạn / tàu ngủ đêm chỉ trả khi tìm bằng `rooms` (tên khách sạn quyết định, trả mọi hạng phòng, giá đúng các đêm ở — `findRooms`). Chưa có nơi nghỉ → chỉ trả mã thành phố để điền trước. Dịch vụ đã có trong báo giá ghi `ĐÃ CÓ`. `rooms` = "3 sao da nang" → khách sạn theo nơi + số sao, mỗi nơi hạng rẻ nhất; "tàu 2n1đ ha long" → tàu ngủ đêm.
  `find_tour_days { query, cityCode }` = tìm ngày trong mọi tour mẫu, cả trong nội dung (`src/lib/mcp/tour-days.ts`); chép vào báo giá bằng `set_quote_services` `days[].fromTour` (tiêu đề, nội dung, bữa, nơi nghỉ, ảnh; dịch vụ không tự thêm).
  `set_quote_services { quoteId, days, add, remove }` (cần quyền Ghi) nhận mã dịch vụ + ngày, tên chương trình, lời mở đầu, nội dung từng ngày (`days[].content`): số lượng, loại xe, giá vốn, số ngày nước / tips, bữa sáng tính bằng đúng hàm của bảng tick, rồi lưu qua `save_quote`
  (nên cùng quyền, cùng chống ghi đè); không đụng điều khoản. Mã = 8 ký tự đầu của id dịch vụ. Trả về các dòng, giá / khách, chỗ còn thiếu, dòng chưa có giá, xe nội thị Sapa còn thiếu (`localTrips`, bỏ qua bằng `skipCars`), ngày chưa có dịch vụ, và các cảnh báo giá như màn soạn (`priceNotes`: giá năm cũ, chưa có giá Tết, dịp lễ nhà xe cộng %, chưa VAT, 2 guide 1 ngày, dịch vụ sai nơi, phụ thu cuối tuần chỉ ghi trong hợp đồng). Tìm phòng kèm `terms` = điều khoản hợp đồng của khách sạn đó. `guests` đổi số khách (tính lại dòng đang có), `custom` ghi dịch vụ danh mục chưa có thành dòng tự nhập giá 0 để sales điền. `price_sheet` kèm `rules` = lưu ý ở danh mục. Test `tests/mcp-quote-pricing-db.test.ts`.
- Tool đọc chat Pancake (`src/lib/mcp/chat-tools.ts`, loader nối ở `route.ts`): `list_leads` (hội thoại như trang Pancake Leads — lọc NEW / DONE / IGNORED / ALL,
  có `query` thì tìm trong DB bằng `chatSearchSql` như ô tìm của trang, mọi trạng thái trừ khi nêu `status`) và `get_chat` (tin nhắn theo `conversationId` hoặc mọi hội thoại gắn 1 request, tối đa 300 tin gần nhất). Mặc định 300 tin, kèm tag; hội thoại chưa từng tải tin cũ thì tự tải từ Pancake (`ensureHistory`) sau khi kiểm quyền. Hội thoại cũ chưa có trong app: `list_leads` tìm theo tên trong danh bạ (`onPancake`), `get_chat` với `pancakeRef` tải đúng cuộc đó về.
  Quyền như giao diện: `chatLeadScope` (Quản lý: mọi hội thoại; Sales: hội thoại Pancake gán cho mình + chat của chuyến mình phụ trách), chat đã gắn request theo `canViewChat`;
  Marketing không xem. Không trả SĐT / email khách; số điện thoại / email trong nội dung tin bị che (`maskContacts`). Test `tests/mcp-chat.test.ts`.
- Hộ chiếu: `fill_passports` cho **app** đọc ảnh ở Drive hoặc trong chat Pancake (`source: "chat"`) rồi lưu vào danh sách đoàn; AI chỉ nhận số lượng — [PASSPORT.md](PASSPORT.md). `get_chat` vẫn chỉ trả loại tệp, không trả link ảnh.
- Thêm thao tác mới: viết spec trong `action-specs.ts` + 1 dòng trong `RUN` (`actions.ts`); test `tests/mcp-actions.test.ts`.

## Bật / tắt

- Feature flag **`features.mcp`** — Quản trị › Tính năng › "Kết nối AI qua MCP". **Mặc định TẮT.**
- Tắt: `/api/mcp` trả 403 cho mọi token; trang *Kết nối AI* không tạo được token mới. Token cũ giữ nguyên, bật lại là dùng tiếp.
- Bật: menu tài khoản (góc dưới thanh bên) có mục **Kết nối AI** (`/ai-connect`).

## Token cá nhân (`app.api_token`, `db/0129_api_token.sql`, `db/0130_api_token_issue.sql`)

- **Chỉ Quản trị cấp** token, ở `/ai-connect` › "Cấp token cho người dùng": chọn người dùng (vai trò phải được bật Đọc), đặt tên
  (vd. "Claude Desktop máy công ty"), hạn dùng (mặc định 90 ngày, tối đa 365 — tính từ lúc nhận). Người dùng không tự tạo token.
- Cấp xong là dòng **chờ nhận** (`token_hash` null, chưa dùng được). Người dùng mở `/ai-connect` › "Token chờ bạn nhận" › **Nhận token**:
  lúc này app mới sinh token `emo_…` và **hiện 1 lần** cho chính người đó (kèm cấu hình Claude điền sẵn). Quản trị không bao giờ thấy token;
  DB chỉ lưu SHA-256 + vài ký tự đầu để nhận diện. Chưa nhận sau 30 ngày → hết hạn (`issueApiToken`, `claimApiToken` trong `src/lib/auth/api-token.ts`).
- Mỗi người tối đa **5 token còn hiệu lực** (kể cả chờ nhận); mỗi máy / ứng dụng nên dùng 1 token riêng.
- Token chạy dưới quyền **hiện tại** của người nhận: đổi vai trò là phạm vi đổi theo; khoá tài khoản → mọi token / kết nối AI bị thu hồi (mở lại phải kết nối lại).
- Không cấp / nhận được token khi đang "đăng nhập thay" (Quản trị đăng nhập thay không lấy được token của người dùng).
- **Thu hồi**: người dùng thu hồi token của mình; Quản trị thấy và thu hồi được token của mọi người, kể cả token chờ nhận. Có hiệu lực ngay.
- Nhật ký (`audit_log`): `entity = 'api_token'` (issue / claim / revoke); mỗi lần AI gọi tool: `entity = 'mcp'`, `entity_id` = id token,
  `action` = tên tool, `detail.args` = tham số. Cột `last_used_at` cập nhật tối đa 5 phút / lần.

## Kết nối bằng OAuth (connector tùy chỉnh) — `db/0131_oauth.sql`, `src/lib/auth/oauth.ts`

Không cần token, không cài gì trên máy; connector gắn với tài khoản Claude nên có trên mọi máy, bản web và điện thoại.

- **Claude** (web / Desktop / điện thoại): Settings › Connectors › *Add custom connector* → dán `https://<domain production>/api/mcp`.
  Gói Team / Enterprise có thể chỉ chủ tổ chức thêm được.
- **ChatGPT**: bật Developer mode → thêm connector → dán cùng địa chỉ, chọn xác thực OAuth.
- Claude / ChatGPT mở trang `/oauth/authorize` của app: chưa đăng nhập thì đăng nhập (xong tự quay lại), rồi bấm **Cho phép**.
- **Ai kết nối được**: mọi người dùng đang hoạt động có vai trò được bật **Đọc** (Quản trị › Tính năng) — không cần Quản trị cấp.
  Không kết nối được khi đang "Đăng nhập thay". Mức Đọc / Ghi vẫn theo vai trò, kiểm mỗi lần gọi.
- Mỗi kết nối là 1 dòng `api_token` có `client_id` (cột Token hiện **OAuth**), thu hồi ở `/ai-connect` như token thường.
  Kết nối lại cùng ứng dụng → kết nối cũ tự thu hồi. Không tính vào giới hạn 5 token Quản trị cấp.
- Hạn: access token 1 giờ (`token_hash`, `access_expires_at`), refresh token xoay vòng mỗi lần làm mới (`refresh_hash`, dùng lại token cũ
  → bị từ chối). Kết nối không làm mới quá 90 ngày thì hết hạn (`expires_at`), dùng thường xuyên thì tự gia hạn.
- Luồng kỹ thuật (OAuth 2.1 + PKCE S256, như đặc tả MCP):
  1. `POST /api/mcp` không token → 401 `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/api/mcp"`.
  2. `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728) → `/.well-known/oauth-authorization-server` (RFC 8414).
  3. `POST /api/oauth/register` — đăng ký client động (RFC 7591), bảng `app.oauth_client`. Mặc định client công khai (PKCE);
     xin `client_secret_post` / `client_secret_basic` thì cấp secret. `redirect_uri` chỉ nhận claude.ai, claude.com, chatgpt.com, chat.openai.com và http://localhost (`redirectTarget` trong `src/lib/auth/oauth.ts`; thêm ứng dụng khác thì thêm ở đó); tên hiện cho người dùng lấy theo nơi nhận quyền. MCP tắt thì không nhận đăng ký; cron hằng ngày xoá ứng dụng bỏ không.
  4. `GET /oauth/authorize` (`src/app/oauth/authorize/page.tsx`, server action `answerOAuth`): kiểm client + redirect_uri khớp đã đăng ký
     (yêu cầu sai → báo lỗi tại trang, không chuyển đi), PKCE S256 bắt buộc, `resource` (nếu có) phải là `/api/mcp` của app.
     Cho phép → mã dùng 1 lần, 10 phút (`app.oauth_code`). Từ chối → `error=access_denied`.
  5. `POST /api/oauth/token`: `authorization_code` (kiểm code_verifier, redirect_uri, client) và `refresh_token`.
- Quay lại sau đăng nhập: `/api/oauth/login?next=…` lưu cookie `emo_return` 15 phút; đăng nhập mật khẩu / Google / demo / đổi mật khẩu
  xong thì chuyển về đó (`src/lib/auth/return-to.ts` — chỉ nhận `/oauth/authorize?…`).
- Nhật ký: `entity = 'mcp'`, action `oauth_allow` / `oauth_deny` (trang cho phép), `oauth_connect` (đổi mã thành công).
- Middleware đăng nhập bỏ qua `api/oauth`, `oauth/` (trang tự xử lý đăng nhập) và `.well-known` (đường dẫn có dấu chấm).
- Test: `tests/oauth-db.test.ts`.

## Cài bằng token (Claude Desktop / Claude Code)

Trang `/ai-connect` hiện sẵn 2 đoạn cấu hình (đã điền địa chỉ và token ngay lúc nhận token). Chỉ dùng **domain production**
(bản preview có Vercel SSO chặn).

**Claude Code** (terminal):

```bash
claude mcp add --transport http emoasia https://<domain-production>/api/mcp --header "Authorization: Bearer <token>"
```

**Claude Desktop** — máy cần Node.js. Settings › Developer › Edit Config, thêm vào `claude_desktop_config.json`, rồi thoát hẳn và mở lại:

```json
{
  "mcpServers": {
    "emoasia": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<domain-production>/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

(`mcp-remote` làm cầu nối từ Claude Desktop tới server HTTP; token để trong `env` để tránh lỗi dấu cách trong `args` trên Windows.)

## Tool

| Tool | Nội dung | Ai dùng được |
|---|---|---|
| `whoami` | Người dùng, vai trò, phạm vi được xem, ngày hôm nay | Mọi người |
| `search_requests` | Tìm request theo tên (không dấu cũng được), mã, email, SĐT, quốc tịch; lọc trạng thái, ngày nhận | Ai xem được request (sales: của mình) |
| `get_request` | Chi tiết request: yêu cầu khách, follow-up, ghi chú nội bộ, báo giá (nếu bật `quotes`), tài liệu | như trên |
| `follow_ups_due` | Request cần follow-up hôm nay / quá hẹn + đã báo giá chưa đặt lịch | như trang Follow-up (trừ Marketing) |
| `search_bookings` | Tìm booking; lọc trạng thái, ngày khởi hành; giá / đã thu / còn thu nếu được xem tài chính booking đó | Ai xem được booking |
| `get_booking` | Chi tiết booking: người phụ trách, ghi chú điều hành, chuyến bay, dịch vụ + trạng thái NCC (`ops.view`), tài chính + lịch thu (`canSeeProfit`) | như trên |
| `upcoming_departures` | Booking khởi hành trong N ngày tới (mặc định 14) + số dịch vụ chưa xác nhận | như trên |
| `today_tasks` | Việc cần làm — cùng logic trang Hôm nay (`todayTasks`); tối đa 12 dòng mỗi loại + `countByKind` | Mọi người |
| `receivables` | Công nợ phải thu theo booking, quá hạn (cùng logic trang Tài chính, `receivables()`) | `finance.view_all`: toàn công ty; Sales: booking của mình |
| `create_request` (ghi) | Tạo request mới: tên khách, liên hệ, quốc tịch, ngày đến, số khách / ngày, nguồn (phải có trong danh sách), yêu cầu; sales phụ trách (mặc định mình) | `request.create`; giao cho người khác cần `request.assign` |
| `add_follow_up` (ghi) | Ghi 1 lần follow-up: feedback, ngày (mặc định hôm nay), hẹn lần sau | Người sửa được request đó |
| `add_internal_note` (ghi) | Ghi chú nội bộ vào request **hoặc** booking (chỉ thêm) | Người xem được request / booking đó |
| `send_team_email` (gửi) | Gửi thư nội bộ từ email công ty của mình tới người dùng / team trong app (không nhận địa chỉ tự do) | Vai trò được **Ghi**; cần cờ *Gửi email từ app* |
| `list_tasks` `get_task` (đọc) · `create_tasks` `update_task` `delete_task` (ghi) | Module Công việc — [TASKS.md](TASKS.md). Chỉ khai báo khi bật cờ `tasks`. `delete_task` là ngoại lệ của quy tắc không xoá qua AI | Điều hành, sales, quản lý; theo đúng việc người đó thấy |

### Lịch gửi tổng hợp việc

Trong Claude / ChatGPT, tạo tác vụ theo lịch dùng connector này, vd.: *"Mỗi sáng 8:00 (giờ Việt Nam), lấy today_tasks và upcoming_departures, viết bản tổng hợp ngắn và gửi bằng send_team_email cho OPS, tiêu đề 'Việc hôm nay <ngày>'. Không đưa số tiền."* Cho phép tool `send_team_email` chạy không hỏi trong công cụ đặt lịch. Dữ liệu trong thư là những gì **người sở hữu kết nối** xem được — chọn người nhận và nội dung theo đó. `today_tasks` trả tối đa 12 dòng mỗi loại việc.

Quy tắc dữ liệu:
- Lọc quyền bằng đúng các hàm của giao diện (`src/lib/rbac.ts`); không thấy = báo "không tìm thấy (hoặc không có quyền)".
- **Không trả** email, số điện thoại của khách, thông tin hộ chiếu / danh sách tên khách (chỉ số lượng). Email / SĐT chỉ dùng để tìm. Trong ô chữ tự do (tin nhắn, ghi chú, follow-up) thì che bằng `maskContacts` (`src/lib/mcp/mask.ts`, giữ ngày, giờ, số tiền, mã booking); AI gửi ghi lại chữ đã che thì từ chối (`hasHidden`).
- Kết quả có chữ do khách / người ngoài viết kèm `notice: FROM_OUTSIDE`; `run_action` khai `destructiveHint` để Claude / ChatGPT hỏi người dùng trước khi chạy.
- Mỗi kết quả có `url` mở thẳng trang trong app.
- Dữ liệu tool trả về được gửi sang nhà cung cấp AI của người dùng — công ty cần chấp thuận trước khi bật.

## Kỹ thuật

- `src/app/api/mcp/route.ts`: `@modelcontextprotocol/sdk`, `WebStandardStreamableHTTPServerTransport` **stateless**
  (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) — mỗi POST tạo server mới, hợp với Vercel serverless. GET / DELETE trả 405.
  Không qua middleware đăng nhập (`api/mcp` nằm trong danh sách loại trừ của `src/middleware.ts`).
- Thứ tự kiểm tra: flag `mcp` → token (`bearerToken` + `verifyApiToken`: chưa thu hồi, chưa hết hạn — kết nối OAuth: access token chưa quá 1 giờ —, tài khoản hoạt động), vai trò bật Đọc (`aiAccessFor`). Cột `api_token.scope` hiện không dùng.
- Tool ghi chạy trong transaction (`sql().tx`), xong thì `revalidatePath`. Test: `tests/mcp-write-db.test.ts` (PGlite).
- `src/lib/mcp/server.ts`: khai báo tool + hướng dẫn cho AI; `src/lib/mcp/tools.ts`: hàm thuần (user + `db()` → JSON), test trong
  `tests/mcp-tools.test.ts`, `tests/mcp-server.test.ts` (client SDK thật qua InMemoryTransport); token: `src/lib/auth/api-token.ts`,
  `tests/api-token-db.test.ts`.
- Thêm tool: viết hàm trong `tools.ts` / `write-tools.ts` (kiểm quyền như giao diện, không trả thông tin liên hệ / giấy tờ), đăng ký ở `server.ts`, thêm test.

## Có thể làm tiếp

- Tool thống kê (doanh thu / request theo sales, theo tháng) dùng lại logic trang Tổng quan.
- Khung chat AI trong app dùng lại cùng bộ tool (`tools.ts`).
