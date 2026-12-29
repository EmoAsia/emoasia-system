"use client";

import type { BookingCurrency } from "@/lib/domain/types";
import { MoneyInput } from "@/components/money-input";
import { useState } from "react";
import { Field, NativeSelect } from "@/components/form-field";
import { CHANNEL_INFO, CHANNELS, channelOfSource, type Channel, type Partner } from "@/lib/domain/channel";

/** Trạng thái 2 ô Kênh bán + Đối tác. Chưa chọn tay thì theo ô Nguồn (nguồn B2B → B2B) */
export function useChannel(init: { channel?: Channel; partnerId?: string } = {}) {
  const [channel, setChannel] = useState<Channel>(init.channel ?? "B2C");
  const [partnerId, setPartnerId] = useState(init.partnerId ?? "");
  const [touched, setTouched] = useState(!!init.channel && init.channel !== "B2C");
  return {
    channel, partnerId, setPartnerId,
    pick: (c: Channel) => { setChannel(c); setTouched(true); },
    onSource: (source: string) => { if (!touched) setChannel(channelOfSource(source)); },
  };
}

export function ChannelFields({ form, partners, idPrefix = "", errors }: { form: ReturnType<typeof useChannel>; partners: Partner[]; idPrefix?: string; errors: Record<string, string | undefined> }) {
  return (
    <>
      <Field label="Kênh bán" htmlFor={`${idPrefix}channel`} error={errors.channel} info={CHANNEL_INFO}>
        <NativeSelect id={`${idPrefix}channel`} name="channel" value={form.channel} onChange={(e) => form.pick(e.target.value as Channel)}>
          {CHANNELS.map((c) => <option key={c}>{c}</option>)}
        </NativeSelect>
      </Field>
      {form.channel === "B2B" && (
        <Field label="Đối tác" htmlFor={`${idPrefix}partnerId`} error={errors.partnerId} info="Đại lý gửi khách. Thêm đại lý mới: hồ sơ Khách hàng › Sửa › Loại hồ sơ = Đại lý.">
          <NativeSelect id={`${idPrefix}partnerId`} name="partnerId" value={form.partnerId} onChange={(e) => form.setPartnerId(e.target.value)}>
            <option value="">— Chưa chọn —</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </Field>
      )}
    </>
  );
}

/** Đại lý ăn chia đang chọn (có % công ty) */
export const sharePartner = (form: ReturnType<typeof useChannel>, partners: Partner[]) => (form.channel === "B2B" ? partners.find((p) => p.id === form.partnerId && p.sharePct != null) : undefined);

/** Giá đại lý bán cho khách: nhập ô này thì giá booking tự tính, các ô giá khác ẩn đi */
export function PartnerSellField({ partner, currency, value, onChange, error, idPrefix = "", readOnly }: { partner: Partner; currency: BookingCurrency; value: string; onChange: (v: string) => void; error?: string; idPrefix?: string; readOnly?: boolean }) {
  return (
    <Field label={`Giá bán cho khách (${currency})`} htmlFor={`${idPrefix}partnerSell`} error={error} info={`Giá ${partner.name} bán cho khách. Giá booking tự tính = chi phí trên phiếu điều tour + ${partner.sharePct}% × (giá này − chi phí), đổi theo chi phí tới khi Hoàn tất tour. Để trống nếu nhập thẳng số đã chia.`}>
      <MoneyInput id={`${idPrefix}partnerSell`} name="partnerSell" currency={currency} value={value} onChange={onChange} readOnly={readOnly} />
    </Field>
  );
}
