# Module Nhân sự (HR)

Module độc lập, merge thẳng vào `main`
(báo giá, điều hành O1–O3…), chỉ dùng lại đăng nhập, `app_user`, hoa hồng / KPI có sẵn trên main.

Thay cho: Google Form **Leave System** (đơn nghỉ) và folder **Payslips** (mỗi tháng 1 file, mỗi nhân viên 1 tab + tab Dashboard).

## Code

| Thành phần | Vị trí |
| --- | --- |
| Migration | `db/0100_hr.sql`, `0101_hr_kpi.sql`, `0181_hr_payroll.sql` (lương theo tháng, ngày lễ, dòng thành phần phiếu lương), `0182_payroll_finance.sql` (trả lương → Thu chi) |
| Nghỉ phép, hồ sơ (hàm thuần) | `src/lib/hr/domain.ts`, `tests/hr.test.ts` |
| Tính phiếu lương (hàm thuần) | `src/lib/hr/payroll.ts` (`buildPayslip`, `settlePayslip`), `statutory.ts` (thuế, bảo hiểm theo kỳ hiệu lực), `payroll-check.ts` (Cần xem), `tests/hr-payroll.test.ts` |
| Ghép dữ liệu, ghi bảng lương | `src/lib/hr/payroll-data.ts` |
| Quyền | `src/lib/hr/access.ts` (không sửa bảng quyền chung `rbac.ts`) |
| Đọc DB, dữ liệu mẫu | `src/lib/hr/repo.ts`, `src/lib/hr/seed.ts` (nạp ở lần đọc đầu tiên) |
| Server actions | `src/app/actions/hr.ts` (nghỉ phép, hồ sơ, ngày lễ), `src/app/actions/hr-payroll.ts` (bảng lương); test `tests/hr-db.test.ts` |
| Trang | `src/app/(app)/hr/**`, xuất Excel `src/app/api/hr/payroll/[id]/route.ts`, ngày lễ ở `settings/holiday-list.tsx` |

## Bảng

- `hr_employee`: hồ sơ (gắn tuỳ chọn với tài khoản đăng nhập), phòng ban, chức danh, bậc, ngày vào làm / hết thử việc (+ mức thử việc %) / **ngày làm cuối**,
  cách tính thuế TNCN, người phụ thuộc, số ngày phép năm, ngân hàng. Không còn ô "Đang làm việc": đã nghỉ suy từ ngày làm cuối. Cột `base_salary`, `salary_rate`, `insurance_base`, `active` cũ không dùng nữa.
- `hr_salary`: mức lương **theo tháng áp dụng** (lương cơ bản, lương đóng BH, phụ cấp cố định, phần phụ cấp miễn thuế). Bảng lương tháng nào lấy mức mới nhất không sau tháng đó; cũng là lịch sử lương.
- `hr_leave`: đơn nghỉ: loại, từ–đến, nửa ngày đầu / cuối, số ngày, lý do, người thay (`handover_to_id`) + nội dung bàn giao, trạng thái, người duyệt.
- `hr_leave_adjustment`: cộng / trừ phép theo năm; `kind = CARRY` là phép tồn chuyển sang (mỗi người mỗi năm một dòng).
- `hr_holiday`: ngày lễ công ty nghỉ hưởng lương, nạp sẵn 2026–2027.
- `hr_payroll`: bảng lương tháng (`YYYY-MM`), công định mức, trạng thái Nháp → Đã chốt → Đã trả.
- `hr_payslip`: phiếu lương, **bản chụp** thông tin nhân viên + mọi khoản; `auto` = số app tự tính lần gần nhất (ô khác số này là đã sửa tay).
- `hr_payslip_line`: khoản thành phần: hoa hồng của booking nào, KPI tháng nào, đơn nghỉ nào đã tính vào phiếu nào.

## Quy tắc

### Nghỉ phép
- **Ngày làm việc**: thứ Hai → thứ Bảy. Công định mức tháng = số ngày T2–T7, gồm cả ngày lễ (hưởng lương). Đơn nghỉ bỏ qua Chủ nhật và **ngày lễ**; số ngày do app tính, không nhập tay. Thêm / xoá ngày lễ thì đơn còn hiệu lực được tính lại.
- **Phép năm**: tích luỹ `số ngày phép / năm ÷ 12` mỗi tháng làm việc (vào làm sau ngày 15 thì không tính tháng đó), cộng thâm niên 1 ngày mỗi 5 năm (Điều 114 BLLĐ), ngừng cộng từ ngày nghỉ việc.
  Xin vượt số còn lại cuối năm bị chặn; đơn vắt qua năm mới thì mỗi năm trừ phần ngày của năm đó.
