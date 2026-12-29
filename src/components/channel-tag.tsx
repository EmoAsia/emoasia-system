import { channelTag, type Channel } from "@/lib/domain/channel";
import { cn } from "@/lib/utils";

/** Nhãn B2B · đối tác / OTA cạnh tên chuyến; B2C không hiện */
export function ChannelTag({ channel, partner, className }: { channel?: Channel; partner?: string; className?: string }) {
  const text = channelTag(channel, partner);
  return text ? <span title="Kênh bán" className={cn("inline-block max-w-full truncate rounded bg-violet-100 px-1.5 text-[11px] leading-[18px] font-medium whitespace-nowrap text-violet-800 dark:bg-violet-500/20 dark:text-violet-200", className)}>{text}</span> : null;
}
