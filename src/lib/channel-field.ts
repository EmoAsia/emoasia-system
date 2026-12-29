import { stripThousands } from "./domain/money-text";
import { z } from "zod";
import { CHANNELS, channelOfSource, type Channel } from "./domain/channel";
import type { Customer } from "./domain/types";

/** Hai ô Kênh bán + Đối tác của form request / booking; ô không gửi lên (kết nối AI) = để nơi gọi tự quyết */
export const channelFields = {
  channel: z.enum(CHANNELS).optional().or(z.literal("").transform(() => undefined)),
  partnerId: z.string().trim().optional().transform((v) => v || undefined),
};

/** Chọn đối tác thì là B2B; chưa chọn kênh thì suy theo nguồn. Đối tác phải là hồ sơ Đại lý */
export function readChannel(
  v: { channel?: Channel; partnerId?: string; source?: string },
  customers: Customer[],
): { channel: Channel; partnerId?: string } | { error: string } {
  const channel = v.channel ?? (v.partnerId ? "B2B" : channelOfSource(v.source));
  if (channel !== "B2B" || !v.partnerId) return { channel };
  return customers.some((c) => c.id === v.partnerId && c.agency) ? { channel, partnerId: v.partnerId } : { error: "Hồ sơ này không phải Đại lý" };
}

/** Giá đại lý bán cho khách (đại lý ăn chia) — trống = nhập giá booking bằng tay */
export const partnerSellField = z.preprocess((x) => (x === "" || x == null ? undefined : stripThousands(x)), z.coerce.number({ invalid_type_error: "Nhập số" }).positive("Phải lớn hơn 0").optional());
