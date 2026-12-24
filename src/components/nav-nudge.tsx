"use client";

import { useEffect, useReducer } from "react";

/** Mốc (ms) sau mỗi lần bấm — thưa dần để không ngắt việc dựng trang nặng */
const TICKS = [300, 600, 1000, 1500, 2500, 4000, 6500, 10_000];

/**
 * Tránh lỗi "bấm mà không chuyển trang" của Next 15.5 (React 19.2 canary đi kèm): chuyển sang trang đã tải trước, có lúc React
 * mất tín hiệu "đã tải xong" nên lượt chuyển trang chờ mãi (đo 12/2026: 20–45% lần bấm đầu sau khi tải trang ở bản build local;
 * form lưu xong mở trang mới đứng ở "Đang lưu…"). Một cập nhật bất kỳ làm React dựng lại lượt đang chờ → sau khi bấm thì cập nhật vài lần.
 * Khi nâng Next: bỏ thành phần này rồi đo lại (docs/UX-PLAN.md).
 */
export function NavNudge() {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const arm = () => {
      timers.forEach(clearTimeout);
      timers = TICKS.map((ms) => setTimeout(tick, ms));
    };
    const events = ["click", "submit", "popstate"] as const;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Enter") arm(); };
    events.forEach((x) => window.addEventListener(x, arm, true));
    window.addEventListener("keydown", onKey, true);
    return () => {
      timers.forEach(clearTimeout);
      events.forEach((x) => window.removeEventListener(x, arm, true));
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return null;
}
