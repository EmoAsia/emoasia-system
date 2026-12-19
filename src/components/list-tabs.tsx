"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** Tab nhóm của trang danh sách (nhớ tab đã chọn trên trình duyệt này) */
export function useListTab<T extends string>(storageKey: string, ids: readonly T[], initial: T) {
  const [tab, setTab] = useState<T>(initial);
  useEffect(() => {
    try {
      // Link từ trang khác: ?tab=<id> (không ghi nhớ)
      const u = new URLSearchParams(window.location.search).get("tab") as T | null;
      if (u && ids.includes(u)) return setTab(u);
      const v = window.localStorage.getItem(storageKey) as T | null;
      if (v && ids.includes(v)) setTab(v);
    } catch {
      /* bỏ qua */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  const pick = (t: T) => {
    setTab(t);
    try {
      window.localStorage.setItem(storageKey, t);
    } catch {
      /* bỏ qua */
    }
  };
  return [tab, pick] as const;
}

export function ListTabs<T extends string>({
  tabs, value, onChange, counts, label,
}: {
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  counts: Record<T, number>;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto overflow-y-hidden border-b">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
            value === t.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
          <span className={cn("rounded-full px-1.5 text-xs tabular-nums", value === t.id ? "bg-primary/10 text-primary" : "bg-muted")}>{counts[t.id]}</span>
        </button>
      ))}
    </div>
  );
}
