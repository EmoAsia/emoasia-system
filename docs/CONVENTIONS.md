# Quy ước code theo mảng

Đọc mục của mảng đang sửa trước khi viết. Mỗi dòng là một lỗi đã gặp thật; đi vòng qua hàm dùng chung là lỗi quay lại.

## Chung

- **`db()`** giữ từng bảng trong bộ nhớ server, chỉ đọc lại bảng vừa có người ghi (`src/lib/data/core-cache.ts`; trigger `<bảng>_data_change`, db/0165 + 0185). Dữ liệu dùng chung giữa các request: không sửa trực tiếp (local / test đóng băng). Bảng mới nạp trong `db()`: thêm vào `CORE_TABLES` và thêm trigger; cột timestamptz mới phải đưa vào `utc([...])`. Tra theo booking dùng `rowsOf(d.services, "bookingId", id)`, không `.filter` cả bảng trong vòng lặp.
- **Nội dung báo giá** (`quoteDays` / `quoteLines` / `quoteBlocks`) không có trong `db()`: lấy bằng `quoteParts(ids)` / `withQuotes(d, ids)`; test dùng `dbq()` (`tests/db-quotes.ts`).
- **Trong `tx()` chỉ dùng `q` của transaction**, không gọi `db()` / `sql()` / `audit()` (xin thêm kết nối: vài người cùng bấm là pool 5 kết nối tự khoá nhau). Thao tác bấm đúp được: `SELECT … FOR UPDATE` rồi kiểm lại trạng thái. Đụng cả booking và dịch vụ: khoá booking trước. PGlite chỉ có 1 kết nối nên không lộ lỗi song song: sửa khoá thì chạy thêm `tests/*-db.test.ts` (nhất là `race-db`) trên Postgres local.
- **Lưu chống đè**: màn tự lưu và form sửa gửi kèm bản lúc mở (`updated_at`, ô ẩn `was` / `statusWas`), server chỉ ghi ô người dùng đổi hoặc báo tải lại. `app.setting` ghi qua `patchSettings`.
- **Gọi server action từ client**: nút bấm dùng `useRun()`, form bọc `guard(action)` (`src/components/use-run.ts`), form gửi qua `keepValues` (không `<form action=…>`, React xoá chữ đã gõ). Rớt mạng / hết phiên / app vừa cập nhật thì báo tại chỗ. `tests/live-db.test.ts` quét code, gọi trần là đỏ.
- **Server action mới** gọi `requireUser()` trước khi đọc dữ liệu; quyền kiểm ở server trên đúng đối tượng, không chỉ ẩn nút. Không spread object từ client vào `insertRow` / `updateRow`.
- **Tự cập nhật**: `GET /api/pulse` (`src/lib/data/shell-counts.ts`) + `LiveProvider` cho chuông và số menu; trang cần tự làm mới đặt `<AutoRefresh watch="trip:<id>" />`.
- **Ngày**: `todayISO()` cho hôm nay, `vnDay()` cho mốc UTC; không cắt 10 ký tự đầu của chuỗi UTC. Ô ngày dùng `<Input type="date">` (luôn hiện dd/mm/yyyy). Nhãn: "Ngày đến" / "Ngày về", không dùng "Ngày đi"; tiếng Anh Arrival / Departure.
- **Ô số** (tiền, km, %): đọc bằng `readNum` (`src/lib/num-text.ts`), server dùng `numField` (`src/lib/zod-num.ts`); `MoneyInput` / `AmountInput` (`money-input.tsx`), `NumCell` (`num-cell.tsx`). Không `z.coerce.number()`, không tự bỏ ký tự.
- **Tìm trong danh sách** dùng `textMatcher` / `fold` (`src/lib/search-text.ts`, bỏ dấu cả chữ đ).
- **DataTable**: chỉ nhớ lâu dài ô lọc, thời gian, cột, sắp xếp; chữ tìm, lọc nhanh, bộ lọc từ link chỉ sống trong lần xem đó. `autoResetPageIndex` tắt (bật là lặp vô hạn khi tab khác mặc định). Link sang danh sách phải kèm `tab=`.
- **`packRows`** gửi theo cột; view Board gửi 60 thẻ đầu mỗi cột kèm `totals` (`boardCols`), số đếm / tổng lấy từ `totals`.
- **Trạng thái mới** của booking (điều hành) / request / dịch vụ: sửa cả CHECK ở db/0185 (`tests/db-constraints-db.test.ts`).
- **Chuyển trang bị treo** là lỗi của Next 15.5, chặn bằng `NavNudge`: không gỡ khi chưa nâng Next và đo lại.
- Bảng tự viết trong khung `overflow-x-auto` có chữ `sr-only` thì khung phải `relative`, không thì trang tràn ngang trên điện thoại.

