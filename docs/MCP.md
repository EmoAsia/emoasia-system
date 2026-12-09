# Kết nối AI — MCP server (Claude Desktop / Claude Code)

App mở một **MCP server** ở `POST /api/mcp`. Mỗi người tự tạo **token cá nhân**; Claude Desktop / Claude Code dùng token đó
**làm việc thay người tạo token**. AI dùng được gì = **nhóm quyền Quản trị cấp cho vai trò** (bảng bên dưới) ∩ **quyền của vai trò trong app**;
từng request / booking vẫn kiểm quyền như giao diện (sales chỉ thấy của mình…).

Chưa hỗ trợ: connector trên claude.ai web / mobile (cần OAuth), khung chat AI trong app, tạo báo giá / tour mẫu.

## Quyền của AI theo vai trò — Quản trị › Tính năng (bảng "Quyền của AI theo vai trò")

Lưu trong `app.setting.value.mcpScopes` (`{ ROLE: [nhóm…] }`), định nghĩa ở `src/lib/mcp/scopes.ts`. Có hiệu lực ngay với mọi token.

| Nhóm | Tool / phần dữ liệu | Vai trò đặt được (— trong bảng = vai trò không làm được việc này trong app) |
|---|---|---|
| Việc hôm nay | `today_tasks` | Mọi vai trò |
| Request & follow-up | `search_requests`, `get_request`, `follow_ups_due` | Ai xem được request |
| Booking & đoàn sắp đi | `search_bookings`, `get_booking`, `upcoming_departures` | Ai xem được booking |
| Dịch vụ / NCC trong booking | phần dịch vụ trong `get_booking`, số dịch vụ chưa xác nhận trong `upcoming_departures` | Có `booking.view` + `ops.view` |
| Tài chính booking & công nợ | giá / lãi / đã thu / lịch thu trong booking, `receivables` | `finance.view_all` hoặc Sales (booking của mình) |
| **Ghi follow-up** (ghi) | `add_follow_up` | Quản trị, Quản lý, Sales Manager, Sales |
| **Ghi chú nội bộ** (ghi) | `add_internal_note` | Ai xem được request hoặc booking |

- **Chưa lưu lần nào**: mọi nhóm đọc vai trò làm được đều bật, nhóm ghi tắt.
- Tool ngoài nhóm **không được khai báo** với AI (AI không thấy); hàm tool vẫn kiểm nhóm lần nữa (`need()`).
- `whoami` trả danh sách nhóm được cấp. Trang `/ai-connect` hiện "AI của bạn được làm".
- Tool ghi dùng chung hàm ghi với giao diện (`src/lib/data/trip-writes.ts`: `writeFollowUp`, `writeInternalNote`) — cùng quy tắc
  (follow-up chuyển request sang Đang follow-up, hẹn mặc định +3 ngày; ghi chú @Tên → thông báo), kiểm `canEditRequest` / `canSeeTrip`.

## Bật / tắt

- Feature flag **`features.mcp`** — Quản trị › Tính năng › "Kết nối AI qua MCP". **Mặc định TẮT.**
- Tắt: `/api/mcp` trả 403 cho mọi token; trang *Kết nối AI* không tạo được token mới. Token cũ giữ nguyên, bật lại là dùng tiếp.
- Bật: menu tài khoản (góc dưới thanh bên) có mục **Kết nối AI** (`/ai-connect`).

## Token cá nhân (`app.api_token`, `db/0129_api_token.sql`)

- Tạo ở `/ai-connect`: đặt tên (vd. "Claude Desktop máy công ty"), hạn dùng (mặc định 90 ngày, tối đa 365).
  Token dạng `emo_…` **chỉ hiện 1 lần**; DB chỉ lưu SHA-256 + vài ký tự đầu để nhận diện.
- Mỗi người tối đa **5 token còn hiệu lực**; mỗi máy / ứng dụng nên dùng 1 token riêng.
- Token chạy dưới quyền **hiện tại** của người tạo: đổi vai trò là phạm vi đổi theo; tài khoản ngưng hoạt động → token hết dùng được.
- Không tạo được token khi đang "đăng nhập thay".
- **Thu hồi**: người dùng thu hồi token của mình; Quản trị thấy và thu hồi được token của mọi người (cùng trang). Có hiệu lực ngay.
- Nhật ký (`audit_log`): `entity = 'api_token'` (create / revoke); mỗi lần AI gọi tool: `entity = 'mcp'`, `entity_id` = id token,
  `action` = tên tool, `detail.args` = tham số. Cột `last_used_at` cập nhật tối đa 5 phút / lần.

## Cài vào Claude

Trang `/ai-connect` hiện sẵn 2 đoạn cấu hình (đã điền địa chỉ và token ngay sau khi tạo). Chỉ dùng **domain production**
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
- Thứ tự kiểm tra: flag `mcp` → token (`bearerToken` + `verifyApiToken`: chưa thu hồi, chưa hết hạn, tài khoản hoạt động) → nhóm quyền theo vai trò (`aiScopesFor`). Cột `api_token.scope` hiện không dùng (quyền đặt theo vai trò).
- Tool ghi chạy trong transaction (`sql().tx`), xong thì `revalidatePath`. Test: `tests/mcp-write-db.test.ts` (PGlite), `tests/mcp-scopes.test.ts`.
- `src/lib/mcp/server.ts`: khai báo tool + hướng dẫn cho AI; `src/lib/mcp/tools.ts`: hàm thuần (user + `db()` → JSON), test trong
  `tests/mcp-tools.test.ts`, `tests/mcp-server.test.ts` (client SDK thật qua InMemoryTransport); token: `src/lib/auth/api-token.ts`,
  `tests/api-token-db.test.ts`.
- Thêm tool: viết hàm trong `tools.ts` / `write-tools.ts` (gọi `need()` + kiểm quyền như giao diện, không trả thông tin liên hệ / giấy tờ), gán nhóm trong `TOOL_SCOPE` (`scopes.ts`), đăng ký ở `server.ts`, thêm test.

## Có thể làm tiếp

- Tool thống kê (doanh thu / request theo sales, theo tháng) dùng lại logic trang Tổng quan.
- Tool ghi tiếp theo: tạo tour mẫu / báo giá **nháp**.
- OAuth để thêm làm connector trên claude.ai (web / mobile).
- Khung chat AI trong app dùng lại cùng bộ tool (`tools.ts`).
