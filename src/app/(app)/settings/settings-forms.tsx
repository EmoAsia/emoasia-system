"use client";

import { DEFAULT_MARGIN_B2B, DEFAULT_MARGIN_OTA } from "@/lib/domain/channel";
import { CUTOFF_DAYS } from "@/lib/domain/booking-state";
import { saveSettings } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_CHILD_PCT } from "@/lib/domain/quote";
import { agesOf } from "@/lib/domain/guests";
import { PROFIT_RATE_LABEL } from "@/lib/domain/labels";
import { PROFIT_RATES, type Settings } from "@/lib/domain/types";

/** Thông số kinh doanh chia tab: mỗi form chỉ gửi ô của tab mình (saveSettings chỉ ghi các ô có trên form). */
export function PricingSettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu giá & báo giá" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Tỷ giá USD → VND" htmlFor="usdRate" error={e.usdRate}><Input id="usdRate" name="usdRate" inputMode="numeric" defaultValue={s.usdRate} /></Field>
          <Field label="Lãi tour & hoa hồng" htmlFor="profitRate" error={e.profitRate} info="VND thực nhận: tiền USD khách trả tính theo tỷ giá lúc về quỹ, phần chưa thu tạm tính tỷ giá booking. Tỷ giá booking: cả tour theo một tỷ giá, chênh lệch ghi riêng ở Báo cáo tháng. KPI doanh số luôn theo tỷ giá booking. Đổi cách tính không sửa số của tour đã hoàn tất.">
            <NativeSelect id="profitRate" name="profitRate" defaultValue={s.profitRate ?? "RECEIVED"}>
              {PROFIT_RATES.map((k) => <option key={k} value={k}>{PROFIT_RATE_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Ngưỡng cảnh báo margin cao (%)" htmlFor="highMarginThreshold" error={e.highMarginThreshold} info="Khi booking đang điều mà margin (trên giá bán) vượt ngưỡng → nghi chưa nhập đủ chi phí">
            <Input id="highMarginThreshold" name="highMarginThreshold" inputMode="decimal" defaultValue={s.highMarginThreshold} />
          </Field>
          <Field label="Lãi chuẩn B2C (%)" htmlFor="minMarginB2C" error={e.minMarginB2C} info="Các mức lãi chuẩn đều tính trên chi phí như sheet: chi phí 100, lãi 17% thì bán 117. Booking dưới mức này báo margin thấp."><Input id="minMarginB2C" name="minMarginB2C" inputMode="decimal" defaultValue={s.minMarginB2C} /></Field>
          <Field label="Lãi chuẩn đoàn ≥ 10 khách (%)" htmlFor="minMarginGroup10" error={e.minMarginGroup10}><Input id="minMarginGroup10" name="minMarginGroup10" inputMode="decimal" defaultValue={s.minMarginGroup10} /></Field>
          <Field label="Lãi chuẩn đoàn > 20 khách (%)" htmlFor="minMarginGroup20" error={e.minMarginGroup20}><Input id="minMarginGroup20" name="minMarginGroup20" inputMode="decimal" defaultValue={s.minMarginGroup20} /></Field>
          <Field label="Lãi chuẩn B2B (%)" htmlFor="minMarginB2B" error={e.minMarginB2B} info="Mọi cỡ đoàn. Dùng cho báo giá mới của request / booking kênh B2B và cảnh báo margin thấp."><Input id="minMarginB2B" name="minMarginB2B" inputMode="decimal" defaultValue={s.minMarginB2B ?? DEFAULT_MARGIN_B2B} /></Field>
          <Field label="Lãi chuẩn OTA (%)" htmlFor="minMarginOTA" error={e.minMarginOTA} info="Đã gồm phần sàn thu. Dùng cho báo giá mới của request / booking kênh OTA và cảnh báo margin thấp."><Input id="minMarginOTA" name="minMarginOTA" inputMode="decimal" defaultValue={s.minMarginOTA ?? DEFAULT_MARGIN_OTA} /></Field>
          <Field label="Cộng thêm cho giá cũ (% mỗi năm)" htmlFor="oldPricePct" error={e.oldPricePct} info="Dịch vụ chưa có giá cho ngày sử dụng thì báo giá tự lấy giá cùng ngày năm trước, cộng thêm % này cho mỗi năm. 0 = giữ nguyên giá cũ."><Input id="oldPricePct" name="oldPricePct" inputMode="decimal" defaultValue={s.oldPricePct ?? 0} /></Field>
          <Field label="% cọc" info="Gợi ý cho báo giá mới, tính trên land tour" htmlFor="depositPercent" error={e.depositPercent}><Input id="depositPercent" name="depositPercent" inputMode="decimal" defaultValue={s.depositPercent ?? 30} /></Field>
          <Field label="Tuổi trẻ em từ" htmlFor="childFrom" error={e.childFrom} info="Nhỏ hơn là em bé: miễn phí, không tính vào số khách. Báo giá, booking đã tạo giữ mốc cũ."><Input id="childFrom" name="childFrom" inputMode="numeric" defaultValue={agesOf(s).childFrom} /></Field>
          <Field label="Tuổi người lớn từ" htmlFor="adultFrom" error={e.adultFrom} info="Từ tuổi này tính như người lớn. Báo giá, booking đã tạo giữ mốc cũ."><Input id="adultFrom" name="adultFrom" inputMode="numeric" defaultValue={agesOf(s).adultFrom} /></Field>
          <Field label="Giá trẻ em (% giá người lớn)" htmlFor="childPct" error={e.childPct} info="Gợi ý cho báo giá mới, trẻ em ngủ chung với bố mẹ. Tính trên land tour. Kê thêm giường hoặc trẻ trả giá khác thì sửa ngay trong báo giá."><Input id="childPct" name="childPct" inputMode="decimal" defaultValue={s.childPct ?? DEFAULT_CHILD_PCT} /></Field>
          <Field label="Vé máy bay trẻ em (% vé người lớn)" htmlFor="childAirPct" error={e.childAirPct} info="Cho báo giá mới từ danh mục; báo giá đã tạo giữ mức cũ."><Input id="childAirPct" name="childAirPct" inputMode="decimal" defaultValue={s.childAirPct ?? 100} /></Field>
          <Field label="Hiệu lực báo giá (ngày)" htmlFor="quoteValidDays" error={e.quoteValidDays} info="Hiện trên chương trình gửi khách"><Input id="quoteValidDays" name="quoteValidDays" inputMode="numeric" defaultValue={s.quoteValidDays ?? 14} /></Field>
          <Field label="Cut-off (số ngày trước ngày đến)" htmlFor="serviceCutoffDays" error={e.serviceCutoffDays} info="Hạn chốt dịch vụ với NCC. Booking mới tự có hạn này; quá hạn mà còn dịch vụ chưa xác nhận thì báo đỏ. Sửa cho từng booking ở Thông tin điều hành."><Input id="serviceCutoffDays" name="serviceCutoffDays" inputMode="numeric" defaultValue={s.serviceCutoffDays ?? CUTOFF_DAYS} /></Field>
        </>
      )}
    </InlineActionForm>
  );
}

