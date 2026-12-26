# Module Nhân sự (HR)

Module độc lập, merge thẳng vào `main`
(báo giá, điều hành O1–O3…), chỉ dùng lại đăng nhập, `app_user`, hoa hồng / KPI có sẵn trên main.

Thay cho: Google Form **Leave System** (đơn nghỉ) và folder **Payslips** (mỗi tháng 1 file, mỗi nhân viên 1 tab + tab Dashboard).

## Code

| Thành phần | Vị trí |
| --- | --- |
| Migration | `db/0100_hr.sql`, `0101_hr_kpi.sql`, `0181_hr_payroll.sql` (lương theo tháng, ngày lễ, dòng thành phần phiếu lương), `0182_payroll_finance.sql` (trả lương → Thu chi), `0195_work_calendar.sql` (lịch lễ dùng chung, thứ 7, làm ngày lễ), `0196_payroll_review.sql` (điều chỉnh hoa hồng theo tour, số đổi sau mỗi lần tính) |
| Hồ sơ, đơn nghỉ (kiểu dữ liệu) | `src/lib/hr/domain.ts` |
| Lịch làm việc (hàm thuần) | `src/lib/hr/calendar.ts`: quy định theo tháng (`ruleAt`), lịch lễ nhà nước (`stateHolidays`, âm lịch `src/lib/domain/lunar.ts`), thứ 7 (`saturdayPlan`), công (`dayWork`, `normDays`), số ngày nghỉ (`leaveDays`), lịch trả lương (`paySchedule`), hết thử việc (`probationEndOf`); `tests/hr.test.ts` |
| Phép năm (hàm thuần) | `src/lib/hr/leave.ts`: số còn (`leaveLeft`), số dùng được (`leaveUsable`), bảng theo tháng (`leaveYear`), tách đơn (`planLeave`); `tests/hr.test.ts` |
| Xếp thứ 7, tính lại đơn nghỉ | `src/lib/hr/schedule-data.ts` (`fillSaturdays`, `recountLeaves`) |
| Việc hằng ngày (cron) | `src/lib/hr/daily.ts`: nhắc đăng ký thứ 7, xếp cho người chưa đăng ký, nhắc phép sắp hết hạn; `src/lib/hr/payroll-daily.ts`: lập nháp đầu tháng, tính lại nháp, nhắc chốt, nhắc trả |
| Tính phiếu lương (hàm thuần) | `src/lib/hr/payroll.ts` (`buildPayslip`, `settlePayslip`), `statutory.ts` (thuế, bảo hiểm theo kỳ hiệu lực), `payroll-check.ts` (Cần xem), `tests/hr-payroll.test.ts` |
| Ghép dữ liệu, ghi bảng lương | `src/lib/hr/payroll-data.ts` (`createDraft`, `refreshDraft` dùng chung cho nút bấm và cron) |
| Quyền | `src/lib/hr/access.ts` (không sửa bảng quyền chung `rbac.ts`) |
| Đọc DB, dữ liệu mẫu | `src/lib/hr/repo.ts`, `src/lib/hr/seed.ts` (nạp ở lần đọc đầu tiên) |
| Server actions | `src/app/actions/hr.ts` (nghỉ phép, hồ sơ), `src/app/actions/hr-schedule.ts` (thứ 7, ngày lễ, quy định), `src/app/actions/hr-payroll.ts` (bảng lương); test `tests/hr-db.test.ts` |
| Trang | `src/app/(app)/hr/**`, xuất Excel `src/app/api/hr/payroll/[id]/route.ts`, quy định + ngày lễ ở `settings/hr-settings.tsx`, `settings/holiday-list.tsx` |

## Bảng

- `hr_employee`: hồ sơ (gắn tuỳ chọn với tài khoản đăng nhập), phòng ban, chức danh, bậc, ngày vào làm / hết thử việc (+ mức thử việc %) / **ngày làm cuối**,
  cách tính thuế TNCN, người phụ thuộc, ngân hàng. Không còn ô "Đang làm việc": đã nghỉ suy từ ngày làm cuối. Cột `base_salary`, `salary_rate`, `insurance_base`, `active`, `annual_leave_days` cũ không dùng nữa.