- **Nghỉ trừ lương**: Không lương, Nghỉ ốm, Thai sản (BHXH chi trả). Việc riêng hưởng lương theo Điều 115 BLLĐ (kết hôn 3, con kết hôn 1, tang 3); vượt mức thì cảnh báo người duyệt.
- **Người duyệt** thấy người cùng phòng nghỉ trùng ngày, số tour đang điều hành / khách đến / follow-up của người xin nghỉ trong khoảng nghỉ, người thay.
- **Huỷ**: nhân viên huỷ đơn chờ hoặc đơn chưa tới ngày; người duyệt huỷ đơn đã duyệt chưa tới ngày của phòng mình; Quản lý huỷ mọi đơn; huỷ đơn người khác phải ghi lý do.
- **Thông báo** (loại `SYSTEM`): có đơn mới → người duyệt; duyệt / từ chối / huỷ → nhân viên; duyệt → người thay; chốt lương → từng người có phiếu (không ghi số tiền).

### Bảng lương
- **Công thực tế** = công định mức − công ngoài thời gian làm (trước ngày vào làm, sau ngày làm cuối) − nghỉ trừ lương.
- **Lương thực tế** = lương cơ bản × công thực tế / công định mức; phần công tới hết ngày hết thử việc nhân mức thử việc. **Phụ cấp cố định** theo cùng tỷ lệ công.
- **Hoa hồng**: chỉ tour đã Hoàn tất và đã kết thúc. Mỗi booking trả một lần, ghi ở `hr_payslip_line`; tour hoàn tất muộn dồn sang kỳ sau; số đổi, huỷ, đổi sales sau khi trả thì kỳ sau có dòng chênh lệch (tour đang mở lại thì chờ Hoàn tất). Người đã nghỉ việc vẫn có phiếu 0 công khi còn hoa hồng (khấu trừ 10%).
  Tour kết thúc trước **bảng lương đầu tiên lập trong app** coi như đã trả ngoài app.
- **Thưởng KPI**: người bật *Được thưởng KPI*, theo tháng chốt booking, trả vào lương tháng đó. Booking ghi trễ làm tháng trước lên bậc thì trả thêm; khách huỷ sau khi đã thưởng thì không thu lại. Điều kiện ở DESIGN 5.4 do Quản lý xét khi lập bảng lương (sửa ô Thưởng KPI của phiếu); trang Hoa hồng & KPI nhắc số booking chưa cọc / lãi âm.
- **Nghỉ trừ lương ghi hoặc huỷ sau khi tháng đó đã lập lương**: kỳ sau tự truy trừ / hoàn theo đơn giá công của tháng đó (*Bù trừ công tháng trước*).
- **Nghỉ việc**: tháng cuối tự thêm tiền phép chưa nghỉ = số phép còn × lương cơ bản / công định mức.
- **Bảo hiểm** (người lao động 10,5%, công ty 21,5%, chưa gồm kinh phí công đoàn): BHXH + BHYT tới trần 20 × lương cơ sở, BHTN tới 20 × lương tối thiểu vùng I. Từ 14 công không hưởng lương hợp đồng chính thức (nghỉ, thử việc, chưa vào làm) thì tháng đó không đóng.
- **Thuế TNCN**: *Luỹ tiến* = biểu thuế trên (thu nhập chịu thuế − bảo hiểm − giảm trừ bản thân − người phụ thuộc); *Khấu trừ 10%* khi thu nhập từ mức quy định mỗi lần trả; *Không khấu trừ* (có cam kết). Phụ cấp miễn thuế và *Điều chỉnh khác (không chịu thuế)* không tính thuế.
  Số theo luật (giảm trừ, biểu thuế, trần, lương tối thiểu) ở `STATUTORY` trong `statutory.ts`, luật đổi thì thêm một kỳ. **Kế toán đối chiếu văn bản gốc trước khi dùng thật.**
