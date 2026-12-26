"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Bảng rộng + dài trong trang: tiêu đề cột dính dưới header trang và thanh trượt ngang dính đáy màn hình.
 *
 * Khung bảng KHÔNG phải khung cuộn (overflow-x: clip) — vì khung cuộn ngang làm `position: sticky; top`
 * của tiêu đề bám vào khung thay vì trang. Trượt ngang = dịch cả bảng bằng biến CSS `--sx` trên `wrap`
 * (bảng `translateX(-sx)`, cột đầu `translateX(+sx)` để đứng yên). Thanh đáy là khung cuộn thật;
 * lăn ngang / Shift + lăn / vuốt ngang trên bảng đều đẩy thanh này.
 * `--sticky-top` = chiều cao header trang (đo lại khi đổi cỡ).
 */
export function PinnedHScroll({ wrap, table, className }: {
  wrap: React.RefObject<HTMLElement | null>;
  table: React.RefObject<HTMLElement | null>;
  className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [w, setW] = useState({ content: 0, view: 0 });
  useEffect(() => {
    const el = wrap.current;
    const t = table.current;
    const b = bar.current;
    if (!el || !t || !b) return;
    const setX = () => el.style.setProperty("--sx", `${b.scrollLeft}px`);
    // Đáy thấp nhất của các header dính (giao diện mới: thanh ngang 48px + đầu trang dính ngay dưới)
    const headBottom = () => Math.max(0, ...[...document.querySelectorAll<HTMLElement>("header.sticky")].map((h) => { const c = getComputedStyle(h); return c.position === "sticky" ? h.offsetHeight + (parseFloat(c.top) || 0) : 0; }));
    const measure = () => {
      setW({ content: t.offsetWidth, view: el.clientWidth });
      // Độ trượt tối đa — cột cuối ghim phải (PIN.last) dịch về mép phải khung
      el.style.setProperty("--sxmax", `${Math.max(0, t.offsetWidth - el.clientWidth)}px`);
      el.style.setProperty("--sticky-top", `${headBottom()}px`);
      // Bảng hẹp lại (đổi tab / lọc) → kéo vị trí về trong giới hạn
      requestAnimationFrame(setX);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(t);
    for (const h of document.querySelectorAll<HTMLElement>("header.sticky")) ro.observe(h);

    const onWheel = (e: WheelEvent) => {
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!dx) return;
      const max = b.scrollWidth - b.clientWidth;
      if (max <= 0) return;
      // Chặn cả khi đã tới mép: trackpad (macOS) lướt tràn ra ngoài sẽ thành cử chỉ Back / Forward của trình duyệt
      e.preventDefault();
      b.scrollLeft = Math.min(max, Math.max(0, b.scrollLeft + dx));
    };
    let x0 = 0, y0 = 0, s0 = 0, lock: "x" | "y" | null = null;
    const onTouchStart = (e: TouchEvent) => {
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      s0 = b.scrollLeft;
      lock = null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - x0;
      const dy = e.touches[0].clientY - y0;
      if (!lock && Math.hypot(dx, dy) > 6) lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (lock !== "x") return;
      e.preventDefault();
      b.scrollLeft = s0 - dx;
    };
    b.addEventListener("scroll", setX, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      ro.disconnect();
      b.removeEventListener("scroll", setX);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [wrap, table]);
  const overflow = w.content > w.view + 1;
  return (
    <div
      ref={bar}
      aria-hidden
      className={cn(
        "sticky bottom-0 z-40 overflow-x-auto overflow-y-hidden border-t bg-background/90 backdrop-blur",
        // Thanh luôn hiện (macOS mặc định ẩn thanh cuộn khi không trượt)
        "[&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40 hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/60",
        !overflow && "hidden",
        className,
      )}
    >
      <div style={{ width: w.content, height: 1 }} />
    </div>
  );
}

/** Lớp cho bảng / ô khi dùng PinnedHScroll */
export const PIN = {
  container: "overflow-x-clip",
  table: "[transform:translateX(calc(var(--sx,0px)*-1))]",
  /** Cột đầu (và nhãn nhóm) đứng yên */
  first: "relative [transform:translateX(var(--sx,0px))]",
  /** Cột cuối (⋯) đứng yên ở mép phải khung */
  last: "relative [transform:translateX(calc(var(--sx,0px)-var(--sxmax,0px)))]",
  /** Tiêu đề cột dính dưới header trang (nền đặc + kẻ dưới vì viền hàng không đi theo) */
  head: "sticky top-[var(--sticky-top,0px)] z-20 bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))] shadow-[inset_0_-1px_0_var(--border)]",
};