- `hr_salary`: mức lương **theo tháng áp dụng** (lương cơ bản, lương đóng BH, phụ cấp cố định, phần phụ cấp miễn thuế). Bảng lương tháng nào lấy mức mới nhất không sau tháng đó; cũng là lịch sử lương.
- `hr_leave`: đơn nghỉ: loại, từ–đến, nửa ngày đầu / cuối, số ngày, lý do, người thay (`handover_to_id`) + nội dung bàn giao, trạng thái, người duyệt. Đơn xin quá số phép là nhiều dòng cùng `group_id` (phần phép năm + phần không lương), duyệt / huỷ cùng lúc; màn hình gộp bằng `wholeLeaves`.
- `hr_leave_adjustment`: cộng / trừ phép theo năm (± Phép). Dòng `kind = CARRY` cũ không dùng nữa: chuyển phép tự tính.
- `hr_saturday`: thứ 7 đi làm của một người trong một tháng (`dates`), nguồn SELF / MANAGER / AUTO.
- `hr_holiday_work`: người đi làm ngày lễ, 1 hoặc 0,5 công.
- `holiday`: **một lịch lễ dùng chung** cho nghỉ có lương (`paid`) và giá xe (`surcharge` TET / PEAK / trống), theo khoảng ngày, nạp sẵn 2026–2027. `transport_holiday`, `hr_holiday` cũ còn là view để hàm sinh giá xe đọc.
- `app.setting` khoá `hr`: `leaveStart` + `rules` (quy định theo tháng áp dụng, kiểu `HrRule`).
- `hr_payroll`: bảng lương tháng (`YYYY-MM`), công định mức, trạng thái Nháp → Đã chốt → Đã trả; `changes` = các lần tính lại có số đổi (30 lần gần nhất).
- `hr_payslip`: phiếu lương, **bản chụp** thông tin nhân viên + mọi khoản; `auto` = số app tự tính lần gần nhất (ô khác số này là đã sửa tay).
- `hr_payslip_line`: khoản thành phần: hoa hồng của booking nào, KPI tháng nào, đơn nghỉ nào đã tính vào phiếu nào. Dòng hoa hồng đã điều chỉnh: `amount` = số trả, `auto_amount` = số app tính, `reason`.
- `hr_commission_adjust`: hoa hồng một tour đã điều chỉnh trên bảng nháp; để riêng vì Tính lại ghi lại toàn bộ dòng thành phần.

## Quy tắc

### Nghỉ phép
Mọi con số dưới đây là giá trị ban đầu, sửa ở Thông số kinh doanh › Nhân sự; đổi thì áp dụng từ tháng này hoặc tháng sau, tháng cũ giữ nguyên.
- **Đi làm** T2–T6 và các thứ 7 đã đăng ký. Đơn nghỉ bỏ qua Chủ nhật, **ngày lễ**, thứ 7 không đăng ký; số ngày do app tính, không nhập tay. Đổi lịch thứ 7 / ngày lễ thì đơn còn hiệu lực được tính lại.
- **Cộng phép** 1 ngày / tháng, **từ khi hết thử việc** (lên chính thức tới ngày 15 thì tính tháng đó, sau 15 thì từ tháng kế), ngừng cộng sau ngày nghỉ việc. Đủ mỗi 5 năm làm việc thêm 1 ngày / năm (Điều 114 BLLĐ). Tuỳ chọn cộng cả lúc thử việc mặc định tắt (Nghị định 145/2020 Điều 65 tính thời gian thử việc nếu làm tiếp).
- **Không ứng trước**: ngày nghỉ chỉ dùng được phép đã cộng tới ngày đó, trừ phần đã giữ cho đơn khác (cả đơn chờ duyệt). Xin quá thì không chặn: form báo ngay "2 ngày phép năm, 1 ngày không lương", gửi thì app tách. Nghỉ trong thử việc = không lương.
- **Cuối năm** phần chưa dùng tự chuyển hết sang năm sau, trừ trước, hết 31/3 thì mất; nhắc ngày 1/2, 1/3, 15/3. Phép còn từ trước khi dùng app: chọn *Bắt đầu tính phép từ* ở Thông số kinh doanh rồi nhập ± Phép cho năm liền trước.
- **Nghỉ trừ lương**: Không lương, Nghỉ ốm, Thai sản (BHXH chi trả). Việc riêng hưởng lương theo Điều 115 BLLĐ (kết hôn 3, con kết hôn 1, tang 3); vượt mức thì cảnh báo người duyệt.
- **Người duyệt** thấy người cùng phòng nghỉ trùng ngày, số tour đang điều hành / khách đến / follow-up của người xin nghỉ trong khoảng nghỉ, người thay.
- **Huỷ**: nhân viên huỷ đơn chờ hoặc đơn chưa tới ngày; người duyệt huỷ đơn đã duyệt chưa tới ngày của phòng mình; Quản lý huỷ mọi đơn; huỷ đơn người khác phải ghi lý do.
- **Thông báo** (loại `SYSTEM`): có đơn mới → người duyệt; duyệt / từ chối / huỷ → nhân viên; duyệt → người thay; chốt lương → từng người có phiếu (không ghi số tiền).

