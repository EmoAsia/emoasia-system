import { Mail, MessageCircle, Phone } from "lucide-react";
import { waDigits } from "@/lib/domain/message";
import type { FollowUpChannel } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

/** Link WhatsApp của khách; số viết kiểu nội địa (0400…) thiếu mã nước thì không có link — đoán sai là mở chat với người khác */
export function waHref(phone: string | undefined | null): string | undefined {
  const d = waDigits(phone ?? undefined);
  return d.length >= 8 && !d.startsWith("0") ? `https://wa.me/${d}` : undefined;
}
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/** SĐT / email ở hồ sơ: bấm số để gọi, có WhatsApp khi đủ mã nước */
export function Contact({ kind, value }: { kind: "phone" | "email"; value?: string | null }) {
  if (!value) return <>—</>;
  if (kind === "email") return <a href={`mailto:${value}`} className="break-all hover:underline">{value}</a>;
  const wa = waHref(value);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={telHref(value)} className="hover:underline">{value}</a>
      {wa
        ? <a href={wa} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">WhatsApp</a>
        : /^\s*0(?!0)/.test(value) && <span className="text-xs text-amber-700">thiếu mã nước</span>}
    </span>
  );
}

const BTN = "inline-flex items-center gap-1.5 rounded-md border bg-card text-xs font-medium transition-colors hover:bg-muted";

/** Nút liên hệ khách: WhatsApp · Gọi · Email (chỉ hiện kênh có). `compact`: chỉ icon, cho dòng danh sách */
export function ContactButtons({ phone, email, name, compact, onUse }: {
  phone?: string;
  email?: string;
  name: string;
  compact?: boolean;
  /** Bấm kênh nào → vd. chọn sẵn Kênh ở form follow-up */
  onUse?: (c: FollowUpChannel) => void;
}) {
  const wa = waHref(phone);
  const items = [
    wa && { c: "WHATSAPP" as const, href: wa, label: "WhatsApp", icon: MessageCircle, blank: true },
    phone && { c: "CALL" as const, href: telHref(phone), label: compact ? "Gọi" : phone, icon: Phone, blank: false },
    email && { c: "EMAIL" as const, href: `mailto:${email}`, label: compact ? "Email" : email, icon: Mail, blank: false },
  ].filter((x): x is Exclude<typeof x, "" | undefined | false> => !!x);
  if (!items.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center", compact ? "gap-1" : "gap-1.5")}>
      {items.map(({ c, href, label, icon: Icon, blank }) => (
        <a
          key={c}
          href={href}
          {...(blank ? { target: "_blank", rel: "noreferrer" } : {})}
          onClick={() => onUse?.(c)}
          aria-label={`${c === "CALL" ? "Gọi" : label} ${name}`}
          title={compact ? `${label} · ${c === "EMAIL" ? email : phone}` : undefined}
          className={cn(BTN, compact ? "size-7 justify-center text-muted-foreground hover:text-foreground" : "h-8 max-w-full px-2.5")}
        >
          <Icon className="size-3.5 shrink-0" />{!compact && <span className="truncate">{label}</span>}
        </a>
      ))}
    </span>
  );
}
