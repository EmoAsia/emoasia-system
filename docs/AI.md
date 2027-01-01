# Các nút AI trong app (Claude API)

| Nút | Ở đâu | Gửi gì | Effort |
|---|---|---|---|
| Đọc hộ chiếu, Đọc vé | Danh sách khách, Chuyến bay ([PASSPORT.md](PASSPORT.md)) | 1 ảnh / PDF | medium |
| AI tạo request | Pancake chat ([INTEGRATIONS.md](INTEGRATIONS.md)) | đoạn chat + tour mẫu nhiều ngày + nguồn request | low |
| AI soạn tin | Ô trả lời Pancake (Leads, mục Chat của request / booking) | đoạn chat + thông tin chuyến + tên tour mẫu + 3 mẫu tin để lấy giọng | medium |
| AI lên chương trình | Báo giá, tab Chương trình (DESIGN.md D21) | yêu cầu khách + chương trình đang soạn + tiêu đề và tên điểm đi (`daySights`) từng ngày của tour mẫu | medium |
| AI tính giá | Báo giá, tab Tính giá (DESIGN.md D21) | chương trình + yêu cầu khách + bảng giá `priceSheet`; AI gọi công cụ nhiều lượt | medium |
| Tạo và báo giá bằng AI | Pancake Leads (form tạo request), request chưa có báo giá | nối các lượt trên + soạn ngày tour mẫu không có + soạn tin báo giá (`src/lib/ai/quote-chain.ts`) | medium |

Lời dặn cố định ở `src/lib/ai/*`, chữ gửi đi dựng bằng hàm thuần ở `src/lib/domain/` (`lead-fill`, `quote-ai`, `service-suggest`). Model chọn ở Quản trị › Tích hợp.

## Quy ước

- **Việc nào code làm chắc được thì không hỏi AI**: SĐT / email lấy bằng biểu thức, loại xe theo số khách, số lượng, giá, đêm chưa có khách sạn; chương trình trống + đã chọn tour + khách không yêu cầu gì khác thì lấy nguyên tour (`planWithoutAi`).
- **Khoá dùng lại kết quả** (`aiKey`) phải gồm model + lời dặn + chữ gửi đi + mã thật. Thiếu một thứ thì sửa lời dặn hoặc đổi model xong bấm lại vẫn ra kết quả cũ (lỗi đã gặp 12/2026).
- **AI tính giá dùng chung công cụ với MCP** (`src/lib/ai/quote-services.ts`): cùng `priceSheet` / `planServices` và khuôn tham số `src/lib/mcp/quote-tool-schema.ts`, chạy trên bản nháp tạm `ToolCtx.draft`, không ghi báo giá, không đụng dòng sales đã chọn. Lời dặn `PRICING_SYSTEM` chỉ nói cách làm việc; quy tắc tính giá nằm ở `rules` / `terms` / `notes` của công cụ, sửa ở đó thì MCP và nút cùng đổi. Tối đa 10 lượt / 100 giây, hết giờ thì trả phần đã chọn (`partial`). AI kết thúc bằng `finish`: chỗ đã đoán + câu cần sales trả lời. Bộ ca thử so với giá sales chạy qua MCP bằng model Opus; đổi model của nút thì phải thử lại.
- **Báo giá trọn chuỗi** (`src/lib/data/ai-quote.ts`, bảng `app.ai_quote_run`, db/0214): chạy trong `after()` dưới tên người bấm (`actAs`), trang gọi phải có `maxDuration = 300`; màn hỏi lại 3 giây một lần (`useAiQuote`), xong thì báo chuông. Mỗi bước lưu vào báo giá nháp, dừng giữa chừng vẫn còn phần đã làm. Khác nút lẻ: AI tính giá được đổi mọi dòng (`priceDraft` với `free`) vì dòng đang có chép từ tour mẫu, và được chọn khách sạn khi khách không nêu, nhưng phải hỏi lại sales. Khách có yêu cầu riêng thì `writeDays` soạn ngày trống và sửa câu chữ ngày chép từ tour mẫu (tour ghép → tour riêng, giờ bay…), không đổi nơi nghỉ; nút lẻ *AI lên chương trình* vẫn không viết chữ nào. Hoạt động phụ chưa có giá mà khách không yêu cầu (`finish.extras`) bị bỏ cả dòng giá lẫn câu chữ và báo sales (`dropExtras`); `droppableExtras` chỉ cho bỏ vé / phụ thu tự nhập 0đ khi ngày đó còn vé hoặc tour khác, và AI được nhắc dùng lại gói tự nhập có giá của tour mẫu trước (`swappedOut`).
- **Đoàn từ 5 khách làm tour riêng** (`src/lib/domain/private-tour.ts`, người dùng chốt 12/2026): lên chương trình, tính giá, sửa câu chữ và MCP cùng theo; báo giá còn tour ghép trên bộ thì có cảnh báo để AI tự đổi. Tàu Hạ Long / Lan Hạ trong ngày, cano đảo, xe lên Sapa, food tour, cooking class vẫn ghép.
- **Tin báo giá** (`MESSAGE_SYSTEM`): xác nhận chuyến, mỗi ngày một dòng, giá mỗi người theo cỡ nhóm (không tổng tiền, không tên khách sạn trừ khi khách hỏi), kết bằng đúng một câu dễ trả lời. Đo trên chat 12/2026: độ dài, danh sách bao gồm, nêu số sao không làm khách trả lời nhiều hơn; gửi nhanh và nhắn lại hôm sau thì có. Câu hỏi cuối tin là giả thuyết, chưa có số liệu: đo lại khi sales đã dùng.
- **Tin báo giá chỉ dùng số tiền của báo giá**: thiếu khách sạn hoặc có dịch vụ 0đ thì tin không ghi giá và không cho khoá bản; báo giá đổi sau khi soạn thì nhắc soạn lại (`samePrice`); số tiền lạ trong tin bị báo (`amountsOff`). Hội thoại là comment công khai thì không soạn tin.
- **Cắt phần thừa, không cắt phần cần**: nội dung ngày gửi tới 2.000 ký tự; chat dài thì bỏ tin của trang trước tin của khách.
- **Pancake**: chưa tải tin cũ thì nút tự tải trước khi hỏi AI (không tốn token).
- **Prompt caching chỉ ở AI tính giá** (bảng giá gửi lại mỗi lượt trong cùng một lần bấm; `cached` trong `audit_log` = phần đọc từ cache). Nút hỏi một lượt thì chưa dùng: ghi cache đắt hơn 25% và chỉ giữ 5 phút, cần khoảng 20 lần bấm / giờ cùng một nút mới có lãi. Xem lại khi lượng dùng tăng.