## Tiền khách, invoice

- **Còn phải thu** chỉ tính ở `customerAr` (`src/lib/domain/receivable.ts`), kết quả nằm trong `BookingFinance` (`receivable`, `dues`, `overdue`, `overpaid`, `credited`, `fxDiff`). `credited` = đã thu theo tỷ giá booking / invoice, `paid` = VND thực vào quỹ. Đợt có `waiting` thì không báo quá hạn, không nhắc khách. Số lẻ dưới 5 USD và dưới 1% không phải nợ.
- **Ghi tiền khách** ở mọi nơi dùng `paymentForm` / `incomeForm` (`src/lib/data/customer-pay.ts`), cảnh báo trùng bằng `customerPayWarning`. Form ghi tiền mới: `once` ở `ActionDialog`, action gọi `sentBefore` rồi `recordTxn({ id: opId })` để bấm lại khi mất mạng không ghi hai lần.
- Tiền vào / ra phải có quỹ: `fundError(d, accountId, supplierId?)`; gợi ý quỹ theo `fin_account.methods` (`suggestFund`).
- Tiền vào do người không có quyền tài chính ghi (tiền khách, NCC hoàn, guide hoàn ứng) chờ Kế toán xác nhận (`needs_confirm`, `isLive` loại ra).
- Nhận thiếu do phí: phí ghi `EXPENSE` danh mục `BANK_FEE`, `batch_id` = id khoản khách.
- **Invoice**: `token` có sẵn từ lúc tạo; đã gửi hay chưa tính theo `versions` (`recordInvoiceSent`, `recordInvoicesInMessage`), sửa sau khi gửi hiện "Đã sửa sau vN". `saveInvoice` nhận `updatedAt`. Số USD 2 số lẻ qua `roundInv` / `lineTotal(l, currency)`. Biến tiền trong mẫu tin lấy qua `bookingMoneyVars`.
- **Phí thanh toán** trên invoice (`InvoiceAdjustment.fee`): số tiền lấy từ `calc.fee`, không đọc `amount` đã lưu; so invoice với giá bán dùng `goodsTotal(calc)`; in / lưu qua `resolvedAdjustments`. Test tính tay theo giá bán gọi `noInvoiceFee()` (`tests/no-fee.ts`) vì dữ liệu mẫu tự thêm phí OnePay.
- **Hoàn tiền khách** đi `src/app/actions/refunds.ts` (đề nghị `REFUND`, `assertRefundable`); `addPayment` không nhận hoàn.

## Tiền ra, NCC, guide

