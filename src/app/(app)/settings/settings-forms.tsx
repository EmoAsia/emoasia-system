"use client";

import { saveSettings } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { QUOTE_ROUNDINGS, QUOTE_ROUNDING_LABEL } from "@/lib/domain/quote";
import type { Settings } from "@/lib/domain/types";

/** Thông số kinh doanh chia tab: mỗi form chỉ gửi ô của tab mình (saveSettings chỉ ghi các ô có trên form). */
export function PricingSettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu giá & báo giá" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Tỉ giá USD → VND" htmlFor="usdRate" error={e.usdRate}><Input id="usdRate" name="usdRate" inputMode="numeric" defaultValue={s.usdRate} /></Field>
          <Field label="Ngưỡng cảnh báo margin cao (%)" htmlFor="highMarginThreshold" error={e.highMarginThreshold} info="Khi booking đang điều mà margin vượt ngưỡng → nghi chưa nhập đủ chi phí">
            <Input id="highMarginThreshold" name="highMarginThreshold" inputMode="decimal" defaultValue={s.highMarginThreshold} />
          </Field>
          <Field label="Margin tối thiểu B2C (%)" htmlFor="minMarginB2C" error={e.minMarginB2C}><Input id="minMarginB2C" name="minMarginB2C" inputMode="decimal" defaultValue={s.minMarginB2C} /></Field>
          <Field label="Margin tối thiểu đoàn ≥ 10 khách (%)" htmlFor="minMarginGroup10" error={e.minMarginGroup10}><Input id="minMarginGroup10" name="minMarginGroup10" inputMode="decimal" defaultValue={s.minMarginGroup10} /></Field>
          <Field label="Margin tối thiểu đoàn > 20 khách (%)" htmlFor="minMarginGroup20" error={e.minMarginGroup20}><Input id="minMarginGroup20" name="minMarginGroup20" inputMode="decimal" defaultValue={s.minMarginGroup20} /></Field>
          <Field label="% cọc gợi ý (trên land tour)" htmlFor="depositPercent" error={e.depositPercent}><Input id="depositPercent" name="depositPercent" inputMode="decimal" defaultValue={s.depositPercent ?? 30} /></Field>
          <Field label="Làm tròn giá báo giá mới" htmlFor="quoteRounding" error={e.quoteRounding} info="Làm tròn lên: giá / khách lên 10.000đ, USD lên 1 USD, tổng = giá / khách × số khách. Như sheet: giá / khách = tổng ÷ số khách, USD làm tròn thường, tổng USD = tổng VND ÷ tỉ giá. Từng báo giá vẫn đổi được.">
            <select id="quoteRounding" name="quoteRounding" defaultValue={s.quoteRounding ?? "UP"} className="h-9 w-full rounded-md border bg-transparent px-2 text-sm">
              {QUOTE_ROUNDINGS.map((r) => <option key={r} value={r}>{QUOTE_ROUNDING_LABEL[r]}</option>)}
            </select>
          </Field>
          <Field label="Hiệu lực báo giá (ngày)" htmlFor="quoteValidDays" error={e.quoteValidDays} info="Hiện trên chương trình gửi khách"><Input id="quoteValidDays" name="quoteValidDays" inputMode="numeric" defaultValue={s.quoteValidDays ?? 14} /></Field>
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
          <Field label="Tên công ty (invoice)" htmlFor="companyName" error={e.companyName}><Input id="companyName" name="companyName" defaultValue={s.companyName} placeholder="EMOASIA TRAVEL" /></Field>
          <Field label="Điện thoại công ty (invoice)" htmlFor="companyPhone" error={e.companyPhone}><Input id="companyPhone" name="companyPhone" defaultValue={s.companyPhone} placeholder="(+84) …" /></Field>
          <Field label="Head office (invoice)" htmlFor="companyAddress" error={e.companyAddress}><Input id="companyAddress" name="companyAddress" defaultValue={s.companyAddress} /></Field>
          <Field label="Branch office (invoice)" htmlFor="companyBranch" error={e.companyBranch}><Input id="companyBranch" name="companyBranch" defaultValue={s.companyBranch} /></Field>
          <Field label="Hướng dẫn thanh toán (in cuối invoice)" htmlFor="invoicePaymentInfo" error={e.invoicePaymentInfo} className="col-span-full" info="Tài khoản ngân hàng, link OnePay / Wise… — tiếng Anh, khách đọc">
            <Textarea id="invoicePaymentInfo" name="invoicePaymentInfo" rows={4} defaultValue={s.invoicePaymentInfo} />
          </Field>
        </>
      )}
    </InlineActionForm>
  );
}

export function ListSettingsForm({ s }: { s: Settings }) {
  return (
    <InlineActionForm action={saveSettings} submitLabel="Lưu danh mục chọn" className="max-w-3xl sm:grid-cols-2">
      {(e) => (
        <>
          <Field label="Nguồn request (mỗi dòng 1 nguồn)" htmlFor="requestSources" error={e.requestSources}><Textarea id="requestSources" name="requestSources" rows={6} defaultValue={s.requestSources.join("\n")} /></Field>
          <Field label="Phương thức thanh toán (mỗi dòng 1 loại)" htmlFor="paymentMethods" error={e.paymentMethods}><Textarea id="paymentMethods" name="paymentMethods" rows={6} defaultValue={s.paymentMethods.join("\n")} /></Field>
          <Field label="Người giữ quỹ (mỗi dòng 1 người)" htmlFor="fundHolders" error={e.fundHolders} info="Chọn ở form quỹ (Tài chính › Quỹ & danh mục). Bỏ một người khỏi đây không xoá tên ở quỹ đang gán."><Textarea id="fundHolders" name="fundHolders" rows={6} defaultValue={(s.fundHolders ?? []).join("\n")} /></Field>
        </>
      )}
    </InlineActionForm>
  );
}
