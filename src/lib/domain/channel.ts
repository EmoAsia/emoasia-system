import type { ID, Settings } from "./types";

/** Kênh bán: khách lẻ trực tiếp · đại lý gửi khách · sàn bán tour */
export const CHANNELS = ["B2C", "B2B", "OTA"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_INFO = "B2C: khách đặt trực tiếp. B2B: đại lý gửi khách. OTA: khách đặt qua sàn bán tour. Quyết định % lãi chuẩn của báo giá mới và cách tách số ở Tổng quan; không đổi hoa hồng.";

/** Mức chuẩn khi Thông số kinh doanh chưa đặt, % trên giá vốn (= 10% và 32% trên giá bán) */
export const DEFAULT_MARGIN_B2B = 11.11;
export const DEFAULT_MARGIN_OTA = 47.06;

type Margins = Pick<Settings, "minMarginB2C" | "minMarginGroup10" | "minMarginGroup20" | "minMarginB2B" | "minMarginOTA">;

/**
 * Thông số với mức lãi chuẩn của kênh. B2C theo cỡ đoàn như cũ; B2B và OTA một mức cho mọi cỡ đoàn. Mọi hàm nhận `settings` để tính
 * mức lãi (`minMarginFor`, `defaultMargins`, `retrip`, `tiersOf`) dùng kết quả này nên không phải truyền kênh đi khắp nơi.
 */
export function channelSettings<S extends Margins>(s: S, channel?: Channel): S {
  if (channel !== "B2B" && channel !== "OTA") return s;
  const m = channel === "B2B" ? s.minMarginB2B ?? DEFAULT_MARGIN_B2B : s.minMarginOTA ?? DEFAULT_MARGIN_OTA;
  return { ...s, minMarginB2C: m, minMarginGroup10: m, minMarginGroup20: m };
}

/** Kênh suy từ ô Nguồn (người dùng chưa chọn kênh) */
export const channelOfSource = (source?: string): Channel => (/^\s*b2b\s*$/i.test(source ?? "") ? "B2B" : /^\s*ota\s*$/i.test(source ?? "") ? "OTA" : "B2C");

/** `sharePct`: đại lý ăn chia, % công ty hưởng */
export interface Partner { id: ID; name: string; sharePct?: number }

/** Nhãn hiện cạnh chuyến: B2C là mặc định nên không hiện */
export const channelTag = (channel?: Channel, partner?: string): string => (!channel || channel === "B2C" ? "" : partner ? `${channel} · ${partner}` : channel);

/** Kênh để tính giá tham khảo của tour mẫu: bán lẻ được thì theo B2C */
export const tourChannel = (channels?: Channel[]): Channel => (!channels?.length || channels.includes("B2C") ? "B2C" : channels[0]);

/** Tour đúng kênh lên trước, giữ thứ tự cũ trong từng nhóm */
export const forChannel = <T extends { channels?: Channel[] }>(tours: T[], channel: Channel): T[] => {
  const fit = (t: T) => (t.channels ?? ["B2C"]).includes(channel);
  return [...tours.filter(fit), ...tours.filter((t) => !fit(t))];
};

/** Giá trị ô lọc "Kênh bán" của danh sách: kênh, hoặc 1 đối tác */
export const channelFilterValues = (channel: Channel, partnerId?: string): string[] => (partnerId ? [channel, `p:${partnerId}`] : [channel]);
export const channelFilterOptions = (partners: Partner[]) => [
  ...CHANNELS.map((c) => ({ value: c as string, label: c as string })),
  ...partners.map((p) => ({ value: `p:${p.id}`, label: `B2B · ${p.name}` })),
];
