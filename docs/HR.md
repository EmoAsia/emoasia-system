# Module Nhân sự (HR)

Module độc lập, merge thẳng vào `main`
(báo giá, điều hành O1–O3…), chỉ dùng lại đăng nhập, `app_user`, hoa hồng / KPI có sẵn trên main.

Thay cho: Google Form **Leave System** (đơn nghỉ) và folder **Payslips** (mỗi tháng 1 file, mỗi nhân viên 1 tab + tab Dashboard).

## Tách biệt để dễ merge

| Thành phần | Vị trí |
| --- | --- |
| Migration | `db/0100_hr.sql`, `db/0101_hr_kpi.sql` (số 01xx để luôn chạy sau mọi migration của develop) |
| Domain (hàm thuần, có test) | `src/lib/hr/domain.ts`, `tests/hr.test.ts` |
| Quyền | `src/lib/hr/access.ts` (không sửa bảng quyền chung `rbac.ts`) |
| Đọc / ghi DB, dữ liệu demo | `src/lib/hr/repo.ts`, `src/lib/hr/seed.ts` |
| Server actions | `src/app/actions/hr.ts` |
| Trang | `src/app/(app)/hr/**` |
| Chạm vào code chung | Chỉ thêm nhóm menu "Nhân sự" trong `(app)/layout.tsx` + 3 icon trong `app-sidebar.tsx` |

## Bảng

- `hr_employee`: hồ sơ (gắn tuỳ chọn với tài khoản đăng nhập), phòng ban, chức danh, bậc, ngày vào làm / hết thử việc,
  lương cơ bản, mức hưởng (%), lương đóng bảo hiểm, người phụ thuộc, số ngày phép năm, tài khoản ngân hàng.
- `hr_leave`: đơn nghỉ: loại (Phép năm / Nghỉ ốm / Không lương / Việc riêng có lương), từ–đến, nửa ngày đầu/cuối, số ngày,
  lý do, bàn giao công việc, trạng thái (Chờ duyệt / Đã duyệt / Từ chối / Đã huỷ), người duyệt.
- `hr_leave_adjustment`: cộng / trừ phép theo năm (phép tồn năm trước, phép thưởng…).
- `hr_payroll`: bảng lương tháng (`YYYY-MM`), công định mức, trạng thái Nháp → Đã chốt → Đã trả.
- `hr_payslip`: phiếu lương: **bản chụp** thông tin nhân viên + mọi khoản tại thời điểm tạo, nên sửa hồ sơ sau này không làm đổi phiếu cũ.

## Quy tắc

- **Ngày làm việc**: thứ Hai → thứ Bảy. Công định mức tháng = số ngày T2–T7 (vd. 12/2026 = 27). Ngày lễ: sửa tay số ngày trên đơn.
- **Phép năm**: tích luỹ `số ngày phép/năm ÷ 12` mỗi tháng làm việc. Vào làm sau ngày 15 thì không tính tháng đó.
  - "Còn dùng được" = đã tích luỹ + điều chỉnh − đã dùng.
  - "Cuối năm" = cả năm + điều chỉnh − đã dùng.
  - Xin phép năm vượt mức cuối năm sẽ bị chặn; phần dư phải chọn loại "Không lương".
  - Đơn vắt qua năm mới: mỗi năm trừ phần ngày của năm đó.
