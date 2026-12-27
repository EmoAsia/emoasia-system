# Đọc hộ chiếu bằng AI

Booking › Danh sách khách › **Đọc hộ chiếu**: lấy ảnh / PDF hộ chiếu, AI đọc, người xem lại rồi mới lưu vào danh sách đoàn. Cờ `passportScan` (Quản trị › Tính năng), mặc định tắt.

## Luồng

1. Nguồn ảnh: **Google Drive** (app tự tìm thư mục có tên chứa code tour, không dùng số booking; không thấy thì gợi ý tối đa 5 thư mục gần giống — so chữ bằng code, không dùng AI: tên khách bắt buộc trùng, rồi mã sales, ngày đi, số ngày, số khách; nhận cả kiểu viết liền `300327S5ALICE`; `folderScore` — hoặc gõ tên thư mục / dán link, luôn do người dùng chọn: tên thư mục không có code vẫn mở được, có nhắc kiểm tra đúng đoàn) hoặc **tải lên** (ảnh / PDF, nhiều file). Có thư mục con hay file tên hộ chiếu / passport thì chỉ chọn sẵn các file đó.
2. Mỗi file gọi `POST /api/bookings/<id>/passports`, 4 file một lúc. Route chứ không phải server action vì server action chạy lần lượt. Ảnh thu còn 2000px; app **không lưu ảnh**.
3. Claude chép chữ in + 2 dòng MRZ (`src/lib/ai/passport.ts`), **code kiểm lại** (`src/lib/domain/passport.ts`):
   - Số hộ chiếu, ngày sinh, ngày hết hạn có chữ số kiểm tra trong MRZ: đúng thì lấy số trong MRZ, sai hoặc mất MRZ thì tô vàng.
   - Tên không có chữ số kiểm tra: so tên in với tên trong MRZ, khác thì tô vàng. Hộ chiếu có ô *Middle name* riêng (Philippines): ghép vào cuối tên (họ + tên + middle name); MRZ có thể không có phần này nên không kiểm được, cần nhìn ảnh.
4. Xem lại cạnh ảnh, sửa, chọn *Khách mới* hoặc *Cập nhật: <khách>* (tự ghép theo số hộ chiếu / tên), bấm **Lưu** → `savePassports`: ô trống không xoá số cũ, trùng số hộ chiếu trong đoàn thì bỏ qua, điều hành được báo.

**Không đọc lại thứ đã đọc** (mỗi lần đọc là một lần trả tiền): đóng hộp thoại khi chưa Lưu thì kết quả còn tới khi rời trang; file Drive đã lưu ghi *Đã lưu* và không chọn sẵn. Muốn đọc nữa thì bấm **Đọc lại** ở file đó hoặc trên thẻ hộ chiếu (kết quả mới thay kết quả cũ, đọc lỗi thì giữ kết quả cũ). App chỉ nhớ khoá file (`id:md5`, `audit_log` action `passport_saved`), không nhớ kết quả đọc; ảnh thay mới thì khoá đổi, tính là file mới. Ảnh tải từ máy lên không được nhớ.

Quyền: người sửa được danh sách khách (`canEditTravellers`). Mỗi lần đọc ghi `audit_log` (`passport_scan`: số hộ chiếu tìm thấy, model, token — không có dữ liệu hộ chiếu).

## Cài đặt

1. Claude Console: tạo API key, đặt hạn mức chi. Vercel → Environment Variables: `ANTHROPIC_API_KEY` (Sensitive). Đổi model: `PASSPORT_MODEL` (mặc định `claude-sonnet-5-6`).
2. Drive (không bắt buộc, không có thì chỉ tải lên): Google Cloud → bật **Google Drive API** ở project của service account Gmail (`GOOGLE_SERVICE_ACCOUNT_JSON`). Chia sẻ thư mục gốc chứa các thư mục code tour cho email service account (xem ở Quản trị › Tích hợp), quyền **Người xem**. Không cần domain-wide delegation.
3. Redeploy, rồi bật cờ.

Service account đọc được **mọi thứ** trong thư mục đã chia sẻ, nên server chỉ mở file nằm dưới thư mục mang code tour của chính booking đó, hoặc dưới thư mục người dùng dán link; thư mục mang code của booking khác luôn bị từ chối.

## Giới hạn

- Chỉ đọc hộ chiếu (MRZ 2 dòng × 44), không đọc thẻ căn cước.
- HEIC: Drive dùng bản JPG Drive dựng sẵn; tải lên thì tuỳ trình duyệt, không mở được thì đổi sang JPG.
- File tải lên tối đa 4 MB sau khi thu nhỏ (PDF không thu nhỏ được), file Drive tối đa 20 MB.
- Đổi code tour trong app mà không đổi tên thư mục thì không tự tìm thấy: chọn trong gợi ý, gõ tên hoặc dán link. Drive tìm theo cả chữ: phải gõ đủ tên.
