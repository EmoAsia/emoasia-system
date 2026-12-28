# Vòng đời booking (12/2026)

## Trạng thái

`booking.status` chỉ lưu **ACTIVE | CANCELLED** (db/0166). Mọi chặng khác suy ra, không ai sửa tay:

| Hiện trên màn | Lấy từ | Code |
|---|---|---|
| Giữ chỗ · hạn dd/mm | `hold_until` có giá trị | `isHolding` — `src/lib/domain/booking-state.ts` |
| Chưa cọc · Cọc chờ xác nhận · Đã cọc | tiền khách đã xác nhận (`paid`), khoản sales báo chưa xác nhận (`awaiting`, bỏ khoản "Chưa thấy tiền") | `depositState` — `src/lib/domain/booking-state.ts` |
| Chưa gửi điều hành · Đang điều · Hoàn tất | `ops_status` | `bookingColumn` — `booking-list.ts` |
| Đang đi · Đã về | ngày đến / ngày về | `bookingColumn` |

Huỷ khoản cọc duy nhất thì booking tự về Chưa cọc; khách trả đủ một lần cũng là Đã cọc. Khoản chờ xác nhận không bị báo Quá hạn thu.

## Giữ chỗ (db/0187)

Điều hành thường phải giữ phòng / tàu trước khi khách cọc. Hộp thoại *Tạo booking* (từ request hoặc tạo tay) có ô tick **Giữ chỗ** (tắt sẵn): thay ô Ngày chốt bằng *Giữ chỗ tới ngày* (từ hôm nay, không sau ngày đến). Booking giữ chỗ vẫn gửi điều hành, đặt NCC, soạn invoice, gửi chương trình như thường, nhưng **chưa phải booking chốt**:

- **Một hàm quyết định doanh số**: `isSale(b)` = không huỷ và không giữ chỗ. Doanh thu chốt, booking chốt, KPI, thưởng, hoa hồng, còn phải thu, công nợ, dòng tiền dự kiến, Lãi tour, khách cũ / khách mới, MCP `receivables` đều hỏi hàm này; chỗ mới tính doanh số cũng phải dùng, không so `status` trực tiếp. Đợt thanh toán của booking giữ chỗ không bao giờ là Quá hạn (`customerAr`).
- **Request gốc** không thành Đã chốt: giữ trạng thái đang theo, hẹn follow-up = hạn giữ (đã hẹn sớm hơn thì giữ), hiện *Đang giữ chỗ* ở Requests. Không đóng được request khi booking còn giữ.
- **Hết giữ chỗ** (`closeHold`, `src/lib/data/booking-hold.ts`): có tiền khách đã xác nhận (gọi trong `recordTxn` và bước Kế toán xác nhận; ngày chốt = ngày tiền về), hoặc bấm **Chốt** ở đầu trang booking (ngày chốt = hôm đó). Request thành Đã chốt, điều hành được báo. Khoản sales mới báo chưa làm hết giữ chỗ.
- **Gia hạn**: menu ⋯. Hẹn của request và hạn cọc trên invoice nháp dời theo (`moveHold`). Dời ngày đến sớm hơn hạn giữ thì hạn giữ lùi về ngày đến (`capHold`, trong `applyTripChange` nên sửa booking, dời tour, import đều đúng).
- **Huỷ khoản tiền đã làm booking tự chốt** (ghi nhầm booking) mà không còn khoản nào đã xác nhận: booking trở lại giữ chỗ với hạn cũ, request đang theo lại, sales và điều hành được báo (`reopenHold`, gọi trong `voidTxns`). Sales đã bấm Chốt, đã đến ngày hoặc tour đã hoàn tất thì giữ nguyên.
- **Sắp / quá hạn**: *Giữ chỗ* trong Khách cần liên hệ của sales (trước 3 ngày), *Nhả chỗ* trong Việc cần làm của điều hành (từ ngày quá hạn, khi còn dịch vụ đang giữ / đặt). Khách đã báo trả, chờ Kế toán thì thôi nhắc. App không tự huỷ.
- **Huỷ** dùng luồng huỷ bên dưới; request trở lại đang mở, hẹn hôm nay, đóng hay theo tiếp do sales. Khôi phục thì trở lại giữ chỗ (tiền đã xác nhận trong lúc huỷ thì thành booking chốt).
- Chưa chốt thì không Hoàn tất tour được. Bookings: lọc *Giữ chỗ* ở Cần xử lý hoặc bộ lọc Booking; Board có cột Giữ chỗ.

