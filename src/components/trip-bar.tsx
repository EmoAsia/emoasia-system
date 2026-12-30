import { ArrowUpRight, Check } from "lucide-react";
import Link from "next/link";
import { ToneBadge } from "@/components/status-badge";
import { BookingNav } from "@/components/booking-nav";
import { TripSubTabs, TripTabs } from "@/components/trip-tabs";
import { fmtDate } from "@/lib/domain/dates";
import { TRIP_STAGE_LABEL, TRIP_STAGES, type TripStage } from "@/lib/domain/trip";
import type { TripNavItem, TripNavKey } from "@/lib/trip-nav";
import { HEAD_BOX } from "@/components/lean";
import { cn } from "@/lib/utils";

/**
 * Đầu trang chuyến đi dùng chung (trang Chuyến đi + trang con của booking):
 * ai · khi nào · trạng thái → giai đoạn → (bước tiếp theo, qua children) → các mục. Ẩn khi in.
 */
export function TripBar({
  bookingNo, code, customerName, startDate, endDate, pax, badges, people, items, active, stage, children, link, actions,
}: {
  /** Thao tác đầu trang (booking): cùng hàng với tên khách, canh phải; có actions = bố cục booking (tên to, số booking trong dòng phụ) */
  actions?: React.ReactNode;
  /** Số booking cố định (booking, hoặc request đã chốt) */
  bookingNo?: string;
  code?: string;
  customerName: string;
  startDate?: string;
  endDate?: string;
  pax?: number | string;
  badges?: React.ReactNode;
  people?: string;
  items: TripNavItem[];
  /** Mục đang mở; bỏ trống = khung chung của booking, tự lấy theo địa chỉ */
  active?: TripNavKey;
  stage?: TripStage;
  /** Chèn giữa giai đoạn và hàng mục (vd. bước tiếp theo) */
  children?: React.ReactNode;
  /** Link sang phía bên kia: booking → request gốc, request đã chốt → booking */
  link?: { href: string; label: string };
}) {
  const when = startDate ? `${fmtDate(startDate)}${endDate && endDate !== startDate ? ` → ${fmtDate(endDate)}` : ""}` : undefined;
  const meta = [when, pax ? `${pax} khách` : undefined, people].filter(Boolean).join(" · ");
  if (actions) {
    const sub = [bookingNo, code, meta].filter(Boolean);
    return (
      <div className="space-y-3 print:hidden">
        <div className={cn(HEAD_BOX, "flex flex-col gap-x-6 gap-y-2 lg:flex-row lg:items-start lg:justify-between")}>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-2xl leading-tight font-semibold tracking-tight">{customerName}</h1>
              {badges}
            </div>
            <p className="text-sm text-muted-foreground tabular-nums">
              {sub.map((x, i) => (
                <span key={i} className={cn(i === 1 && code && "max-sm:hidden")} title={i === 0 ? "Số booking" : i === 1 && code ? "Code tour" : undefined}>
                  <span className={cn(i === 1 && code && "font-mono text-xs")}>{x}</span>{(i < sub.length - 1 || link) && " · "}
                </span>
              ))}
              {link && <Link href={link.href} className="text-primary hover:underline">{link.label}</Link>}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 lg:pt-1 max-sm:[&_:is(button,a)]:gap-1 max-sm:[&_:is(button,a)]:px-2">{actions}</div>
        </div>
        {children}
        {active ? (
          <>
            <TripTabs items={items} active={active} />
            <TripSubTabs items={items} active={active} />
          </>
        ) : <BookingNav items={items} />}
      </div>
    );
  }
  return (
    <div className="space-y-3 print:hidden">
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {bookingNo && <span className="rounded border px-1.5 font-mono text-sm font-medium" title="Số booking">{bookingNo}</span>}
          {code ? <span className="font-mono text-sm text-muted-foreground" title="Code tour">{code}</span> : <ToneBadge t="gray">Chưa có code</ToneBadge>}
          <h1 className="text-lg leading-tight font-semibold">{customerName}</h1>
          {badges}
        </div>
        {(meta || link) && (
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground tabular-nums">
            {meta && <span>{meta}</span>}
            {link && <Link href={link.href} className="inline-flex items-center gap-0.5 text-primary hover:underline">{link.label} <ArrowUpRight className="size-3.5" /></Link>}
          </p>
        )}
      </div>
      {stage && <StageSteps stage={stage} />}
      {children}
      {active ? (
        <>
          <TripTabs items={items} active={active} />
          <TripSubTabs items={items} active={active} />
        </>
      ) : <BookingNav items={items} />}
    </div>
  );
}

/** Tiến trình giai đoạn: chỉ để xem (không phải nút) */
export function StageSteps({ stage }: { stage: TripStage }) {
  if (stage === "HOLD" || stage === "LOST" || stage === "CANCELLED") {
    return <p className="text-xs text-muted-foreground">Giai đoạn: <ToneBadge t={stage === "HOLD" ? "amber" : "gray"}>{TRIP_STAGE_LABEL[stage]}</ToneBadge></p>;
  }
  const idx = TRIP_STAGES.indexOf(stage);
  return (
    <div aria-label={`Giai đoạn ${idx + 1}/${TRIP_STAGES.length}: ${TRIP_STAGE_LABEL[stage]}`} role="group">
      <ol className="hidden flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:flex">
        {TRIP_STAGES.map((s, i) => (
          <li key={s} className="flex items-center gap-2" aria-current={i === idx ? "step" : undefined}>
            <span className={cn("inline-flex items-center gap-1.5", i < idx && "text-muted-foreground", i === idx && "font-semibold text-primary", i > idx && "text-muted-foreground/70")}>
              {i < idx ? (
                <Check className="size-3 text-primary/60" />
              ) : (
                <span className={cn("size-2 rounded-full", i === idx ? "bg-primary ring-3 ring-primary/20" : "border border-muted-foreground/40")} />
              )}
              {TRIP_STAGE_LABEL[s]}
            </span>
            {i < TRIP_STAGES.length - 1 && <span className="h-px w-4 bg-border" />}
          </li>
        ))}
      </ol>
      <div className="space-y-1 sm:hidden">
        <p className="text-xs">
          <span className="text-muted-foreground">Giai đoạn {idx + 1}/{TRIP_STAGES.length} · </span>
          <span className="font-semibold text-primary">{TRIP_STAGE_LABEL[stage]}</span>
        </p>
        <div className="flex gap-1">
          {TRIP_STAGES.map((s, i) => (
            <span key={s} className={cn("h-1 flex-1 rounded-full", i < idx ? "bg-primary/40" : i === idx ? "bg-primary" : "bg-muted")} />
          ))}
        </div>
      </div>
    </div>
  );
}