export function CompanySettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu thông tin công ty" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="WhatsApp công ty" htmlFor="companyWhatsapp" error={e.companyWhatsapp} info="Nút “Chat on WhatsApp” trên chương trình (sales chưa có số riêng)"><Input id="companyWhatsapp" name="companyWhatsapp" defaultValue={s.companyWhatsapp} placeholder="+84 …" /></Field>
          <Field label="Email công ty" htmlFor="companyEmail" error={e.companyEmail}><Input id="companyEmail" name="companyEmail" defaultValue={s.companyEmail} /></Field>
          <Field label="Website" htmlFor="companyWebsite" error={e.companyWebsite}><Input id="companyWebsite" name="companyWebsite" defaultValue={s.companyWebsite} /></Field>
          <Field label="Tên công ty" htmlFor="companyName" error={e.companyName}><Input id="companyName" name="companyName" defaultValue={s.companyName} placeholder="EMOASIA TRAVEL" /></Field>
          <Field label="Điện thoại" htmlFor="companyPhone" error={e.companyPhone}><Input id="companyPhone" name="companyPhone" defaultValue={s.companyPhone} placeholder="(+84) …" /></Field>
          <Field label="Head office" htmlFor="companyAddress" error={e.companyAddress}><Input id="companyAddress" name="companyAddress" defaultValue={s.companyAddress} /></Field>
          <Field label="Branch office" htmlFor="companyBranch" error={e.companyBranch}><Input id="companyBranch" name="companyBranch" defaultValue={s.companyBranch} /></Field>
          <Field label="Hướng dẫn thanh toán" htmlFor="invoicePaymentInfo" error={e.invoicePaymentInfo} className="col-span-full" info="Tài khoản ngân hàng, link OnePay / Wise… — tiếng Anh, khách đọc">
            <Textarea id="invoicePaymentInfo" name="invoicePaymentInfo" rows={4} defaultValue={s.invoicePaymentInfo} />
          </Field>
        </>
      )}
    </InlineActionForm>
  );
}

export function ListSettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Nguồn request" info="Mỗi dòng 1 nguồn" htmlFor="requestSources" error={e.requestSources}><Textarea id="requestSources" name="requestSources" rows={6} defaultValue={s.requestSources.join("\n")} /></Field>
          <Field label="Phương thức thanh toán" info="Mỗi dòng 1 loại" htmlFor="paymentMethods" error={e.paymentMethods}><Textarea id="paymentMethods" name="paymentMethods" rows={6} defaultValue={s.paymentMethods.join("\n")} /></Field>
          <Field label="Người giữ quỹ" htmlFor="fundHolders" error={e.fundHolders} info="Chọn ở form quỹ (Tài chính › Quỹ & danh mục). Bỏ một người khỏi đây không xoá tên ở quỹ đang gán."><Textarea id="fundHolders" name="fundHolders" rows={6} defaultValue={(s.fundHolders ?? []).join("\n")} /></Field>
        </>
      )}
    </InlineActionForm>
  );
}
