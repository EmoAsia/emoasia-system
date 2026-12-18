"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Thanh trượt ngang dính đáy màn hình cho một khung cuộn ngang (vd. bảng dài):
 * không phải cuộn xuống cuối bảng mới trượt ngang được. Trượt 2 chiều đồng bộ với khung;
 * ẩn khi khung không tràn ngang.
 */
export function StickyHScroll({ target, className }: { target: React.RefObject<HTMLElement | null>; className?: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const [w, setW] = useState({ scroll: 0, client: 0 });
  useEffect(() => {
    const el = target.current;
    const b = bar.current;
    if (!el || !b) return;
    const measure = () => setW({ scroll: el.scrollWidth, client: el.clientWidth });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    // Cờ tránh vòng lặp: cuộn bên này đặt scrollLeft bên kia → sự kiện scroll quay lại
    let from: "el" | "bar" | null = null;
    const onEl = () => {
      if (from === "bar") return void (from = null);
      from = "el";
      b.scrollLeft = el.scrollLeft;
    };
    const onBar = () => {
      if (from === "el") return void (from = null);
      from = "bar";
      el.scrollLeft = b.scrollLeft;
    };
    el.addEventListener("scroll", onEl, { passive: true });
    b.addEventListener("scroll", onBar, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onEl);
      b.removeEventListener("scroll", onBar);
    };
  }, [target]);
  const overflow = w.scroll > w.client + 1;
  return (
    <div
      ref={bar}
      aria-hidden
      className={cn(
        "sticky bottom-0 z-20 overflow-x-auto overflow-y-hidden border-t bg-background/90 backdrop-blur",
        // Thanh luôn hiện (macOS mặc định ẩn thanh cuộn khi không trượt)
        "[&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40 hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/60",
        !overflow && "hidden",
        className,
      )}
    >
      <div style={{ width: w.scroll, height: 1 }} />
    </div>
  );
}