- Mọi đường ghi `SUPPLIER_PAY` / `GUIDE_SPEND` / tạo đề nghị chạy trong transaction và gọi `assertPayable` (`pay-guard.ts`; trả thẳng thêm `{ withRequested: true }`). Đổi trạng thái đề nghị bằng `UPDATE … WHERE status IN (…) RETURNING`. Lỗi nghiệp vụ: ném `PayError`, bọc `txOrError`.
- **NCC hoàn tiền** = `SUPPLIER_REFUND` gắn dịch vụ (số âm trong `d.supplierPayments`, `assertSupplierRefund`). **Trả trước NCC** = quỹ loại `PREPAID` có `supplier_id`, không tính vào tiền công ty (`prepaidFunds`, `payFunds`).
- **Guide** tính theo guide × booking (`src/lib/domain/finance/guide.ts`), quyết toán ở `/bookings/<id>/costs/guide/<guideId>`; guide thu hộ = `CUSTOMER_IN` có `resource_id`, không quỹ; phần guide đang giữ (`guideCover`) không còn nằm trong "còn phải trả".
- Nợ NCC qua `countsAsSupplierCost` / `owesSupplier`; hạn trả qua `serviceDueDate`; số cọc đề nghị `depositAsk`; thiếu hoá đơn `missingInvoice`.
- Phí huỷ điền sẵn khi huỷ với NCC lấy từ `cancelFeeOf` (chính sách NCC theo mốc ngày, không có thì số đã trả), không tự nhân %.
- Xoá dịch vụ đã có giao dịch hoặc đang trong đề nghị: không xoá, chuyển Huỷ kèm phí huỷ (`cancelServiceTx`, `src/lib/data/ops-cancel.ts`).
- Sửa giao dịch qua `updateTxn` → `editTxns` (không đổi số tiền / booking / dịch vụ); huỷ chỉ qua `voidTxn`, quyền `canVoidTxn(user, t, b)`. Khoản trả lương (`payroll_id`) không sửa / huỷ ở sổ.
- Ghi / huỷ chi, thu khác gắn booking gọi `assertTourOpen` trong transaction (tour vừa hoàn tất thì lãi, hoa hồng đã chụp); chúng hiện ở booking › Chi cùng phí ngân hàng.
- **Lãi tour** đọc `BookingFinance.revenue` / `cost` / `profit`, không tự lấy giá bán trừ chi phí: đã gồm chênh tỷ giá thực nhận (`fxProfit`, theo `settings.profitRate`) và là số chụp khi tour đã Hoàn tất / Quyết toán. `sold` = giá bán hoặc phí huỷ theo tỷ giá booking; `unbooked` = phần chưa vào lãi (Báo cáo tháng cộng dòng riêng); `drift` = tính lại bây giờ lệch bao nhiêu so với số chụp.
- **Hoàn tất tour → Quyết toán tour**: điều hành chốt số tạm (`completeOps`), Kế toán chốt hẳn (`settleTours`, hỏi bằng `isSettled` / `awaitsSettle`); hai chỗ chụp cùng qua `closeSnapshotOf`, kiểm số trong transaction bằng `assertTourMoney`.
- **Tour tính vào tháng** (Lãi tour, Tổng quan, Báo cáo tháng) lấy qua `monthTours` / `inTourReport` + `tourProfit` (`finance/reports.ts`): một tập, một cách tính, booking huỷ tính phí giữ lại vào tháng huỷ.
- `tests/money-flow-db.test.ts`: hàm `screens` đọc số theo đúng cách từng màn rồi đối chiếu chéo (kể cả tiền trong quỹ = lãi + khoản còn treo). Thêm màn / cách tính tiền mới thì thêm vào đó; thêm thao tác tiền mới thì thêm vào phần bấm ngẫu nhiên.
- Sổ thu chi lọc đúng 1 quỹ = sổ quỹ có số dư luỹ kế (`fundLedger`). Báo cáo tháng tách quỹ VND / USD / ngoài quỹ.
- Tài khoản ngân hàng NCC: `canVerifySupplierBank` (người vừa nhập không tự xác minh, trừ Quản lý).

## Booking, điều hành