## Huỷ booking

Menu ⋯ đầu trang booking › *Huỷ booking* — sales phụ trách, Sales Manager, Quản lý, Quản trị (`canEditBookingSales`); Kế toán và điều hành không. Lý do bắt buộc (`cancel_reason`), **phí huỷ khách chịu** (`cancel_fee`, theo tiền tệ booking, điền sẵn = số khách đã trả, không quá số đó). Trong một transaction (`src/app/actions/booking-cancel.ts`):

1. Dịch vụ chưa gửi NCC (và khách tự đặt) → Huỷ luôn; dòng đã gửi / giữ / đặt / có tiền → **Cần huỷ** (`ops_service.pending_action = CANCEL`): điều hành huỷ với NCC, bấm *Đã huỷ* kèm phí huỷ, hoặc *Đã huỷ hết, không phí*. Chưa gửi điều hành thì huỷ hết. Tình trạng cũ giữ ở `booking.cancel_undo`.
2. Đề nghị thanh toán chờ lập lệnh: gỡ khoản của booking này (hết khoản → Từ chối); lệnh đã lập → báo Kế toán dừng (`dropFromRequests`). Kế toán không lập được lệnh cho khoản đã huỷ; tiền lỡ đi rồi thì *Đã chi* có xác nhận riêng, thành trả thừa NCC.
3. Báo điều hành, sales, Kế toán (khi khách đã trả tiền). Việc *Booking huỷ* hiện ở Dashboard của điều hành tới khi huỷ xong với NCC.

**Phí huỷ NCC** (chủ app quyết 26/12/2026, db/0193): hồ sơ NCC có *Chính sách huỷ* theo mốc "còn dưới N ngày tới ngày dùng → % thành tiền" (`supplier.cancel_policy`, `src/lib/domain/cancel-policy.ts`; mốc gần hơn không được rẻ hơn). Hộp huỷ dịch vụ điền sẵn phí theo mốc của hôm huỷ, ghi rõ cách tính, sửa được (`cancelFeeOf`); dịch vụ NCC chưa xác nhận hoặc NCC chưa có chính sách thì điền số đã trả. *Đã huỷ hết, phí …* ghi một lần theo phí của từng dòng. Hộp Huỷ booking của sales cho biết phí NCC dự kiến; phí khách chịu vẫn nhập tay.

Số tiền sau huỷ (`cancelMoney`, `bookingFinance`): doanh thu = phí huỷ (không quá số đang giữ), **phải hoàn khách** = đã thu − phí huỷ (`finance.refundDue`), không còn đợt phải thu, không tính KPI / hoa hồng. Lãi tour, Báo cáo tháng tính booking huỷ vào **tháng huỷ** (`tourMonth`). Link khách `/p`, `/i`, `/v` và phiếu guide `/g` báo đã huỷ. Request gốc vẫn `WON` nhưng không tính là chốt được (`markCancelled` + `isWon`).

Bấm lại ⋯ › *Lý do & phí huỷ* để sửa. Import không huỷ / khôi phục booking có sẵn.

**Khôi phục**: dòng còn Cần huỷ và dòng huỷ luôn trở lại như trước; dòng đã huỷ xong với NCC về Chưa đặt. Code đã cấp cho booking khác thì phải đổi code trước. Đề nghị hoàn tiền huỷ còn chờ lập lệnh tự rút, đã lập lệnh thì báo Kế toán dừng.

**Hoàn tất** booking huỷ: cho phép khi không còn dòng Cần huỷ và không còn tiền khách chờ xác nhận (không cần có dịch vụ nào).

## Khoá