### Thứ 7, ngày lễ
- **Công định mức** = số ngày T2–T6 của tháng (gồm ngày lễ, hưởng lương) + số thứ 7 phải làm × công thứ 7. Số thứ 7 phải làm = thứ 7 không trùng lễ − 2; vào / nghỉ giữa tháng thì chia theo số thứ 7 trong thời gian làm, làm tròn.
- **Đăng ký** ở Của tôi cho tháng tới, hạn ngày 25 tháng trước, nhắc trước 3 ngày và đúng hạn. Quá hạn mà chưa đăng ký vẫn chọn được tới hết tháng; vào tháng thì app tự xếp (thứ 7 ít người cùng phòng trực nhất, tránh ngày đang nghỉ) và báo người đó. Sau hạn: trưởng phòng đổi các thứ 7 chưa tới, Quản lý đổi mọi thứ 7 khi lương tháng chưa chốt. Bận thứ 7 đã đăng ký: đổi ngày hoặc xin nghỉ.
- Lịch lễ đổi làm số thứ 7 không còn khớp thì tháng tới phải đăng ký lại, tháng này app xếp lại phần thiếu / thừa.
- **Làm ngày lễ**: Quản lý ghi ở Nghỉ phép & lịch làm việc, phiếu lương trả thêm 300% lương ngày ngoài lương ngày lễ (thử việc theo mức thử việc). Đang tính vào thu nhập chịu thuế, kế toán đối chiếu phần được miễn.
- **Ngày lễ** (13 ngày / năm từ 2027): nút *Lịch nhà nước* điền cả năm kèm nghỉ bù khi lễ rơi Chủ nhật; Tết và Quốc khánh nhà nước chốt từng năm nên phải đối chiếu lại. Thứ 7 trùng lễ không nghỉ bù. Xe phụ thu dịp lễ: docs/TRANSPORT.md.

### Kỳ lương
Ngày trả (10), hạn chốt (8) là quy định theo tháng, sửa ở Thông số kinh doanh › Nhân sự. Rơi vào Chủ nhật, ngày lễ, thứ 7 không ai ở Kế toán đi làm thì lùi về ngày làm việc liền trước.
1. **Ngày 1**: app lập nháp tháng trước cho mọi nhân viên, báo Quản lý + Kế toán kèm số booking của tour chưa Hoàn tất / chưa quyết toán. Cron lỡ thì hôm sau lập bù tới ngày trả; Quản lý đã xoá nháp trong kỳ thì không lập lại.
2. **Rà soát**: còn nháp thì app tính lại mỗi đêm và khi bấm Tính lại, tour Hoàn tất / quyết toán trong kỳ này vẫn vào bảng lương này. Màn bảng lương có ngày trả, hạn chốt, *Tour chờ chốt* (mở thẳng từng tour), *Số đã đổi* sau từng lần tính (hoa hồng theo từng tour).
3. **Hạn chốt** mà còn nháp: nhắc Quản lý, tới ngày trả nhắc lần nữa. Chốt xong báo từng người có phiếu và Kế toán.
4. **Ngày trả** mà chưa đánh dấu: nhắc Kế toán. Mỗi câu nhắc gửi một lần.