- **Gross** = lương thực tế + phụ cấp + KPI + hoa hồng + bù trừ công + phép chưa nghỉ + review MXH + thưởng cuối năm + điều chỉnh khác. **Thực lĩnh** = Gross − bảo hiểm − thuế. **Chi phí công ty** = Gross + BH công ty đóng.
- **Nháp**: *Tính lại* đọc lại hồ sơ, đơn nghỉ, hoa hồng, KPI; giữ khoản nhập tay và ô đã sửa (xoá trống ô = về số tự tính). Khối **Cần xem** nhắc: chưa hết tháng, số liệu đã đổi, đơn nghỉ chờ duyệt, tour chưa Hoàn tất, có hoa hồng mà chưa có hồ sơ, hết thử việc chưa đóng BH, lương đóng BH dưới lương tối thiểu, thực lĩnh âm, thiếu số tài khoản. Chỉ nhắc, riêng *số liệu đã đổi* phải Tính lại mới chốt được.
- **Đã trả lương** (cờ `finance` bật): chọn ngày + quỹ VND, ghi một khoản chi = tổng thực lĩnh (`fin_txn.payroll_id`, danh mục `SALARY_PAY`, không vào lãi lỗ vì chi phí lương lấy từ bảng lương). Khoản này không huỷ được ở Thu chi; *Bỏ đã trả* huỷ khoản đó.
- Khoá: mọi thao tác tính lương khoá `hr_payslip_line` (`lockPayrollBuild`) rồi tới dòng bảng lương (`lockPayroll`); xin nghỉ khoá hồ sơ (`lockLeaves`).
- **Không tự sửa lương, thưởng, phép của mình** (trừ Quản trị). Mọi lần sửa ghi số trước / sau vào nhật ký; số tài khoản chỉ ghi 4 số cuối.

## Quyền

| | Nhân viên | Sales Manager / Ops Manager | Quản lý / Quản trị |
| --- | --- | --- | --- |
| Xin nghỉ, xem số dư phép, huỷ đơn chưa nghỉ | ✓ | ✓ | ✓ |
| Xem phiếu lương của mình (khi đã chốt) | ✓ | ✓ | ✓ |
| Duyệt đơn nghỉ, lịch nghỉ | | Phòng mình | Mọi phòng |
| Hồ sơ nhân viên, lương, điều chỉnh phép, tạo đơn hộ, ngày lễ | | | ✓ |
| Bảng lương, sửa / chốt / trả, xuất Excel | | | ✓ |

Không ai tự duyệt đơn của chính mình. Kế toán không xem lương từng người.

## Màn hình

- `/hr` **Của tôi**: số dư phép, đơn nghỉ, nút Xin nghỉ (`?new=1` mở sẵn), phiếu lương.
- `/hr/leaves` **Nghỉ phép**: đơn chờ duyệt, lịch nghỉ theo tháng, đơn trong tháng; điện thoại hiện dạng thẻ.
- `/hr/employees` **Nhân viên**: hồ sơ, *Lương* (theo tháng áp dụng), *± Phép* (xem, thêm, xoá điều chỉnh), *Chuyển phép* sang năm sau.
- `/hr/payroll` **Bảng lương**: các tháng trong năm, thực lĩnh theo phòng ban × tháng, nút tạo lương các tháng còn thiếu.
- `/hr/payroll/[id]`: bảng lương tháng. Excel có 2 sheet: Bảng lương · Chuyển khoản.
- `/hr/payslips/[id]`: phiếu lương song ngữ theo mẫu đang dùng, liệt kê từng tour hoa hồng; in vừa 1 trang A4.
- **Ngày lễ**: Thông số kinh doanh › Danh mục chọn.

## Dữ liệu

- Demo / local tự tạo hồ sơ giả từ tài khoản demo (lương hư cấu), kèm ca vào làm / nghỉ việc giữa tháng, hết thử việc giữa tháng, nghỉ không lương dài.
- Production bắt đầu trống: Quản lý nhập hồ sơ ở `/hr/employees`.
- **Không** đưa lương / dữ liệu nhân sự thật vào repo.

## Để sau

- Kinh phí công đoàn, vùng lương tối thiểu khác vùng I.
- Nhập lịch sử từ sheet Payslips / Leave System.
- Gửi phiếu lương qua email.
