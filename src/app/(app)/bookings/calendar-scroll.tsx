"use client";

import { useEffect, useRef } from "react";

/** Khung cuộn ngang của lịch: màn hẹp thì mở ra đã đứng ở hôm nay (cách mép vài ngày để thấy tour vừa bắt đầu) */
export function CalendarScroll({ day, days, className, children }: { day?: number; days: number; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current, head = el?.firstElementChild?.firstElementChild as HTMLElement | null | undefined;
    if (!el || !head || !day) return;
    const col = (el.scrollWidth - head.offsetWidth) / days;
    el.scrollLeft = Math.max(0, (day - 3) * col);
  }, [day, days]);
  return <div ref={ref} className={className}>{children}</div>;
}