### Bảng lương
- **Công thực tế** = công định mức − công ngoài thời gian làm (trước ngày vào làm, sau ngày làm cuối) − nghỉ trừ lương.
- **Lương thực tế** = lương cơ bản × công thực tế / công định mức; phần công tới hết ngày hết thử việc nhân mức thử việc. Hồ sơ mới tự điền thử việc 60 ngày (tính cả ngày vào làm), 85% lương; sửa được từng người, đổi quy định ở Thông số kinh doanh. **Phụ cấp cố định** theo cùng tỷ lệ công.
- **Hoa hồng**: chỉ tour đã Hoàn tất và đã kết thúc. Mỗi booking trả một lần, ghi ở `hr_payslip_line`; tour hoàn tất muộn dồn sang kỳ sau; số đổi, huỷ, đổi sales sau khi trả thì kỳ sau có dòng chênh lệch (tour đang mở lại thì chờ Hoàn tất). Người đã nghỉ việc vẫn có phiếu 0 công khi còn hoa hồng (khấu trừ 10%).
  Tour kết thúc trước **bảng lương đầu tiên lập trong app** coi như đã trả ngoài app.
- **Điều chỉnh hoa hồng theo từng tour** (bảng nháp, bấm số ở cột Hoa hồng hoặc *Sửa hoa hồng* trên phiếu): số trả + lý do bắt buộc, nhân viên thấy lý do trên phiếu, có nhật ký. Không có ô sửa tổng hoa hồng; khoản không gắn tour ghi ở *Điều chỉnh khác*. Tính lại giữ số đã sửa, kể cả khi tour mở lại rồi Hoàn tất lại.
  Kỳ sau chỉ bù trừ phần tour đổi thêm (`commissionDue`), không tự trả lại phần đã điều chỉnh; tour huỷ hoặc đổi sales thì thu lại đúng số đã trả.
- **Thưởng KPI**: người bật *Được thưởng KPI*, theo tháng chốt booking, trả vào lương tháng đó. Booking ghi trễ làm tháng trước lên bậc thì trả thêm; khách huỷ khi lương còn nháp thì trừ ra, đã chốt mà chưa trả thì màn bảng lương nhắc mở lại để trừ, đã trả thì không thu lại. Điều kiện ở DESIGN 5.4 do Quản lý xét khi lập bảng lương (sửa ô Thưởng KPI của phiếu); trang Hoa hồng & KPI nhắc số booking chưa cọc / lãi âm.
- **Nghỉ trừ lương ghi hoặc huỷ sau khi tháng đó đã lập lương**: kỳ sau tự truy trừ / hoàn theo đơn giá công của tháng đó (*Bù trừ công tháng trước*).
- **Làm ngày lễ** ghi / bỏ sau khi tháng đó đã lập lương thì trả phần chênh ở kỳ sau.
- **Nghỉ việc**: tháng cuối tự thêm tiền phép chưa nghỉ = số phép còn hiệu lực × lương cơ bản / công định mức.
- **Bảo hiểm** (người lao động 10,5%, công ty 21,5%, chưa gồm kinh phí công đoàn): BHXH + BHYT tới trần 20 × lương cơ sở, BHTN tới 20 × lương tối thiểu vùng I. Từ 14 công không hưởng lương hợp đồng chính thức (nghỉ, thử việc, chưa vào làm) thì tháng đó không đóng.
- **Thuế TNCN**: *Luỹ tiến* = biểu thuế trên (thu nhập chịu thuế − bảo hiểm − giảm trừ bản thân − người phụ thuộc); *Khấu trừ 10%* khi thu nhập từ mức quy định mỗi lần trả; *Không khấu trừ* (có cam kết). Phụ cấp miễn thuế và *Điều chỉnh khác (không chịu thuế)* không tính thuế.
  Số theo luật (giảm trừ, biểu thuế, trần, lương tối thiểu) ở `STATUTORY` trong `statutory.ts`, luật đổi thì thêm một kỳ. **Kế toán đối chiếu văn bản gốc trước khi dùng thật.**
