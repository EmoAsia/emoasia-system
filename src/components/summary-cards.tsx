"use client";

import { InfoTip } from "@/components/info-tip";
import type { SummaryCtl } from "@/components/data-table";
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
      <div className={cn("truncate text-lg font-semibold tracking-tight tabular-nums", tone === "warn" && "text-amber-700", tone === "bad" && "text-rose-700", tone === "good" && "text-emerald-700")}>{value}</div>
      {hint && <div className="truncate text-xs text-muted-foreground">{hint}</div>}
    </>
  );
  const cls = "min-w-0 px-4 py-2.5 text-left";
  if (!clickable) return <div className={cls}>{body}</div>;
  // ⓘ là nút → đặt ngoài nút lọc (không lồng button trong button)
  return (
    <div className="relative min-w-0">
    <button
      type="button"
      aria-pressed={active}
      title={active ? "Bấm để bỏ lọc" : "Bấm để lọc bảng"}
      onClick={() => ctl!.toggleQuick(quick!)}
      className={cn(cls, "w-full transition-colors hover:bg-muted/50", active && "bg-muted/40 shadow-[inset_0_-2px_0_var(--primary)]")}
    >
      {body}
    </button>
    {info && <span className="absolute top-1.5 right-2"><InfoTip>{info}</InfoTip></span>}
    </div>
  );
}

export function SumGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-card", className)}>
      <div className="-mr-px -mb-px grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 [&>*]:border-r [&>*]:border-b [&>*]:border-border">{children}</div>
    </div>
  );
}