- Tour **đã hoàn tất** hoặc booking **đã huỷ** (`saleLock`): ngày, số khách, giá, tỷ giá, ngày chốt khoá với mọi vai trò; tên, liên hệ, ghi chú vẫn sửa. Đã hoàn tất thì không huỷ được. Muốn sửa: *Mở lại* tour / *Khôi phục*.
- Khoản chi / thu gắn booking đã hoàn tất: không ghi, không huỷ (`saveTxn`, `voidTxn`).
- **Ngày chốt** (`closedAtError`): không ở tương lai; sales chỉ lùi 7 ngày, quản lý lùi tự do.
- **Tỷ giá booking** lệch quá 5% tỷ giá công ty: cảnh báo ngay ở ô nhập và sau khi lưu, không chặn (`fxDriftText`).
- **Sửa đè nhau**: form Sửa gửi kèm giá trị lúc mở (`was`); ô không đổi lấy theo bản mới nhất, ô mình đổi mà người khác cũng vừa đổi thì báo lỗi ở ô đó (giá và tiền tệ, ngày đến và ngày đi tính theo nhóm).

## Phiếu điều tour: quy tắc nghiệp vụ (rà 12/2026, db/0175)

- **Đổi dịch vụ sau khi gửi** (`otherService`, `src/lib/domain/booking-form.ts`): đổi *loại* hoặc *tên* là dịch vụ khác, không giữ NCC, giá, mã đặt chỗ cũ. Dòng chưa đặt: phiếu tự bỏ các ô đó và báo điều hành "Chọn lại NCC, giá". Dòng đã đặt: *Đã đổi* mở hộp thoại để nhập NCC, giá, code, tình trạng mới (`resolveChange`). Chỉ sửa hoa thường / dấu / khoảng trắng thì vẫn là dịch vụ đó.
- **Dòng đã có tiền** (đã chi hoặc đang đề nghị): không đổi được NCC / guide ở mọi chỗ (`guardedServiceUpdate`, `src/lib/data/pay-guard.ts`) vì công nợ suy NCC từ dòng dịch vụ. Huỷ dòng đó (kèm Phí huỷ nếu có) rồi thêm dòng mới. Mọi chỗ sửa dòng dịch vụ gọi `stillOperating` (`src/lib/data/ops-sheet.ts`) trước: khoá booking rồi mới khoá dòng.
- **NCC trả lời trong lúc điều hành đang sửa**: form Sửa gửi kèm giá trị lúc mở (`statusWas`, `bookingRefWas`, `holdUntilWas`); ô không đụng tới thì giữ bản mới của NCC, tự đổi tình trạng thì báo tải lại.
- **Đổi tình trạng nhiều dòng**: dòng đã huỷ, Cần huỷ, NCC từ chối, phí huỷ được bỏ qua và báo tên kèm lý do.
- **Dòng Cần đổi / Cần huỷ**: không gửi lại yêu cầu, NCC không xác nhận qua link cũ được; nút *Tin cho NCC* soạn sẵn tin đổi / huỷ kèm mã đặt chỗ.
- **Hoàn tất tour**: hộp thoại hiện doanh thu, chi phí, lãi sẽ chốt; dòng còn giá 0 (không tính khách tự đặt, phí huỷ) phải tick *Miễn phí / đã gồm* — server kiểm lại, AI gửi `zeroOk`.
- **Giờ** (`start_time`) ở Booking form và phiếu; **Lái xe** (`driver_info`) ở dòng xe; **Chốt lại NCC** (`reconfirmed_at`) đánh dấu ở nhãn tình trạng hoặc thanh chọn nhiều dòng, tự mất khi đổi NCC / ngày / giờ / số lượng.
- **Việc cần làm** (`ops-tasks.ts`): còn xa thì *Chưa gửi NCC* (2 ngày từ lúc nhận), *NCC chưa trả lời* (2 ngày từ lúc gửi); ≤ 7 ngày *Chưa xác nhận*; ≤ 14 ngày *Thiếu chỗ nghỉ* (`nightGaps`); ≤ 3 ngày *Chốt lại NCC*; *Kế toán từ chối* đề nghị chưa gửi lại. Đêm khách tự lo thì thêm dòng Khách sạn, tick *Khách tự đặt*.
- **Đón / tiễn hôm nay, ngày mai** ở khối Điều hành của Dashboard: `transfersOn` (`board.ts`).
- **Hạn chốt dịch vụ**: booking mới = ngày đến − số ngày ở Thông số kinh doanh (mặc định 7, `defaultCutOff`), dời theo ngày tour.
- **Booking form do sales và quản lý soạn** (`canRequestServices`); điều hành xem bản đã gửi, thêm dịch vụ thì thêm thẳng ở phiếu. Chỉ đổi ghi chú chung hoặc số khách vẫn gửi cập nhật được; không đổi gì thì server từ chối.

