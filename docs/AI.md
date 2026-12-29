# Các nút AI trong app (Claude API)

| Nút | Ở đâu | Gửi gì | Effort |
|---|---|---|---|
| Đọc hộ chiếu, Đọc vé | Danh sách khách, Chuyến bay ([PASSPORT.md](PASSPORT.md)) | 1 ảnh / PDF | medium |
| AI tạo request | Pancake chat ([INTEGRATIONS.md](INTEGRATIONS.md)) | đoạn chat + tour mẫu nhiều ngày + nguồn request | low |
| AI soạn tin | Ô trả lời Pancake (Leads, mục Chat của request / booking) | đoạn chat + thông tin chuyến + tên tour mẫu + 3 mẫu tin để lấy giọng | medium |
| AI lên chương trình | Báo giá, tab Chương trình (DESIGN.md D21) | yêu cầu khách + chương trình đang soạn + tiêu đề từng ngày của tour mẫu | medium |
| AI tính giá | Báo giá, tab Tính giá (DESIGN.md D21) | chương trình + danh mục rút gọn | medium |

Lời dặn cố định ở `src/lib/ai/*`, chữ gửi đi dựng bằng hàm thuần ở `src/lib/domain/` (`lead-fill`, `quote-ai`, `service-suggest`). Model chọn ở Quản trị › Tích hợp.

## Quy ước

- **Việc nào code làm chắc được thì không hỏi AI**: SĐT / email lấy bằng biểu thức, loại xe theo số khách, số lượng, giá, đêm chưa có khách sạn; chương trình trống + đã chọn tour + khách không yêu cầu gì khác thì lấy nguyên tour (`planWithoutAi`).
- **Khoá dùng lại kết quả** (`aiKey`) phải gồm model + lời dặn + chữ gửi đi + mã thật. Thiếu một thứ thì sửa lời dặn hoặc đổi model xong bấm lại vẫn ra kết quả cũ (lỗi đã gặp 12/2026).
- **Danh mục gửi AI** qua `suggestCatalog`: mỗi tuyến xe một dòng; khách sạn / tàu không có `quote_sort` nên lấy theo tên có trong chương trình, rồi tới nơi tour mẫu đang dùng. Không gửi cả nghìn khách sạn.
- **Cắt phần thừa, không cắt phần cần**: nội dung ngày gửi tới 2.000 ký tự; chat dài thì bỏ tin của trang trước tin của khách.
- **Pancake**: chưa tải tin cũ thì nút tự tải trước khi hỏi AI (không tốn token).
- **Chưa dùng prompt caching**: ghi cache đắt hơn 25% và chỉ giữ 5 phút, cần khoảng 20 lần bấm / giờ cùng một nút mới có lãi. Xem lại khi lượng dùng tăng.

- **AI soạn tin nhằm lấy đủ 4 thông tin lọc khách**: ngày đến, số khách, vé máy bay, email / WhatsApp (`replyFacts`), vừa trả lời vừa tư vấn, mỗi tin hỏi 1–2 điều; xin liên hệ sớm vì phần lớn khách dừng sau vài tin. Nhiều khách tưởng package có ngày cố định hoặc gồm vé: AI nói rõ ngày đi do khách chọn, giá chưa gồm vé máy bay quốc tế, rồi mới hỏi ngày; khách chưa có vé thì đề nghị báo giá kèm vé và hỏi bay từ đâu (sales tính giá vé, AI không nêu giá vé); khách chưa có ngày thì gợi ý 2–3 khoảng thời gian (bài đăng / chat ghi ngày cố định thì theo đó). Đã có vé = nhãn *Khách nóng*. Liên hệ do code kiểm (chỗ che trong tin khách, hồ sơ request), AI chỉ biết có / chưa. Đã chốt booking thì bỏ phần này.
- **AI soạn tin chỉ viết nháp** (`draftChatReply`, `src/lib/domain/chat-reply.ts`): điền vào ô trả lời, sales đọc, sửa rồi tự bấm Gửi (`sendChatReply`). Không có đường nào để AI tự gửi. Lời dặn cấm tự đưa ra giá, cọc, chỗ trống, link; `draftWarnings` so lại số tiền, phần trăm, link trong nháp với dữ liệu đã gửi AI và báo ngay dưới ô. Cam kết bằng chữ ("còn phòng") thì code không bắt được, sales phải đọc.

## Đo

`audit_log`: `passport_scan`, `ticket_scan`, `lead_ai_fill`, `chat_ai_reply`, `quote_ai_plan`, `quote_ai_services` ghi `model`, `input`, `output`, `thinking`; đọc giấy tờ có `flags` (số ô bị đánh dấu cần xem lại) để so chất lượng model; chat có `chars` (độ dài đoạn chat). Muốn nói chat dài hay ngắn thì đọc `chars`, không suy từ token.

```sql
select action, detail->>'model' as model, count(*), round(avg((detail->>'input')::int)) as vao, round(avg((detail->>'output')::int)) as ra,
       round(avg((detail->>'flags')::numeric / nullif((detail->>'found')::int, 0)), 2) as o_can_xem_moi_giay_to
  from app.audit_log where detail ? 'input' group by 1, 2 order by 1, 2;
```
