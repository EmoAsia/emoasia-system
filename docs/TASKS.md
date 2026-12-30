# Công việc

Việc giao tay hoặc ghi từ ngoài vào qua API / MCP. App chỉ lưu và hiện: không đọc Google Drive, không tự tạo hay tự đóng việc.

| Khác với | Ở đâu |
|---|---|
| *Việc cần làm* ở Dashboard, tool `today_tasks` | App tự tính từ dữ liệu, không lưu |
| Hẹn follow-up khách | Follow-up của request |
| Việc còn lại của phiếu điều tour | `booking.ops_todo` |

Cờ `tasks` (Quản trị › Tính năng), mặc định tắt: tắt thì ẩn menu, `/tasks` trả 404, API trả 403, MCP không khai báo tool. API / MCP cần thêm cờ `mcp`.

## Giao diện

- **`/tasks`**, ngay dưới Dashboard (cả ở menu gọn): bảng `DataTable` như Requests / Bookings. Người thấy cả hai team có tab Điều hành · Sales · Đã xong; người khác Còn lại · Đã xong (30 ngày). Việc ở team kia có nhãn team.
- Cột: Đoàn (tên khách, code tour, ngày đến, link phiếu) · Việc · Hạn · Người phụ trách; Trạng thái ẩn sẵn. Điện thoại: thẻ, đoàn ở dòng đầu.
- Nhóm theo Hạn (Quá hạn · Hôm nay · Ngày mai · 2–3 ngày tới · Không có hạn · Sắp tới — `taskGroup`, giờ Việt Nam, theo hạn của việc chứ không theo ngày khách đến) hoặc Đoàn (đoàn có việc gấp nhất trước). *Sắp tới* = hạn sau 3 ngày: đóng sẵn ở cuối, chỉ hiện số việc, bấm để mở; đang tìm / lọc thì mở (`RowGroup.folded` của `DataTable`). Lọc theo người phụ trách, đoàn, trạng thái, khoảng hạn; bấm tiêu đề cột để sắp xếp.
- Tick là lưu ngay, *Mở lại* trong thông báo góc màn hoặc bỏ tick ở Đã xong. Menu ⋯: Sửa, Nhận việc / Rời việc, Đang làm, Chuyển sang team kia, Xoá. Không có ô chọn nhiều dòng: hai ô tick trên một dòng dễ bấm nhầm.
- Số trên menu = việc chưa xong quá hạn + hôm nay người đó thấy (`dueTaskCount`).
- Booking: việc chưa xong của booking hiện ở panel phải › Việc cần làm, kể cả khi chưa gửi điều hành.
- Sửa chỉ ghi ô vừa đổi so với lúc mở form; người khác vừa đổi cùng ô thì báo lại, không đè.

## Dữ liệu — `app.work_task` (db/0202)

Tiêu đề, chi tiết, link · `status` TODO / DOING / DONE · `team` OPS / SALES · người phụ trách: nhiều người, trộn được sales và điều hành (bảng `work_task_assignee`; trống = việc chung của team), trạng thái chung nên một người tick là xong · hạn (ngày, giờ Việt Nam) · booking / request (không bắt buộc) · `external_ref`.
Hạn là ngày phải xong việc, không phải ngày khách đến. Không nạp vào `db()` vì số dòng tăng mãi: đọc qua `src/lib/data/work-tasks.ts`.

## Quyền (`src/lib/rbac.ts`)

| Vai trò | Xem, sửa, đổi trạng thái | Giao cho người khác, xoá việc người khác tạo |
|---|---|---|
| Quản trị, Quản lý | Mọi việc | Mọi việc |
| Ops Manager | Việc OPS | Việc OPS |
| Ops | Việc OPS | Không (tự vào / rời việc) |
| Sales Manager | Việc SALES | Việc SALES |
| Sales | Việc giao cho mình, việc mình tạo | Không |
| Khác | Không dùng được | |

