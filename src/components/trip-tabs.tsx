"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { activeNav, type TripNavItem, type TripNavKey } from "@/lib/trip-nav";
import { cn } from "@/lib/utils";

const tabCls = "-mb-px inline-flex shrink-0 items-center border-b-2 px-2.5 py-2 sm:px-3 text-sm whitespace-nowrap transition-colors";

function Label({ it }: { it: TripNavItem }) {
  if (!it.short) return <>{it.label}</>;
  return (
    <>
      <span className="sm:hidden">{it.short}</span>
      <span className="max-sm:hidden">{it.label}</span>
    </>
  );
}

function Count({ n }: { n?: number }) {
  if (!n) return null;
  return <span className="ml-1.5 inline-flex min-w-5 justify-center rounded-full bg-muted px-1.5 text-[11px] leading-5 font-medium text-muted-foreground tabular-nums">{n}</span>;
}

/**
 * Hàng mục của chuyến đi. Màn rộng (≥ 768px): nằm trên dòng tiêu đề trang (dính khi cuộn, như ListTabs); điện thoại: dưới tên khách.
 * Mục nào không vừa chiều ngang thì vào menu "Thêm ▾" (mục đang mở luôn hiện).
 * Trước khi đo (SSR) hiện đủ mục, cuộn ngang được.
 */
export function TripTabs({ items, active: leaf }: { items: TripNavItem[]; active: TripNavKey }) {
  // Mục con đang mở → tô nhóm chứa nó
  const active = activeNav(items, leaf).top?.key ?? leaf;
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<TripNavKey[] | null>(null);
  const sig = items.map((x) => `${x.key}:${x.count ?? ""}`).join("|");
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
  const cls = cn(tabCls, inHeader && "mb-0 py-0");

  useLayoutEffect(() => {
    const nav = navRef.current;
    const m = measureRef.current;
    if (!nav || !m) return;
    const calc = () => {
      const els = Array.from(m.children) as HTMLElement[];
      const widths = els.slice(0, items.length).map((e) => e.offsetWidth);
      const moreW = (els[items.length] as HTMLElement | undefined)?.offsetWidth ?? 80;
      const avail = nav.clientWidth;
      if (widths.reduce((a, w) => a + w, 0) <= avail) return setHidden([]);
      const ai = Math.max(0, items.findIndex((x) => x.key === active));
      let used = moreW + widths[ai];
      const keep = new Set([ai]);
      items.forEach((_, i) => {
        if (i === ai) return;
        if (used + widths[i] <= avail) {
          used += widths[i];
          keep.add(i);
        } else used = Infinity; // giữ thứ tự: mục sau không chen lên trước
      });
      setHidden(items.filter((_, i) => !keep.has(i)).map((x) => x.key));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [sig, active, slot]);

  const shown = hidden ? items.filter((x) => !hidden.includes(x.key)) : items;
  const more = hidden ? items.filter((x) => hidden.includes(x.key)) : [];

  const el = (
    // Trước khi biết chỗ đặt: ẩn trên màn rộng để tab không nhảy từ thân trang lên đầu trang
    <div className={cn("relative overflow-hidden", inHeader && "min-w-0 flex-1", !mounted && "md:hidden")}>
      <nav ref={navRef} aria-label="Mục của chuyến đi" className={cn("flex", inHeader ? "h-full items-stretch" : "border-b", hidden ? "overflow-hidden" : "overflow-x-auto")}>
        {shown.map((it) => (
          <Link
            key={it.key}
            href={it.href}
            aria-current={it.key === active ? "page" : undefined}
            className={cn(cls, it.key === active ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            <Label it={it} />
            <Count n={it.count} />
          </Link>
        ))}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(cls, "border-transparent text-muted-foreground hover:text-foreground")}>
              Thêm <ChevronDown className="ml-1 size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {more.map((it) => (
                <DropdownMenuItem key={it.key} asChild>
                  <Link href={it.href} className="justify-between">
                    {it.label}
                    <Count n={it.count} />
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </nav>
      {/* Bản đo chiều rộng (ẩn) */}
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex w-max">
        {items.map((it) => (
          <span key={it.key} className={cn(tabCls, "border-transparent font-medium")}>
            <Label it={it} />
            <Count n={it.count} />
          </span>
        ))}
        <span className={tabCls}>Thêm <ChevronDown className="ml-1 size-3.5" /></span>
      </div>
    </div>
  );
  return slot ? createPortal(el, slot) : el;
}

/** Hàng mục con của nhóm đang mở (vd. Danh sách khách · Rooming) */
export function TripSubTabs({ items, active }: { items: TripNavItem[]; active: TripNavKey }) {
  const { sub } = activeNav(items, active);
  if (!sub || sub.length < 2) return null;
  return (
    <nav aria-label="Mục con" className="flex flex-wrap gap-1.5">
      {sub.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={it.key === active ? "page" : undefined}
          className={cn(
            "inline-flex items-center rounded-md border px-2.5 py-1 text-xs transition-colors",
            it.key === active ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Label it={it} />
          <Count n={it.count} />
        </Link>
      ))}
    </nav>
  );
}
