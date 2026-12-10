"use client";

import { InfoTip } from "@/components/info-tip";
import type { SummaryCtl } from "@/components/data-table";
import type { PeriodKey } from "@/lib/domain/period";
import { cn } from "@/lib/utils";

/** Ô số liệu gọn phía trên bảng; có `quick` thì bấm để lọc bảng theo ô đó */
export function SumCard({
  label, value, hint, info, tone, quick, ctl,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  info?: React.ReactNode;
  tone?: "warn" | "bad" | "good";
  /** Khoá bộ lọc nhanh của DataTable */
  quick?: string;
  ctl?: SummaryCtl;
}) {
  const active = !!quick && ctl?.quick === quick;
  const clickable = !!quick && !!ctl;
  const body = (
    <>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">{label}{info && !clickable && <InfoTip>{info}</InfoTip>}</div>
      <div className={cn("truncate text-lg font-semibold tabular-nums", tone === "warn" && "text-amber-600", tone === "bad" && "text-rose-600", tone === "good" && "text-emerald-600")}>{value}</div>
      {hint && <div className="truncate text-xs text-muted-foreground">{hint}</div>}
    </>
  );
  const cls = "min-w-0 rounded-lg border bg-card px-3 py-2 text-left";
  if (!clickable) return <div className={cls}>{body}</div>;
  // ⓘ là nút → đặt ngoài nút lọc (không lồng button trong button)
  return (
    <div className="relative min-w-0">
    <button
      type="button"
      aria-pressed={active}
      title={active ? "Bấm để bỏ lọc" : "Bấm để lọc bảng"}
      onClick={() => ctl!.toggleQuick(quick!)}
      className={cn(cls, "w-full transition-colors hover:border-primary/50 hover:bg-muted/40", active && "border-primary bg-primary/5 ring-1 ring-primary")}
    >
      {body}
    </button>
    {info && <span className="absolute top-1.5 right-2"><InfoTip>{info}</InfoTip></span>}
    </div>
  );
}

export function SumGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5", className)}>{children}</div>;
}

/** Hàng đếm nhanh "Hôm nay 1 · 7 ngày qua 4 · Tháng này 9" — bấm để lọc thời gian */
export function PeriodCountsBar({
  label, counts, ctl, field, future,
}: {
  label: string;
  counts: { today: number; week: number; month: number };
  ctl: SummaryCtl;
  /** Cột ngày (khi bảng lọc thời gian theo nhiều cột) */
  field?: string;
  future?: boolean;
}) {
  const items: [PeriodKey, string, number][] = [
    ["today", "Hôm nay", counts.today],
    ["7d", future ? "7 ngày tới" : "7 ngày qua", counts.week],
    ["month", "Tháng này", counts.month],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}:</span>
      {items.map(([k, l, n]) => {
        const active = ctl.period === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={active}
            onClick={() => ctl.setPeriod(active ? undefined : k, field)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors hover:bg-muted",
              active && "border-primary bg-primary/10 text-primary",
            )}
          >
            {l} <b className="tabular-nums">{n}</b>
          </button>
        );
      })}
    </div>
  );
}
