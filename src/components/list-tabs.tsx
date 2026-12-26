"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { textMatcher } from "@/lib/search-text";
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

/**
 * Tab nhóm của trang danh sách. Màn rộng (≥ 768px): nằm trên dòng tiêu đề trang (ô `data-header-tabs` của PageHeader);
 * điện thoại: ngay trên bảng như cũ.
 */
export function ListTabs<T extends string>({
  tabs, value, onChange, counts, label,
}: {
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  counts: Record<T, number>;
  label: string;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const mq = window.matchMedia("(min-width: 768px)");
    const pick = () => setSlot(mq.matches ? document.querySelector<HTMLElement>("[data-header-tabs]") : null);
    pick();
    mq.addEventListener("change", pick);
    return () => mq.removeEventListener("change", pick);
  }, []);
  const inHeader = !!slot;
  const el = (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex gap-1 overflow-x-auto overflow-y-hidden",
        inHeader ? "h-full items-stretch" : "border-b",
        // Trước khi biết chỗ đặt: ẩn trên màn rộng để tab không nhảy từ thân trang lên đầu trang
        !mounted && "md:hidden",
      )}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap transition-colors",
            inHeader ? "mb-0" : "py-2",
            value === t.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
          <span className={cn("rounded-full px-1.5 text-xs tabular-nums", value === t.id ? "bg-primary/10 text-primary" : "bg-muted")}>{counts[t.id]}</span>
        </button>
      ))}
    </div>
  );
  return slot ? createPortal(el, slot) : el;
}

/** Đang tìm: chữ đó còn có ở tab nào khác, bấm để sang (chữ tìm giữ nguyên). Đặt ở `searchNote` của DataTable */
export function OtherTabHits<T extends string, R>({ query, tabs, onPick, rows, inTab, text }: {
  query: string;
  /** Các tab khác tab đang mở (bỏ tab gộp như Tất cả) */
  tabs: readonly { id: T; label: string }[];
  onPick: (t: T) => void;
  rows: R[];
  inTab: (row: R, tab: T) => boolean;
  text: (row: R) => string;
}) {
  const hits = useMemo(() => { const ok = textMatcher(query); return rows.filter((r) => ok(text(r))); }, [query, rows, text]);
  const found = tabs.map((t) => ({ ...t, n: hits.filter((r) => inTab(r, t.id)).length })).filter((t) => t.n > 0);
  if (!found.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      Có ở tab khác:
      {found.map((t) => <button key={t.id} type="button" onClick={() => onPick(t.id)} className="font-medium text-primary hover:underline">{t.label} ({t.n})</button>)}
    </p>
  );
}
