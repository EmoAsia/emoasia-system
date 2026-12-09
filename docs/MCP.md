# Kết nối AI — MCP server (Claude Desktop / Claude Code)

App mở một **MCP server** ở `POST /api/mcp`. Mỗi người tự tạo **token cá nhân**; Claude Desktop / Claude Code dùng token đó
**làm việc thay người dùng sở hữu token**: AI thấy / làm được **đúng những gì người đó làm được trong app**, trong giới hạn Quản trị đặt cho vai trò.
Mỗi tool kiểm quyền bằng chính các hàm của giao diện (`src/lib/rbac.ts`): sales chỉ thấy request / booking của mình, kế toán thấy công nợ toàn công ty…

Chưa hỗ trợ: connector trên claude.ai web / mobile (cần OAuth), khung chat AI trong app.

## Đọc / Ghi theo vai trò — Quản trị › Tính năng ("Quyền của AI theo vai trò")

Mỗi vai trò có 2 ô, lưu ở `app.setting.value.mcpAccess` (`{ ROLE: { read, write } }`), helper `aiAccessFor` (`src/lib/mcp/access.ts`). Có hiệu lực ngay.

- **Đọc**: AI xem được những gì người dùng xem được. Tắt → token của vai trò đó bị từ chối (403) và không tạo được token mới.
- **Ghi**: AI ghi được những gì người dùng ghi được (cần bật Đọc) — qua 3 tool ghi riêng và cầu nối action bên dưới. Tắt → tool ghi không được khai báo với AI.
- Chưa lưu lần nào: Đọc bật, Ghi tắt. Trang `/ai-connect` hiện "AI của bạn: Tắt / Chỉ đọc / Đọc + ghi".

Tool ghi dùng chung hàm ghi với giao diện (`src/lib/data/trip-writes.ts`: `writeNewRequest`, `writeFollowUp`, `writeInternalNote`) — cùng quy tắc
(request mới trạng thái Mới, trùng SĐT / email gắn khách cũ; follow-up chuyển request sang Đang follow-up, hẹn mặc định +3 ngày; ghi chú @Tên → thông báo),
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
- **Không có trong danh mục** (Quản trị chọn loại trừ): quản trị hệ thống (người dùng, đăng nhập thay, token, tích hợp, tính năng, cài đặt, import),
  **tiền** (thu / chi, sổ quỹ, trả NCC, tài khoản ngân hàng NCC, invoice, quyết toán), **xoá / huỷ** (kể cả đổi trạng thái sang Huỷ — `deny`),
  **nhân sự & lương**; thêm: trả lời khách qua Pancake (gửi ra ngoài) và thao tác hàng loạt (chép giá sang năm sau, tự gắn thành phố).
- Tool đọc phục vụ ghi: `get_quote_for_edit` / `get_tour_for_edit` (đúng dạng `save_quote` / `save_tour` nhận), `search_catalog` (dịch vụ + giá vốn chuẩn),
  `list_items` (id người dùng, tour, thành phố, NCC, guide / tài xế, đoạn nội dung, mẫu tin); `get_request` / `get_booking` trả id báo giá, dịch vụ, khách, chuyến bay.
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
- Token chạy dưới quyền **hiện tại** của người nhận: đổi vai trò là phạm vi đổi theo; tài khoản ngưng hoạt động → token hết dùng được.
- Không cấp / nhận được token khi đang "đăng nhập thay" (Quản trị đăng nhập thay không lấy được token của người dùng).
- **Thu hồi**: người dùng thu hồi token của mình; Quản trị thấy và thu hồi được token của mọi người, kể cả token chờ nhận. Có hiệu lực ngay.
- Nhật ký (`audit_log`): `entity = 'api_token'` (issue / claim / revoke); mỗi lần AI gọi tool: `entity = 'mcp'`, `entity_id` = id token,
  `action` = tên tool, `detail.args` = tham số. Cột `last_used_at` cập nhật tối đa 5 phút / lần.

## Cài vào Claude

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
| `today_tasks` | Việc cần làm — cùng logic trang Hôm nay (`todayTasks`) | Mọi người |
| `receivables` | Công nợ phải thu theo booking, quá hạn (cùng logic trang Tài chính, `receivables()`) | `finance.view_all`: toàn công ty; Sales: booking của mình |
| `create_request` (ghi) | Tạo request mới: tên khách, liên hệ, quốc tịch, ngày đi, số khách / ngày, nguồn (phải có trong danh sách), yêu cầu; sales phụ trách (mặc định mình) | `request.create`; giao cho người khác cần `request.assign` |
| `add_follow_up` (ghi) | Ghi 1 lần follow-up: feedback, ngày (mặc định hôm nay), hẹn lần sau | Người sửa được request đó |
| `add_internal_note` (ghi) | Ghi chú nội bộ vào request **hoặc** booking (chỉ thêm) | Người xem được request / booking đó |

Quy tắc dữ liệu:
- Lọc quyền bằng đúng các hàm của giao diện (`src/lib/rbac.ts`); không thấy = báo "không tìm thấy (hoặc không có quyền)".
- **Không trả** email, số điện thoại của khách, thông tin hộ chiếu / danh sách tên khách (chỉ số lượng). Email / SĐT chỉ dùng để tìm.
- Mỗi kết quả có `url` mở thẳng trang trong app.
- Dữ liệu tool trả về được gửi sang nhà cung cấp AI của người dùng — công ty cần chấp thuận trước khi bật.

## Kỹ thuật

- `src/app/api/mcp/route.ts`: `@modelcontextprotocol/sdk`, `WebStandardStreamableHTTPServerTransport` **stateless**
  (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) — mỗi POST tạo server mới, hợp với Vercel serverless. GET / DELETE trả 405.
  Không qua middleware đăng nhập (`api/mcp` nằm trong danh sách loại trừ của `src/middleware.ts`).
- Thứ tự kiểm tra: flag `mcp` → token (`bearerToken` + `verifyApiToken`: chưa thu hồi, chưa hết hạn, tài khoản hoạt động), vai trò bật Đọc (`aiAccessFor`). Cột `api_token.scope` hiện không dùng.
- Tool ghi chạy trong transaction (`sql().tx`), xong thì `revalidatePath`. Test: `tests/mcp-write-db.test.ts` (PGlite).
- `src/lib/mcp/server.ts`: khai báo tool + hướng dẫn cho AI; `src/lib/mcp/tools.ts`: hàm thuần (user + `db()` → JSON), test trong
  `tests/mcp-tools.test.ts`, `tests/mcp-server.test.ts` (client SDK thật qua InMemoryTransport); token: `src/lib/auth/api-token.ts`,
  `tests/api-token-db.test.ts`.
- Thêm tool: viết hàm trong `tools.ts` / `write-tools.ts` (kiểm quyền như giao diện, không trả thông tin liên hệ / giấy tờ), đăng ký ở `server.ts`, thêm test.

## Có thể làm tiếp

- Tool thống kê (doanh thu / request theo sales, theo tháng) dùng lại logic trang Tổng quan.
- OAuth để thêm làm connector trên claude.ai (web / mobile).
- Khung chat AI trong app dùng lại cùng bộ tool (`tools.ts`).