## Giấy tờ gửi khách, guide, NCC (12/2026)

Dữ liệu chung: `bookingDocData` (`src/lib/booking-docs.ts`) — mỗi ngày gồm chương trình của bản chính + dịch vụ ở Phiếu điều tour; bỏ dòng đã huỷ, đang Cần huỷ, phí huỷ.

- **Xác nhận cuối** `/v/<token>` (tiếng Anh): chương trình từng ngày, khách sạn mỗi đêm (tên, hạng phòng, địa chỉ, SĐT, mã đặt), chuyến bay, giờ đón, lái xe, guide, số gọi khẩn, số tiền còn lại (trừ khoản chờ Kế toán xác nhận). Không in chữ tiếng Việt của phiếu: tên lấy từ hồ sơ NCC / tên tiếng Anh ở danh mục (`customerNames`). Dòng chưa chắc chắn (`isSure`) ghi *to be confirmed*. Chương trình làm ngoài app: nút *View full itinerary* + loại dịch vụ mỗi ngày.
- Gửi khách bằng mẫu tin có `{{voucher_link}}` (mẫu *Pre-departure*); chưa bật link thì hộp soạn tin có nút *Tạo link xác nhận cuối*. Tin có link → tự đánh dấu *đã gửi xác nhận cuối* (`recordMessage`). Tạo / tắt link: điều hành phụ trách, sales chính, sales hỗ trợ, quản lý.
- **Phiếu guide** `/g/<token>`: mỗi phân công một link (`resource_assignment.guide_token`, nút *Gửi phiếu* ở Guide & tài xế) — chỉ những ngày người đó đi, có số lượng, ghi rõ *Bạn trả / Công ty trả* cho bữa ăn, vé; gỡ phân công thì link tắt. Link *Phiếu guide cả đoàn* dùng khi guide do NCC cử.
- **Yêu cầu đặt** `/s/<token>` và tin gửi NCC: xe có chuyến bay trong ngày + khách sạn đón / trả, khách sạn có chia phòng (`requestExtras`); vé máy bay, tàu, du thuyền có ngày sinh + hộ chiếu khách (chỉ trên link). NCC xác nhận cả loạt bằng một mã, nhà xe tự điền lái xe (tính là đã nhận lịch). Điều hành nhận một tin gộp cho mỗi kiểu trả lời của một NCC.
- **Đề nghị thanh toán** từ phiếu: chọn lẫn NCC thì chia theo NCC, gửi một lần (`createPaymentRequests`, một transaction); chọn *Cọc* tự điền % ở hồ sơ NCC. **Trả nhà cung cấp**: vai trò Ops mặc định xem khoản của booking mình phụ trách.

## Sinh nhật khách trong tour

`src/lib/domain/birthday.ts`: tính từ ngày sinh trong danh sách đoàn (đọc từ hộ chiếu, dán, gõ) và ngày tour mỗi lần xem, nên đổi ngày tour là đúng ngay. Sinh 29/02 thì năm thường tính 28/02.

- Danh sách khách: biểu tượng bánh + ngày + tuổi cạnh tên. Phiếu điều tour (cả bản in) và phiếu guide `/g`: mục Sinh nhật.
- Bookings: List hiện trong cột Lưu ý + lọc nhanh *Có sinh nhật* (từ hôm nay trở đi); Calendar có biểu tượng bánh đúng ô ngày, tên + tuổi khi rê chuột hoặc bấm thanh tour. Đã bấm Xong thì nhạt đi.
- Việc cần làm của điều hành (Dashboard): nhắc trước 5 ngày (`BIRTHDAY`). Bấm **Xong** ở phiếu điều tour thì thôi nhắc: `traveller.birthday_done` (db/0206) lưu ngày sinh nhật đã chuẩn bị, rơi sang ngày khác thì nhắc lại.
- Vừa lưu ngày sinh rơi vào tour thì điều hành phụ trách được báo; tour chưa gửi điều hành thì báo lúc gửi.