- Ai cũng thấy việc mình tạo và việc giao cho mình, kể cả ở team kia. Người tạo xoá được việc của mình.
- **Cùng booking** (`canSeeTasksOf`): sales chính, sales hỗ trợ, điều hành phụ trách, Ops Manager, Sales Manager và quản lý thấy hết việc gắn booking đó, kể cả của team kia. Chỉ xem: tick, sửa, xoá vẫn theo bảng trên. Hiện ở panel booking và khi lọc API theo `booking` (`canEdit = false`), không lẫn vào danh sách việc của mình và số trên menu.
- Không gửi `assigneeIds`: việc có booking tự về sales chính (team SALES) hoặc điều hành phụ trách (team OPS); người đó đã khoá / rời team thì để trống. `[]` = chủ ý chưa giao. `both: true` = việc cần cả hai bên: giao cho cả sales chính và điều hành phụ trách của booking.
- Đổi `team`: chỉ giữ người thuộc team mới (trừ khi gửi kèm danh sách mới); việc chưa có người nhận thì báo quản lý của team nhận.
- Thông báo: chỉ người mới được thêm; một lần ghi nhiều việc thì mỗi người một tin. Mọi thao tác ghi `audit_log` (`entity = 'work_task'`), xoá thì giữ nội dung cũ ở đó.

## REST

Xác thực `Authorization: Bearer <token>`: cùng token, cờ `mcp` và mức Đọc / Ghi theo vai trò với MCP ([MCP.md](MCP.md)). Ghi cần vai trò được bật **Ghi**.

| | |
|---|---|
| `GET /api/v1/tasks` | Lọc `team` `status=TODO,DOING` `assignee` (id / `me` / `none`) `booking` `request` `externalRef` `dueFrom` `dueTo` `updatedSince` `query`; trang `limit` (tối đa 200, mặc định 50) `offset`. Trả `{ total, count, offset, tasks }` |
| `POST /api/v1/tasks` | Một việc, hoặc `{ "tasks": [...] }` tối đa 100 (một việc sai thì không tạo việc nào); cùng hạn thì hiện theo thứ tự gửi, nên gửi việc gấp trước. 201 có việc mới, 200 mọi mã đã có |
| `GET /api/v1/tasks/:id` | |
| `PATCH /api/v1/tasks/:id` | Chỉ ô có gửi mới đổi, `null` = xoá ô. `assigneeIds` thay cả danh sách |
| `DELETE /api/v1/tasks/:id` | |

```bash
curl -X POST https://<domain-production>/api/v1/tasks \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"team":"OPS","title":"Đặt vé máy bay","dueDate":"2027-01-10","booking":"EA27-0001","externalRef":"phieu-1:ve-1"}'
```

Lỗi: `{ "error": { "code", "message", "details"? } }`; gửi nhiều việc thì `details` = mọi việc sai (`index` đếm từ 0, `message`) với 400 dữ liệu sai · 401 token · 403 quyền / cờ tắt · 404 không có hoặc không được xem · 409 `externalRef` đã dùng ở việc mình không xem được.

## MCP

`list_tasks` · `get_task` · `create_tasks` · `update_task` · `delete_task`: cùng tham số, cùng kết quả với REST. Khai báo tham số một chỗ ở `src/lib/domain/work-task.ts`.
SĐT, email, số hộ chiếu trong tiêu đề / chi tiết bị che khi trả ra ngoài; gửi lại chữ đã che thì bị từ chối.

## Tác vụ ghi việc định kỳ

1. `list_tasks` lấy việc đã ghi lần trước và trạng thái.
2. So với dữ liệu nguồn: việc mới thì `create_tasks`, việc đổi thì `update_task`, việc nguồn đã xong thì `update_task` sang DONE.
3. Mỗi việc đặt `externalRef` cố định theo **file và dòng nguồn**, không theo code tour (code đổi khi đổi ngày, số khách). Gửi lại mã cũ thì app trả việc đã có nguyên trạng, không mở lại việc người dùng đã làm xong.

## Code

`src/lib/data/work-tasks.ts` (nghiệp vụ, dùng chung) · `src/lib/mcp/task-tools.ts` (dạng trả ra ngoài) · `src/lib/task-rest.ts` + `src/app/api/v1/tasks` (REST) · `src/lib/auth/api-caller.ts` (xác thực chung với `/api/mcp`) · `src/app/actions/work-tasks.ts` + `src/app/(app)/tasks` (giao diện). Test: `tests/work-task-db.test.ts` (API, MCP, quyền), `tests/work-task-ui-db.test.ts` (action, menu).