- **`booking.status`** chỉ còn ACTIVE | CANCELLED (db/0166). Chưa cọc / Cọc chờ xác nhận / Đã cọc suy từ tiền. Huỷ / Khôi phục là thao tác riêng (lý do, phí huỷ); doanh thu booking huỷ = phí huỷ, không tính KPI.
- Tour đã Hoàn tất khoá ngày, số khách, giá, huỷ với mọi vai trò: kiểm `saleLock(b)` (`src/lib/domain/booking-state.ts`) ở cả server (trong transaction, trên dòng đã khoá — `lockTrip`) và giao diện.
- Sales phụ trách sửa giá bán được cả sau khi gửi điều hành (`canEditBookingSales`; điều hành được báo giá cũ → giá mới, có nhật ký); chỉ ngày chốt (`canEditClosedAt`) và code (`canChangeCode`) khoá theo việc đã gửi.
- **Đổi ngày / số khách / giá** ở mọi đường đi qua `lockTrip` + `applyTripChange` (`src/lib/data/trip-change.ts`), hộp thoại báo hậu quả bằng `ChangeImpact`; không `updateRow` thẳng các cột đó. Lịch guide đi theo dòng Guide qua `moveGuideAssignment`.
- **Gửi Booking form**: `sendFormVersion(q, bookingId, userId, fill)` tự khoá và đọc lại phiếu; ghép dòng bằng `matchRows`. Chỉ sales của booking và quản lý soạn / gửi (`canRequestServices`).
- **Sửa dòng dịch vụ**: `stillOperating` (`ops-sheet.ts`) rồi `guardedServiceUpdate`; đổi NCC dùng `resolvePayee`. Đổi loại hoặc tên dịch vụ (`otherService`) là dịch vụ khác: bỏ NCC, giá, mã cũ. `reconfirmed_at` tự mất khi đổi NCC / ngày / giờ / số lượng.
- Hoàn tất tour: `canCompleteOps(...).zero` = dịch vụ giá 0, phải xác nhận `zeroOk`.
- **Giấy tờ**: `bookingDocData` cho `/v` và `/g`; phiếu guide theo phân công `resource_assignment.guide_token`; tên tiếng Anh cho khách qua `customerNames` / `serviceNameEn`; link hết hạn theo `docLinkUntil`. Đếm lượt mở link chỉ khi `isOutsideVisitor()`.
- **Hoa hồng hiện cho ai** qua `visibleCommission(c, viewerId, all)`: sales chỉ thấy phần của mình. Chưa có chi phí (`noCost`) thì hoa hồng 0, không lấy cả giá bán làm lãi.
- **Hoa hồng**: `commission_snapshot` chụp lúc Hoàn tất tour, chụp lại lúc Quyết toán (giữ tỷ lệ cũ); tỷ lệ của tour chưa Hoàn tất theo **ngày tour kết thúc**, như sheet Commission Rate (01/2027, trước đó theo ngày chốt) — luôn qua `ratesAt(user, endDate)`, không đọc thẳng `rateSolo`; bảng Tỷ lệ hoa hồng ở Hoa hồng & KPI (Quản trị, `saveCommissionRates`) đọc / ghi qua `ratePeriods` / `periodsToRates`, khoảng không có dòng nào = 0%; FINAL khi tour đã kết thúc; tour đã hoàn tất không đổi sales hỗ trợ.
- **Bàn giao**: chuyển sales chính ở Sửa booking (`canReassignBookingSales`); khoá tài khoản còn việc thì nhắc số việc (`open-work.ts`), không tự chuyển.

## Báo giá, chương trình, tour mẫu

