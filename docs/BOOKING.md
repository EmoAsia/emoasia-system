# Vòng đời booking (12/2026)

## Trạng thái

`booking.status` chỉ lưu **ACTIVE | CANCELLED** (db/0166). Mọi chặng khác suy ra, không ai sửa tay:

| Hiện trên màn | Lấy từ | Code |
|---|---|---|
| Chưa cọc · Cọc chờ xác nhận · Đã cọc | tiền khách đã xác nhận (`paid`), khoản sales báo chưa xác nhận (`awaiting`, bỏ khoản "Chưa thấy tiền") | `depositState` — `src/lib/domain/booking-state.ts` |
| Chưa gửi điều hành · Đang điều · Hoàn tất | `ops_status` | `bookingColumn` — `booking-list.ts` |
| Đang đi · Đã về | ngày đến / ngày về | `bookingColumn` |

Huỷ khoản cọc duy nhất thì booking tự về Chưa cọc; khách trả đủ một lần cũng là Đã cọc. Khoản chờ xác nhận không bị báo Quá hạn thu.

## Huỷ booking

Menu ⋯ đầu trang booking › *Huỷ booking* — sales phụ trách, Sales Manager, Quản lý, Quản trị (`canEditBookingSales`); Kế toán và điều hành không. Lý do bắt buộc (`cancel_reason`), **phí huỷ khách chịu** (`cancel_fee`, theo tiền tệ booking, điền sẵn = số khách đã trả, không quá số đó). Trong một transaction (`src/app/actions/booking-cancel.ts`):

1. Dịch vụ chưa gửi NCC (và khách tự đặt) → Huỷ luôn; dòng đã gửi / giữ / đặt / có tiền → **Cần huỷ** (`ops_service.pending_action = CANCEL`): điều hành huỷ với NCC, bấm *Đã huỷ* kèm phí huỷ, hoặc *Đã huỷ hết, không phí*. Chưa gửi điều hành thì huỷ hết. Tình trạng cũ giữ ở `booking.cancel_undo`.
2. Đề nghị thanh toán chờ lập lệnh: gỡ khoản của booking này (hết khoản → Từ chối); lệnh đã lập → báo Kế toán dừng (`dropFromRequests`). Kế toán không lập được lệnh cho khoản đã huỷ; tiền lỡ đi rồi thì *Đã chi* có xác nhận riêng, thành trả thừa NCC.
3. Báo điều hành, sales, Kế toán (khi khách đã trả tiền). Việc *Booking huỷ* hiện ở Dashboard của điều hành tới khi huỷ xong với NCC.

Số tiền sau huỷ (`cancelMoney`, `bookingFinance`): doanh thu = phí huỷ (không quá số đang giữ), **phải hoàn khách** = đã thu − phí huỷ (`finance.refundDue`), không còn đợt phải thu, không tính KPI / hoa hồng. Lãi tour, Báo cáo tháng tính booking huỷ vào **tháng huỷ** (`tourMonth`). Link khách `/p`, `/i`, `/v` và phiếu guide `/g` báo đã huỷ. Request gốc vẫn `WON` nhưng không tính là chốt được (`markCancelled` + `isWon`).

Bấm lại ⋯ › *Lý do & phí huỷ* để sửa. Import không huỷ / khôi phục booking có sẵn.

**Khôi phục**: dòng còn Cần huỷ và dòng huỷ luôn trở lại như trước; dòng đã huỷ xong với NCC về Chưa đặt. Code đã cấp cho booking khác thì phải đổi code trước.

**Hoàn tất** booking huỷ: cho phép khi không còn dòng Cần huỷ và không còn tiền khách chờ xác nhận (không cần có dịch vụ nào).

## Khoá

- Tour **đã hoàn tất** hoặc booking **đã huỷ** (`saleLock`): ngày, số khách, giá, tỷ giá, ngày chốt khoá với mọi vai trò; tên, liên hệ, ghi chú vẫn sửa. Đã hoàn tất thì không huỷ được. Muốn sửa: *Mở lại* tour / *Khôi phục*.
- Khoản chi / thu gắn booking đã hoàn tất: không ghi, không huỷ (`saveTxn`, `voidTxn`).
- **Ngày chốt** (`closedAtError`): không ở tương lai; sales chỉ lùi 7 ngày, quản lý lùi tự do.
- **Tỷ giá booking** lệch quá 5% tỷ giá công ty: cảnh báo ngay ở ô nhập và sau khi lưu, không chặn (`fxDriftText`).
- **Sửa đè nhau**: form Sửa gửi kèm giá trị lúc mở (`was`); ô không đổi lấy theo bản mới nhất, ô mình đổi mà người khác cũng vừa đổi thì báo lỗi ở ô đó (giá và tiền tệ, ngày đến và ngày đi tính theo nhóm).
