# Đọc hộ chiếu, vé máy bay bằng AI

Booking › Danh sách khách › **Đọc hộ chiếu**: lấy ảnh / PDF hộ chiếu, AI đọc, người xem lại rồi mới lưu vào danh sách đoàn. Cờ `passportScan` (Quản trị › Tính năng), mặc định tắt.

## Luồng

1. Nguồn ảnh: **Google Drive** (app tự tìm thư mục có tên chứa code tour, không dùng số booking; không thấy thì gợi ý tối đa 5 thư mục gần giống — so chữ bằng code, không dùng AI: tên khách bắt buộc trùng, rồi mã sales, ngày đi, số ngày, số khách; nhận cả kiểu viết liền `300327S5ALICE`; `folderScore` — hoặc gõ tên thư mục / dán link, luôn do người dùng chọn: tên thư mục không có code vẫn mở được, có nhắc kiểm tra đúng đoàn) hoặc **tải lên** (ảnh / PDF, nhiều file). Có thư mục con hay file tên hộ chiếu / passport thì chỉ chọn sẵn các file đó.
2. Mỗi file gọi `POST /api/bookings/<id>/passports`, 4 file một lúc. Route chứ không phải server action vì server action chạy lần lượt. Ảnh thu còn 2000px; app **không lưu ảnh**.
3. Claude chép chữ in + 2 dòng MRZ (`src/lib/ai/passport.ts`), **code kiểm lại** (`src/lib/domain/passport.ts`):
   - Số hộ chiếu, ngày sinh, ngày hết hạn có chữ số kiểm tra trong MRZ: đúng thì lấy số trong MRZ, sai hoặc mất MRZ thì tô vàng.
   - Ngày cấp (`passport_issued`, db/0204) không có trong MRZ: chỉ báo khi trống hoặc vô lý (trước ngày sinh, sau ngày hết hạn, ở tương lai).
   - Tên không có chữ số kiểm tra: so tên in với tên trong MRZ, khác thì tô vàng. Hộ chiếu có ô *Middle name* riêng (Philippines): ghép vào cuối tên (họ + tên + middle name); MRZ có thể không có phần này nên không kiểm được, cần nhìn ảnh.
4. Xem lại cạnh ảnh, sửa, chọn *Khách mới* hoặc *Cập nhật: <khách>* (tự ghép theo số hộ chiếu / tên), bấm **Lưu** → `savePassports`: ô trống không xoá số cũ, trùng số hộ chiếu trong đoàn thì bỏ qua, điều hành được báo.

**Không đọc lại thứ đã đọc** (mỗi lần đọc là một lần trả tiền): đóng hộp thoại khi chưa Lưu thì kết quả còn tới khi rời trang; file Drive đã lưu ghi *Đã lưu* và không chọn sẵn. Muốn đọc nữa thì bấm **Đọc lại** ở file đó hoặc trên thẻ hộ chiếu (kết quả mới thay kết quả cũ, đọc lỗi thì giữ kết quả cũ). App chỉ nhớ khoá file (`id:md5`, `audit_log` action `passport_saved`), không nhớ kết quả đọc; ảnh thay mới thì khoá đổi, tính là file mới. Ảnh tải từ máy lên không được nhớ.

Quyền: người sửa được danh sách khách (`canEditTravellers`). Mỗi lần đọc ghi `audit_log` (`passport_scan`: số hộ chiếu tìm thấy, model, token — không có dữ liệu hộ chiếu).

## Tự điền qua MCP (`fill_passports`)

`run_action { action: "fill_passports", args: { bookingId } }` — `fillPassports` trong `src/app/actions/passports.ts`: app tự lấy ảnh ở thư mục Drive mang code tour, đọc, kiểm MRZ rồi lưu, **không có người xem ảnh trước**. AI gọi chỉ nhận số lượng; tên, số hộ chiếu, tên file không ra khỏi app.

- Chỉ tự lưu khi **không có ô vàng nào** và chắc chắn là ai (`planFill`): khớp khách có sẵn, hoặc khách mới khi đoàn còn thiếu người và không có khách chưa có hộ chiếu nào trùng một chữ trong tên. Khách đã có số hộ chiếu khác thì không ghi đè; hộ chiếu hết hạn trước ngày đi (hay là bản cũ) thì không lưu.
- Còn lại đếm vào `review`, người xem ở nút Đọc hộ chiếu (file vẫn được chọn sẵn). App nhớ khoá các file này (`audit_log` action `passport_fill`, `tried`) nên gọi lại không trả tiền đọc lần nữa.
- Mỗi lần gọi đọc 5 file, `remaining` = còn lại. Không có thư mục đúng code tour thì trả `folders` gần giống để người dùng chọn.
- Ngày cấp và middle name không có trong MRZ: soát lại trước khi đặt vé.

