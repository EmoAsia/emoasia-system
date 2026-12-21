"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ActivityKind = "note" | "followup" | "payment" | "ops" | "system";
const FILTERS: { key: ActivityKind | "all"; label: string }[] = [
  { key: "all", label: "Tất cả" },
  { key: "followup", label: "Liên hệ khách" },
  { key: "payment", label: "Tiền" },
  { key: "ops", label: "Điều hành" },
];
// Lọc theo loại; "Hệ thống" chỉ hiện trong Tất cả
const KINDS: ActivityKind[] = ["note", "followup", "payment", "ops", "system"];

/** Bộ lọc dòng thời gian: các mục con có data-kind. Màn hẹp (< xl): mặc định chỉ hiện 3 mục mới nhất */
export const ACTIVITY_PREVIEW = 3;
/** Khung Hoạt động: tách 2 tab — Ghi chú (chữ người viết, mặc định) và Nhật ký (hệ thống tự ghi) */
export function ActivityTabs({ noteCount, logCount, head, notes, log }: {
  noteCount: number; logCount: number; head?: React.ReactNode; notes: React.ReactNode; log: React.ReactNode;
}) {
  const [tab, setTab] = useState<"notes" | "log">("notes");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {head}
        <div role="tablist" aria-label="Hoạt động" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
          {([["notes", "Ghi chú", noteCount], ["log", "Nhật ký", logCount]] as const).map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn("rounded-md px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors", tab === k ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
              {label} <span className="tabular-nums text-muted-foreground">{n}</span>
            </button>
          ))}
        </div>
      </div>
      <div hidden={tab !== "notes"}>{notes}</div>
      <div hidden={tab !== "log"}>{log}</div>
    </div>
  );
}

export function ActivityFilter({ counts, total, head, top, children }: {
  counts: Record<string, number>; total: number;
  /** Tiêu đề: cùng hàng với bộ lọc */
  head?: React.ReactNode;
  /** Chèn giữa hàng tiêu đề và danh sách (ô nhắn đồng nghiệp) */
  top?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [f, setF] = useState<ActivityKind | "all">("all");
  const [expanded, setExpanded] = useState(false);
  const collapsed = f === "all" && !expanded && total > ACTIVITY_PREVIEW;
  return (
    <div data-filter={f} data-collapsed={collapsed || undefined} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {head}
        <div role="tablist" aria-label="Lọc hoạt động" className="-mx-1 flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5">
          {FILTERS.filter((x) => x.key === "all" || counts[x.key]).map((x) => (
            <button
              key={x.key}
              type="button"
              role="tab"
              aria-selected={f === x.key}
              onClick={() => setF(x.key)}
              className={cn(
                "shrink-0 rounded-md px-2 py-0.5 text-xs whitespace-nowrap transition-colors",
                f === x.key ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>
      {top}
      <style>{`${KINDS.map((x) => `[data-filter="${x}"] [data-kind]:not([data-kind="${x}"]) { display: none; }`).join("\n")}
        @media (max-width: 79.99rem) { [data-collapsed] [data-kind]:nth-child(n+${ACTIVITY_PREVIEW + 1}) { display: none; } }`}</style>
      {children}
      {collapsed && (
        <Button type="button" variant="outline" size="sm" className="w-full xl:hidden" onClick={() => setExpanded(true)}>
          Xem tất cả ({total})
        </Button>
      )}
    </div>
  );
}