- **Gross** = lương thực tế + phụ cấp + KPI + hoa hồng + làm ngày lễ + bù trừ công + phép chưa nghỉ + review MXH + thưởng cuối năm + điều chỉnh khác. **Thực lĩnh** = Gross − bảo hiểm − thuế. **Chi phí công ty** = Gross + BH công ty đóng.
- **Phiếu lương** tách công thực tế: đi làm, ngày lễ, phép năm, việc riêng có lương; thứ 7 đi làm ghi dưới công định mức.
- **Nháp**: *Tính lại* đọc lại hồ sơ, đơn nghỉ, hoa hồng, KPI; giữ khoản nhập tay, ô đã sửa, hoa hồng đã điều chỉnh (xoá trống ô = về số tự tính). Khối **Cần xem** nhắc: chưa hết tháng, số liệu đã đổi, đơn nghỉ chờ duyệt, tour chưa Hoàn tất, có hoa hồng mà chưa có hồ sơ, hết thử việc chưa đóng BH, lương đóng BH dưới lương tối thiểu, thực lĩnh âm, thiếu số tài khoản. Chỉ nhắc, riêng *số liệu đã đổi* phải Tính lại mới chốt được.
- **Đã trả lương** (cờ `finance` bật): chọn ngày + quỹ VND, ghi một khoản chi = tổng thực lĩnh (`fin_txn.payroll_id`, danh mục `SALARY_PAY`, không vào lãi lỗ vì chi phí lương lấy từ bảng lương). Khoản này không huỷ được ở Thu chi; *Bỏ đã trả* huỷ khoản đó.
- Khoá: mọi thao tác tính lương khoá `hr_payslip_line` (`lockPayrollBuild`) rồi tới dòng bảng lương (`lockPayroll`); xin nghỉ khoá hồ sơ (`lockLeaves`).
- **Không tự sửa lương, thưởng, phép của mình** (trừ Quản trị). Mọi lần sửa ghi số trước / sau vào nhật ký; số tài khoản chỉ ghi 4 số cuối.

## Quyền

| | Nhân viên | Sales Manager / Ops Manager | Kế toán | Quản lý / Quản trị |
| --- | --- | --- | --- | --- |
| Xin nghỉ, đăng ký thứ 7, xem số dư phép, huỷ đơn chưa nghỉ | ✓ | ✓ | ✓ | ✓ |
| Xem phiếu lương của mình (khi đã chốt) | ✓ | ✓ | ✓ | ✓ |
| Duyệt đơn nghỉ, lịch, đổi thứ 7 | | Phòng mình | | Mọi phòng |
| Xem bảng lương và phiếu lương mọi người, xuất Excel + chuyển khoản, đánh dấu đã trả / bỏ | | | ✓ | ✓ |
| Lập, sửa, điều chỉnh hoa hồng, chốt, mở lại, xoá bảng lương | | | | ✓ |
| Hồ sơ nhân viên, lương, điều chỉnh phép, tạo đơn hộ, ngày lễ, làm ngày lễ, quy định | | | | ✓ |

Không ai tự duyệt đơn của chính mình. Quyền xem / trả lương: `canPayPayroll`; lập / sửa: `canManageHR` + `canEditPay`.

## Màn hình

- `/hr` **Của tôi**: số phép dùng được, thứ 7 tháng tới (lưới cả phòng), đơn nghỉ, nút Xin nghỉ (`?new=1` mở sẵn), phiếu lương, bảng phép theo tháng.
- `/hr/leaves` **Nghỉ phép & lịch làm việc**: đơn chờ duyệt, lịch tháng, thứ 7 theo phòng (thứ 7 không ai trực hiện đỏ), làm ngày lễ, đơn trong tháng.
- `/hr/employees` **Nhân viên**: hồ sơ, *Lương* (theo tháng áp dụng), *± Phép* (xem, thêm, xoá điều chỉnh).
- `/hr/payroll` **Bảng lương**: các tháng trong năm, thực lĩnh theo phòng ban × tháng, nút tạo lương các tháng còn thiếu.
- `/hr/payroll/[id]`: bảng lương tháng (điện thoại: mỗi người một thẻ). Excel có 2 sheet: Bảng lương · Chuyển khoản; bản nháp có đuôi `-nhap` trong tên file.
- `/hr/payslips/[id]`: phiếu lương song ngữ theo mẫu đang dùng, liệt kê từng tour hoa hồng; in vừa 1 trang A4.
- **Quy định, ngày lễ**: Thông số kinh doanh › Nhân sự.

## Dữ liệu

- Demo / local tự tạo hồ sơ giả từ tài khoản demo (lương hư cấu), kèm ca vào làm / nghỉ việc giữa tháng, hết thử việc giữa tháng, nghỉ không lương dài, thứ 7 đã đăng ký / chưa đăng ký, làm ngày lễ.
- Production bắt đầu trống: Quản lý nhập hồ sơ ở `/hr/employees`.
- **Không** đưa lương / dữ liệu nhân sự thật vào repo.

## Để sau

- Kinh phí công đoàn, vùng lương tối thiểu khác vùng I.
- Nhập lịch sử từ sheet Payslips / Leave System.
- Gửi phiếu lương qua email.
