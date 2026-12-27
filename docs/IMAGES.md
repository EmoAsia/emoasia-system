# Kho ảnh chương trình tour

Ảnh trong chương trình (báo giá, booking, tour mẫu) nằm ở Supabase Storage, bucket công khai `tour-images` (db/0205).

- **Thêm ảnh** (ô Nội dung của ngày, `quotes/[id]/day-content.tsx`): dán Ctrl+V, kéo thả, *Chọn ảnh*, hoặc dán link (server chép về kho; không chép được thì giữ link gốc và báo). Bấm vào ảnh để sửa chú thích.
- **Dán đoạn chữ lẫn hình**: Google Docs lấy được hình; Word chỉ đưa đường dẫn `file:///` nên app báo để dán riêng từng hình (`src/lib/domain/pasted-images.ts`). Có chữ kèm ảnh chụp vùng ô (Excel) thì chỉ lấy chữ.
- **Luồng**: trình duyệt thu nhỏ → `POST /api/tour-images` (`canUploadTourImages`) → `src/lib/tour-images.ts` thu còn 1600px, JPG, bỏ EXIF → bucket. Tên file = mã nội dung, cùng ảnh không lưu hai lần. Link vẫn lưu ở cột `image_url` của ngày. Mỗi lần tải ghi `audit_log` (`tour_image`).
- **Không xoá file** khi gỡ ảnh khỏi ngày: báo giá khác, bản đã gửi khách có thể đang dùng. Dọn ảnh thừa: chưa làm.
- **Không đưa vào kho này**: hộ chiếu (app không lưu), chứng từ, bất kỳ giấy tờ nào — ai có link đều xem được.

## Cài đặt

- `SUPABASE_SECRET_KEY` (Vercel, Production + Preview): Supabase › Project Settings › API Keys › Secret keys. Chỉ server đọc.
- `SUPABASE_URL`: không bắt buộc, mặc định suy từ `DATABASE_URL`.
- Trạng thái xem ở Quản trị › Tích hợp. Chưa có khoá thì chỉ dán được link như trước.
