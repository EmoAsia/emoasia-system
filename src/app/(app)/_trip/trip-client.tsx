"use client";

import { useState } from "react";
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

/** Internal notes (chữ người viết, mở sẵn) · Activity log (hệ thống tự ghi) */
export function ActivityTabs({ noteCount, logCount, extra, notes, log }: {
  noteCount: number; logCount: number;
  /** Cuối hàng tab: ⓘ, link sang nhật ký trước khi chốt */
  extra?: React.ReactNode;
  notes: React.ReactNode; log: React.ReactNode;
}) {
  const [tab, setTab] = useState<"notes" | "log">("notes");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-1 border-b">
        <div role="tablist" aria-label="Internal notes và Activity log" className="flex">
          {([["notes", "Internal notes", noteCount], ["log", "Activity log", logCount]] as const).map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn("-mb-px border-b-2 px-2 py-2 text-sm whitespace-nowrap transition-colors", tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {label} <span className="ml-0.5 rounded-full bg-muted px-1.5 text-xs font-normal text-muted-foreground tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        {extra && <div className="ml-auto flex items-center gap-2 pb-1">{extra}</div>}
      </div>
      <div hidden={tab !== "notes"}>{notes}</div>
      <div hidden={tab !== "log"}>{log}</div>
    </div>
  );
}

/** Lọc Activity log theo loại: các dòng có data-kind */
export function ActivityFilter({ counts, children }: { counts: Record<string, number>; children: React.ReactNode }) {
  const [f, setF] = useState<ActivityKind | "all">("all");
  return (
    <div data-filter={f} className="space-y-3">
      <div role="tablist" aria-label="Lọc Activity log" className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5">
        {FILTERS.filter((x) => x.key === "all" || counts[x.key]).map((x) => (
          <button
            key={x.key} type="button" role="tab" aria-selected={f === x.key} onClick={() => setF(x.key)}
            className={cn("shrink-0 rounded-md px-2 py-0.5 text-xs whitespace-nowrap transition-colors", f === x.key ? "bg-card font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}
          >
            {x.label}
          </button>
        ))}
      </div>
      <style>{KINDS.map((x) => `[data-filter="${x}"] [data-kind]:not([data-kind="${x}"]) { display: none; }`).join("\n")}</style>
      {children}
    </div>
  );
}