### Từ chat Pancake (`source: "chat"`)

`run_action { action: "fill_passports", args: { bookingId, source: "chat" } }` đọc ảnh / PDF **khách gửi** trong các hội thoại gắn với request của booking (`chatDocs`, `src/lib/data/chat-docs.ts`). Cùng cách kiểm MRZ, cùng quy tắc tự lưu, cũng chỉ trả số lượng; ảnh không gửi cho AI gọi và app không lưu ảnh. Cần thêm quyền xem chat (`canViewChat`).

- Tin mới đọc trước, mỗi lần 5 ảnh. Chat không có tên file để lọc nên ảnh không phải hộ chiếu cũng tốn một lần đọc (không đọc lại lần hai); cả đoàn đã có số hộ chiếu thì dừng.
- Khách quay lại: chỉ lấy tin từ lúc chuyến trước kết thúc phần chat (`chat_conversation_request.until`), để hộ chiếu người đi chuyến cũ không vào đoàn mới.
- `reviewAt` = giờ gửi (UTC) của tin có hộ chiếu cần xem: mở mục Chat, lưu ảnh rồi tải lên ở nút Đọc hộ chiếu (nút này chưa lấy ảnh từ chat).
- `unavailable` = link ảnh Facebook hết hạn hoặc không mở được: tải lại lịch sử chat, link mới thì app thử lại.

## Vé máy bay

Booking › Danh sách khách › Chuyến bay › **Đọc vé**: cùng cách lấy file, hàng đợi, Đọc lại như hộ chiếu (`travellers/doc-scan.tsx`, `src/lib/data/scan-route.ts`), cùng cờ `passportScan`.

1. Drive: chọn sẵn file có tên / nằm trong thư mục con tên vé máy bay (*Flight ticket*, *FLIGHT HCMC - HN*); *Bus ticket* thì không (`looksTicket`). Không có file như vậy thì không chọn sẵn gì.
2. `POST /api/bookings/<id>/tickets` → Claude chép từng chặng (`src/lib/ai/ticket.ts`), code kiểm (`src/lib/domain/ticket.ts`): thiếu / sai dạng, vé không in năm (lấy năm gần ngày tour), không in ngày đến, chỉ in tên thành phố → tô vàng. Chặng không chạm Việt Nam bỏ qua. Loại chuyến suy từ sân bay.
3. Nhiều vé cùng mã chuyến + cùng ngày gộp một dòng, cộng hành khách và PNR. Tên trên vé ghép với danh sách đoàn (viết liền, đảo họ tên, thiếu middle name); không ghép được thì báo, không đoán.
4. **Lưu** → `saveFlights`: chuyến đã có thì cập nhật (giữ ghi chú), trùng thì bỏ qua, bên điều hành / sales được báo.

Vé **không có mã kiểm tra** như MRZ: đọc nhầm 08:30 thành 08:50 thì app không biết, phải đối chiếu với vé.

## Cài đặt

1. Claude Console: tạo API key, đặt hạn mức chi. Vercel → Environment Variables: `ANTHROPIC_API_KEY` (Sensitive). Model chọn ở Quản trị › Tích hợp, thẻ AI (đọc hộ chiếu và đọc vé chọn riêng; mặc định Haiku — `settings.aiModels`, `aiModelFor`).
2. Drive (không bắt buộc, không có thì chỉ tải lên): Google Cloud → bật **Google Drive API** ở project của service account Gmail (`GOOGLE_SERVICE_ACCOUNT_JSON`). Chia sẻ thư mục gốc chứa các thư mục code tour cho email service account (xem ở Quản trị › Tích hợp), quyền **Người xem**. Không cần domain-wide delegation.
3. Redeploy, rồi bật cờ.

Service account đọc được **mọi thứ** trong thư mục đã chia sẻ, nên server chỉ mở file nằm dưới thư mục mang code tour của chính booking đó, hoặc dưới thư mục người dùng dán link; thư mục mang code của booking khác luôn bị từ chối.

## Giới hạn

- Chỉ đọc hộ chiếu (MRZ 2 dòng × 44), không đọc thẻ căn cước.
- HEIC: Drive dùng bản JPG Drive dựng sẵn; tải lên thì tuỳ trình duyệt, không mở được thì đổi sang JPG.
- File tải lên tối đa 4 MB sau khi thu nhỏ (PDF không thu nhỏ được), file Drive tối đa 20 MB.
- Đổi code tour trong app mà không đổi tên thư mục thì không tự tìm thấy: chọn trong gợi ý, gõ tên hoặc dán link. Drive tìm theo cả chữ: phải gõ đủ tên.