- **AI soạn tin nhằm lấy đủ 5 thông tin lọc khách**: ngày đến, số ngày, số khách, vé máy bay, email / WhatsApp (`replyFacts`), vừa trả lời vừa tư vấn, mỗi tin hỏi 1–2 điều; xin liên hệ sớm vì phần lớn khách dừng sau vài tin. Nhiều khách tưởng package có ngày cố định hoặc gồm vé: AI nói rõ ngày đi do khách chọn, giá chưa gồm vé máy bay quốc tế, rồi mới hỏi ngày; khách chưa có vé thì đề nghị báo giá kèm vé và hỏi bay từ đâu (sales tính giá vé, AI không nêu giá vé); khách chưa có ngày thì gợi ý 2–3 khoảng thời gian (bài đăng / chat ghi ngày cố định thì theo đó). Đã có vé = nhãn *Khách nóng*. Liên hệ do code kiểm (chỗ che trong tin khách, hồ sơ request), AI chỉ biết có / chưa. Đã chốt booking thì bỏ phần này.
- **AI soạn tin chỉ viết nháp** (`draftChatReply`, `src/lib/domain/chat-reply.ts`): điền vào ô trả lời, sales đọc, sửa rồi tự bấm Gửi (`sendChatReply`). Không có đường nào để AI tự gửi. Lời dặn cấm tự đưa ra giá, cọc, chỗ trống, link; `draftWarnings` so lại số tiền, phần trăm, link trong nháp với dữ liệu đã gửi AI và báo ngay dưới ô. Cam kết bằng chữ ("còn phòng") thì code không bắt được, sales phải đọc.

## Đo

`audit_log`: `passport_scan`, `ticket_scan`, `lead_ai_fill`, `chat_ai_reply`, `quote_ai_plan`, `quote_ai_days`, `quote_ai_services`, `quote_ai_message` ghi `model`, `input`, `output`, `thinking`; đọc giấy tờ có `flags` (số ô bị đánh dấu cần xem lại) để so chất lượng model; chat có `chars` (độ dài đoạn chat). Muốn nói chat dài hay ngắn thì đọc `chars`, không suy từ token.

```sql
select action, detail->>'model' as model, count(*), round(avg((detail->>'input')::int)) as vao, round(avg((detail->>'output')::int)) as ra,
       round(avg((detail->>'flags')::numeric / nullif((detail->>'found')::int, 0)), 2) as o_can_xem_moi_giay_to
  from app.audit_log where detail ? 'input' group by 1, 2 order by 1, 2;
```

## Vòng thử bằng tình huống thật (12/2026)

- 22 tình huống khách thật (Pancake) chạy qua MCP, so với giá sales đã báo cho chính các khách đó. AI hay cao hơn vì **tự lên khách sạn 4 sao** và **thêm cả miền** vì một điểm khách nhắc. Quy tắc mặc định nằm ở `HOTEL_RULE` / `LEAN_RULE` (`src/lib/domain/private-tour.ts`), dùng chung cho MCP và nút trên web: sửa ở đó, không chép vào prompt khác.
- `set_quote_services` nhận `startDate`, `numDays`: báo giá của request chưa có ngày / số ngày không phải gửi lại cả bản qua `save_quote`.
- `price_sheet` tìm theo loại phòng (`family da nang`), không trả dòng phụ thu / giường tập thể như một phòng; tuyến ít dùng đi tới nơi ngoài chương trình chỉ ghi mã nơi.
- 6 vòng, 79 ca (12/2026). Từ vòng 3 giá thường lệch báo giá thật của sales trong khoảng 12%. Chạy lại khi sửa prompt / công cụ: lấy tình huống từ chat, giấu giá sales với phiên thử, so sau. Danh mục còn thiếu: Nha Trang, Đà Lạt – Mũi Né (vé, chặng xe), Hà Giang (khách sạn, vé, tour mẫu).

## Báo giá trọn chuỗi: một lần bấm và cờ riêng (12/2026)

- *Tạo và báo giá bằng AI* ở Pancake Leads tự đọc chat điền ô còn trống (`aiFill(true)`, không đọc lại khi đã đọc), rồi tạo request và báo giá. Thiếu ngày đến / số khách / số ngày thì dừng, chưa tạo request.
- Cờ `aiQuote` (`aiQuoteEnabled`, cần cả `aiAssist`): bật / tắt riêng nút này và *Báo giá bằng AI* ở request; server cũng kiểm. Kết quả đã chạy vẫn xem được khi tắt.
- Thẻ kết quả ghi số khách, ngày đi, số ngày ở dòng đầu để thấy ngay AI đọc đúng chưa.