- **% lãi báo giá = % trên giá vốn** (như sheet): `marginLand`…, mức chuẩn `minMargin*` và `minMarginFor` đều trên vốn, tối đa `MAX_MARKUP`. `BookingFinance.marginPct` / `minMargin` là % trên giá bán — so hai bên phải qua `marginFromMarkup`.
- **Giá vốn dòng báo giá** qua `lineCoster` (`src/lib/domain/quote-reprice.ts`; server `costerFor`). Tính lại một bản cho chuyến khác chỉ qua `retrip` (`src/lib/data/quote-source.ts`). Giá sales sửa tay = `quote_line.cost_manual`, không bao giờ tự đổi.
- **Tổng gửi khách** = giá / khách đã làm tròn × số khách trả tiền + phụ thu phòng đơn: `clientTotal` / `totalPrice` của `quoteTotals`, dùng chung cho trang khách, booking, invoice. Không tự nhân `price_per_pax`.
- **Trẻ em, em bé, khách miễn phí** (db/0186, 0194): mốc tuổi và % vé máy bay trẻ em là cấu hình ở Thông số kinh doanh (`childFrom` / `adultFrom` / `childAirPct`, ban đầu 4 / 10 / 100), không viết số cứng ở nhãn, ⓘ, trang khách. Báo giá, booking chụp mốc lúc tạo (trigger; báo giá trong booking theo mốc booking) — hiện chữ theo mốc của chính bản đó (`ageInfo`, `childAgeEn`, `paxNote`, `fillAges` cho đoạn chính sách có `{{child_from}}` `{{child_to}}` `{{adult_from}}`). `quote.child_pct` = % giá land người lớn (bản cũ trống = 100), `quote.child_air_pct` = % vé máy bay; em bé (`infants`) không tính tiền. `quote.foc` nằm trong số người lớn: tính vốn, không trả tiền. Ai trả bao nhiêu chỉ quyết ở `guestSplit`; đếm và viết số khách dùng `src/lib/domain/guests.ts`.
- **Trạng thái phía khách** của link chương trình chỉ tính ở `programStatus`; mục Bao gồm suy từ dịch vụ mỗi lần hiện (`included.ts`), `quote_block` chỉ giữ đoạn tự thêm và dòng đã sửa / ẩn.
- Tự gán ngày luôn truyền dịch vụ qua `autoProduct(p, cities)`.

## Danh mục, giá

- **Giá để tính tiền** qua `effectivePrice` / `catalogCostInfo` (chưa có giá mới thì lấy cùng ngày năm trước, nhãn `oldYear`); `priceFor` là giá chính xác, chỉ cho sửa / nhập / xuất. Hiện / sửa / xuất / nhập dùng chung `listPrice`.
- **Sửa giá** qua `priceEditError`, theo năm qua `planYearPrice` / `setYearCost` (`price-edit.ts`, `actions/rates.ts`), khoá bằng `lockPrices`. Giá xe tự sinh (`isAutoPriced`) không sửa tay ở đường nào.
- **Xe**: tuyến chỉ thêm / sửa ở Dịch vụ & giá › Xe. Dịp lễ chỉ nhắc % nhà xe (`holidayRates`), không tự cộng; lịch lễ dùng chung với nhân sự (`app.holiday`).
- **File danh mục**: cột ẩn `_goc` = các ô lúc xuất, chỉ ghi ô đã sửa.

## Request, khách, Pancake

- Trạng thái / lịch hẹn của request chỉ đổi qua `stateAfter` / `stateAfterFollowUp` (`request-list.ts`) và `lockRequest` + `saveState` (`request-state.ts`), lưu bản trước / sau vào `audit_log` để Hoàn tác. Thao tác nhanh / hàng loạt ở `actions/request-work.ts`. Phản hồi của lần follow-up không bắt buộc.
- Lý do không chốt: `request.lost_code` (nhóm) + `lost_reason` (ghi chú); tỷ lệ chốt bỏ Trùng / spam (`isJunk`).
- **Khách trùng**: ba form tạo request / booking / lead dùng chung `useCustomerForm` + `CustomerField`, server `resolveCustomer(…, customerChoice(form))`. Sửa / gộp / xoá hồ sơ ở `actions/customers.ts`. So SĐT dùng `samePhone` / `customerHasPhone`, không so thẳng `phoneKey` (chỉ là khoá tra 7 số cuối).
- **Gắn chat vào request** ở mọi nơi qua `attachChat` (`chat-writes.ts`, gọi `lockPersonChats` trước); quyền xử lý hội thoại chỉ kiểm bằng `mayHandleChat`.
- **Link tới chuyến** theo quyền người xem: `tripUrl(r, b, seesBooking)`; `requestUrl` luôn ra booking khi đã chốt nên người không xem được booking sẽ gặp 404.
- **Tên nhân viên khách thấy** (chương trình, voucher, `{{sales}}` trong tin mẫu, email gửi khách) đọc qua `clientName` / `greetingName` (`src/lib/domain/user-name.ts`): `app_user.nickname`, trống thì họ tên. Màn nội bộ, tin cho NCC / guide dùng `name`.