- **Nửa ngày**: nghỉ sáng và nghỉ chiều cùng ngày là 2 đơn không trùng nhau. Số ngày sửa tay không lớn hơn số ngày làm việc trong khoảng.
- **Nghỉ trừ lương**: Không lương + Nghỉ ốm (BHXH chi trả), chia theo tháng nếu đơn kéo qua 2 tháng.
- **Lương thực tế** = Lương cơ bản × Mức hưởng × (Công định mức − ngày nghỉ trừ lương) / Công định mức.
- **Gross** = lương thực tế + phụ cấp + thưởng KPI + hoa hồng + review MXH + thưởng cuối năm + điều chỉnh khác.
- **Khấu trừ** = bảo hiểm (10,5% × lương đóng BH) + thuế TNCN (nhập tay; app chưa tự tính thuế). **Thực lĩnh** = Gross − Khấu trừ.
- **BH công ty đóng** = 21,5% × lương đóng BH (BHXH 17,5% gồm TNLĐ-BNN · BHYT 3% · BHTN 1%; không gồm KPCĐ) — lưu theo phiếu lương (`employer_insurance`), không trừ vào lương; là chi phí công ty, vào báo cáo Kết quả kinh doanh theo phòng ban. **Chi phí công ty** = Gross + BH công ty đóng.
- **Tạo bảng lương** lấy sẵn:
  - ngày nghỉ trừ lương, phép năm đã dùng trong tháng và số phép còn lại;
  - hoa hồng của tour kết thúc trong tháng (chính + hỗ trợ), theo trang Hoa hồng & KPI;
  - thưởng KPI: chỉ cho nhân viên bật **"Được thưởng KPI"** trong hồ sơ (có gắn tài khoản). Doanh thu KPI = land tour VN + quốc tế (không tính vé máy bay) của booking chốt trong tháng mà người đó là sales chính; sales hỗ trợ chỉ chia hoa hồng, không chia doanh thu KPI. Thưởng vào lương chính của tháng chốt booking.

  Nếu số liệu thay đổi khi bảng lương còn là nháp, xoá nháp rồi tạo lại.

- **Trạng thái bảng lương** chỉ đi từng bước Nháp ↔ Đã chốt ↔ Đã trả; sửa phiếu / xoá bảng kiểm tra lại trạng thái trong transaction (`lockPayroll`), xin nghỉ khoá hồ sơ rồi đọc lại đơn (`lockLeaves`).

## Quyền

| | Nhân viên | Sales Manager | Quản lý / Quản trị |
| --- | --- | --- | --- |
| Xin nghỉ, xem số dư phép, huỷ đơn chưa nghỉ | ✓ | ✓ | ✓ |
| Xem phiếu lương của mình (khi đã chốt) | ✓ | ✓ | ✓ |
| Duyệt đơn nghỉ | | Phòng Sales | Mọi phòng |
| Lịch nghỉ | | Phòng Sales | Mọi phòng |
| Hồ sơ nhân viên, điều chỉnh phép, tạo đơn hộ | | | ✓ |
| Bảng lương, sửa / chốt / đánh dấu đã trả, xuất Excel | | | ✓ |

Không ai tự duyệt đơn của chính mình.

## Màn hình

- `/hr` **Của tôi**: số dư phép, đơn nghỉ của tôi, nút Xin nghỉ, phiếu lương.
- `/hr/leaves` **Nghỉ phép**:
  - đơn chờ duyệt, kèm cảnh báo người cùng phòng nghỉ trùng ngày và số phép còn;
  - lịch nghỉ theo tháng (nhân viên × ngày);
  - danh sách đơn trong tháng.

  Menu có số đơn chờ.
- `/hr/employees` **Nhân viên**: hồ sơ, thử việc, phép còn, điều chỉnh phép.
- `/hr/payroll` **Bảng lương**: các tháng trong năm, tổng thực lĩnh theo phòng ban × tháng (thay tab Dashboard), nút tạo lương tháng trước / tháng này.
- `/hr/payroll/[id]`: bảng lương tháng, sửa từng phiếu khi còn nháp, chốt, đã trả, xuất Excel.
- `/hr/payslips/[id]`: phiếu lương song ngữ theo mẫu A–D đang dùng; in / lưu PDF.

## Dữ liệu

- Demo / local tự tạo hồ sơ giả từ tài khoản demo (lương hư cấu).
- Production bắt đầu trống: Quản lý nhập hồ sơ ở `/hr/employees`.
- **Không** đưa lương / dữ liệu nhân sự thật vào repo.

## Để sau

- Tự tính thuế TNCN (giảm trừ bản thân + người phụ thuộc, biểu thuế luỹ tiến).
- Ngày lễ trong năm.
- Nhập lịch sử từ sheet Payslips / Leave System.
- Gửi phiếu lương qua email.
