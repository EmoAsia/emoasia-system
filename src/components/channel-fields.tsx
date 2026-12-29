"use client";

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