- **Kênh bán + đối tác**: form dùng `useChannel` + `ChannelFields`, server `readChannel` (`src/lib/channel-field.ts`; form không gửi ô kênh thì giữ). Ghi kênh ở request hoặc booking thì ghi luôn bên kia. Khách đi tour của đại lý vẫn là hồ sơ khách riêng, không đánh dấu Đại lý. Chuyến ở hồ sơ lấy qua `tripsOfProfile` (đại lý gồm cả chuyến họ gửi, nên cộng doanh thu nhiều hồ sơ phải bỏ đại lý ra). Mức lãi chuẩn luôn tính trên `channelSettings(settings, kênh)`.

- **Đại lý ăn chia** (db/0212): `customer.share_pct` = % công ty, chụp sang `booking.share_pct` lúc gắn đại lý. Có `booking.partner_sell` (giá đại lý bán cho khách) thì trigger `partner_price` tự ghi `land_tour_vn` = chi phí + % × (giá bán − chi phí), theo mọi thay đổi ở `ops_service`, dừng khi Hoàn tất / huỷ — không tự tính lại ở app, không ghi `land_tour_vn` cho booking này. Trống `partner_sell` = giá nhập tay là số đã chia. `ops_service.partner_paid` = đại lý trả thẳng NCC: vẫn là chi phí, không phải nợ NCC (`owesSupplier`), không trả / đề nghị được (`assertPayable`), trừ vào còn phải thu (`partnerPaidTotal`). Booking có `share_pct` không báo margin thấp.

## Nhân sự, lương

- **Lịch làm việc và phép** không tính lại ở màn: ngày phải làm `dayWork`, công định mức `normDays`, số ngày nghỉ `leaveDays` / `leaveDaysBetween` (`src/lib/hr/calendar.ts`), số phép `leaveLeft` / `leaveUsable`, tách đơn `planLeave` (`leave.ts`). Đổi lịch lễ hoặc thứ 7 thì gọi `recountLeaves` trong cùng transaction.
- **Quy định nhân sự** đọc qua `ruleAt(settings, tháng)`, thêm con số mới vào `HrRule` + `DEFAULT_RULE` + form ở Thông số kinh doanh › Nhân sự; không viết số cứng, không đọc quy định hiện tại cho tháng cũ.
- Bảng lương tính bằng hàm thuần `buildPayslip` + `settlePayslip` (`src/lib/hr/payroll.ts`); mỗi khoản hoa hồng / KPI / ngày nghỉ đã tính ghi ở `hr_payslip_line`, kỳ khác chỉ lấy phần chênh; ô khác `hr_payslip.auto` là đã sửa tay, Tính lại giữ nguyên. Lập / tính lại chỉ qua `createDraft` / `refreshDraft` (nút bấm và cron dùng chung); thao tác chạm dòng thành phần gọi `lockPayrollBuild` rồi `lockPayroll`; `payrollSales()` gọi trước khi mở transaction.
- **Hoa hồng trong lương** chỉ sửa theo từng tour qua `hr_commission_adjust` (`adjustCommissions`, lý do bắt buộc), không ghi thẳng `hr_payslip.commission`. Tính phần chênh kỳ sau phải đọc cả `amount` và `auto_amount` của dòng cũ.
- Ngày trả lương, hạn chốt lấy từ `paySchedule` (đã lùi ngày nghỉ), không tự ghép ngày 10. Xem / trả lương kiểm `canPayPayroll`, lập / sửa kiểm `canManageHR`.
- **Hợp đồng nhân viên**: thêm biến ở `CONTRACT_VARS` + `autoValues` (`src/lib/hr/contract.ts`), giá trị lấy từ hồ sơ / `HrRule` / `ContractSettings`, không viết số vào lời mẫu. Sửa nháp chỉ qua `onDraft` (khoá dòng, chặn bản đã ký); bản đã ký chỉ đọc `frozen`. Màn, bản in và Word cùng dựng từ `docBlocks`.
- **CCCD, số tài khoản nhân viên** chỉ đọc / ghi qua `src/lib/hr/private.ts` (`loadProfile`, `readProfile`, `profileCols`, `bankAccounts`); không thêm vào `Employee`, nhật ký chỉ nêu tên ô.
- Số thuế, bảo hiểm theo luật ở `STATUTORY` (`src/lib/hr/statutory.ts`), luật đổi thì thêm một kỳ. Lương theo tháng lấy từ `hr_salary` (`salaryAt`).

