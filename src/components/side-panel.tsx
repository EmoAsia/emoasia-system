"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

export interface SidePanelTab {
  key: string;
  label: string;
  badge?: number;
  content: React.ReactNode;
}

/**
 * Panel bên phải của trang chi tiết (giao diện mới, docs/UX-PLAN.md 1.5): các tab Tổng quan · Ghi chú · Nhật ký…
 * Nội dung các tab dựng sẵn ở server, chỉ ẩn / hiện ở client (đổi tab không tải lại).
 */
export function SidePanelTabs({ tabs, initial }: { tabs: SidePanelTab[]; initial?: string }) {
  const [tab, setTab] = useState(initial ?? tabs[0]?.key);
  return (
    <div className="rounded-xl border bg-card p-3">
      <div role="tablist" aria-label="Panel" className="mb-3 flex gap-0.5 rounded-lg bg-muted p-0.5">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={cn("flex-1 rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors", tab === t.key ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
            {t.label}{!!t.badge && <span className="ml-1 text-muted-foreground tabular-nums">{t.badge}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => <div key={t.key} hidden={tab !== t.key}>{t.content}</div>)}
    </div>
  );
}