## Số liệu, báo cáo

- **Bấm số nào ra đúng danh sách đó**: nhóm booking theo việc điều hành (sắp đến, đang đi, đã về, quá cut-off, chưa giao, chờ sales gửi) chỉ viết ở `opsGroup` (`booking-list.ts`), Dashboard đếm và bộ lọc nhanh ở Bookings cùng gọi. Đang đi tính hết ngày về. Link sang danh sách qua `listHref` / `monthHref` (`src/lib/list-view.ts`, không nói tab thì mở Tất cả).
- **Cộng các dòng phải bằng ô tổng**: bảng theo sales / theo nguồn lấy nhóm từ chính dữ liệu (`bySales`, `sourceRows`), có dòng Chưa chia sales / Không rõ, không lấy từ danh sách nhân viên. Lọc ô trống ở Requests: giá trị `none`.
- **So kỳ trước** qua `prevPeriod` (`period.ts`) + `Delta`: tháng đang chạy so tới cùng ngày tháng trước, tháng tương lai không so. Tháng trên địa chỉ đọc bằng `parseMonth`.
- **Doanh thu tour ở Tổng quan** (`tourFigures`, `periodRows`) = tổng giá bán mọi booking đã chốt theo ngày về, gồm tour chưa đi và chưa gửi điều hành, không tính huỷ / giữ chỗ (người dùng chốt 12/2026, theo dashboard cũ). Biên = lợi nhuận / doanh thu của booking đã có chi phí, không lấy trung bình % từng booking; Biên ước tính thay số cho tour chưa đi và booking chưa có chi phí, tour đã đi giữ số thật. **Lãi tour, Báo cáo tháng** lấy từ `monthTours`, có thêm chênh tỷ giá, phí thanh toán, phí huỷ; tiền đang có `cashOnHand`; hạn trả NCC `payableDue`.
- **Hoa hồng** hiện ở đâu cũng qua `visibleCommission(c, viewerId, all)`; màn Hoa hồng & KPI và file Excel dùng chung `commissionReport`.
- `/overview` chỉ cho `canViewOverview`; sales và điều hành xem số của mình ở Dashboard.
- Test đối chiếu giữa các màn: `tests/reports-db.test.ts`, `tests/money-flow-db.test.ts`.

## Bảo mật

- Số tiền của booking kiểm `canSeeBooking`; khách `canViewCustomers` / `canMessageCustomer`. Ops thấy giá bán ở mọi nơi, chỉ ẩn Lợi nhuận và Hoa hồng.
- Thông báo không gắn chuyến đi: `notifyUsers` / `notifyRoles`. Việc nhạy cảm mới: ghi `audit()` rồi thêm câu chữ ở `src/lib/domain/audit-log.ts` để hiện ở Quản trị › Nhật ký.
- Giới hạn lượt thử: `hit` / `settle` (`src/lib/auth/rate-limit.ts`). AI đọc chữ tự do qua `maskContacts`.
