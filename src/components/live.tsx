"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ShellCounts } from "@/lib/data/shell-counts";

/**
 * Số trên chuông / menu và trang đang mở tự cập nhật. Layout của Next không chạy lại khi chuyển trang, nên hỏi /api/pulse:
 * mỗi 30 giây khi tab đang hiện, khi quay lại tab, và mỗi lần chuyển trang. Trang chỉ tải lại khi thứ đang xem thật sự đổi.
 */
const EVERY_MS = 30_000;
interface Pulse { build: string; counts: ShellCounts; watch: Record<string, string | undefined> }
interface Live {
  counts: ShellCounts;
  /** Hỏi lại ngay (vd. vừa đọc hết thông báo) */
  check: () => void;
  watch: (key: string, onChange: () => void) => () => void;
  /** App đã có bản mới hơn trang đang mở: không tự tải lại dữ liệu nữa */
  isStale: () => boolean;
}
const LiveCtx = createContext<Live | null>(null);

export const useCounts = () => useContext(LiveCtx)?.counts;
export const useCheckNow = () => useContext(LiveCtx)?.check;

export function LiveProvider({ initial, build, children }: { initial: ShellCounts; build: string; children: React.ReactNode }) {
  const [counts, setCounts] = useState(initial);
  const router = useRouter();
  const pathname = usePathname();
  const watching = useRef(new Map<string, { v?: string; onChange: () => void }>());
  const seenAt = useRef(initial.latest?.at ?? "");
  const [loadedBuild] = useState(build);
  const stale = useRef(false);
  const busy = useRef(false);
  /** Có người hỏi trong lúc đang hỏi dở → hỏi thêm một lượt (trang vừa mở cần mốc phiên bản ngay) */
  const again = useRef(false);

  /** Nhận số mới; có tin mới hơn tin đã thấy thì báo góc màn hình */
  const take = useCallback((c: ShellCounts) => {
    setCounts(c);
    const n = c.latest;
    if (!n || n.at <= seenAt.current) return;
    seenAt.current = n.at;
    toast.info(n.text, { id: "notification", duration: 8000, action: n.href ? { label: "Mở", onClick: () => router.push(n.href!) } : undefined });
  }, [router]);
  // Layout vừa dựng lại (router.refresh)
  useEffect(() => take(initial), [initial, take]);

  const checkRef = useRef<() => Promise<void>>(async () => {});
  const check = useCallback(async () => {
    if (document.visibilityState !== "visible" || !navigator.onLine) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      const qs = new URLSearchParams([...watching.current.keys()].map((k) => ["w", k]));
      const res = await fetch(`/api/pulse?${qs}`, { cache: "no-store" });
      if (res.status === 401) {
        toast.warning("Hết phiên đăng nhập", { id: "session", duration: Infinity, action: { label: "Đăng nhập", onClick: () => window.open("/login", "_blank") } });
        return;
      }
      if (!res.ok) return;
      const p = (await res.json()) as Pulse;
      toast.dismiss("session");
      take(p.counts);
      if (p.build !== loadedBuild) {
        // Tải lại dữ liệu lúc này là Next tải lại cả trang, mất chữ đang gõ → để người dùng tự bấm
        if (!stale.current) toast.info("App vừa có bản mới", { id: "build", duration: Infinity, action: { label: "Tải lại", onClick: () => window.location.reload() } });
        stale.current = true;
        return;
      }
      for (const [key, w] of watching.current) {
        const v = p.watch[key];
        if (v === undefined) continue;
        if (w.v !== undefined && w.v !== v) w.onChange();
        w.v = v;
      }
    } catch { /* rớt mạng: lượt sau hỏi lại */ } finally {
      busy.current = false;
      if (again.current) { again.current = false; void checkRef.current(); }
    }
  }, [take, loadedBuild]);
  checkRef.current = check;

  useEffect(() => { void check(); }, [pathname, check]);
  useEffect(() => {
    const id = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", check); window.removeEventListener("online", check); };
  }, [check]);

  // Tiêu đề tab trình duyệt: "(3) Bookings · EmoAsia". Next thay tiêu đề khi chuyển trang nên theo dõi để gắn lại
  const n = counts.unread;
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(/^\(\d+\+?\) /, "");
      const want = n > 0 ? `(${n > 99 ? "99+" : n}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const ob = new MutationObserver(apply);
    ob.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => ob.disconnect();
  }, [n]);

  const watch = useCallback((key: string, onChange: () => void) => {
    const w = { v: undefined, onChange };
    watching.current.set(key, w);
    void check();
    return () => { if (watching.current.get(key) === w) watching.current.delete(key); };
  }, [check]);
  const isStale = useCallback(() => stale.current, []);
  const value = useMemo(() => ({ counts, check: () => void check(), watch, isStale }), [counts, check, watch, isStale]);
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>;
}

/** Trang tự tải lại khi thứ đang xem đổi (`watch`: xem watchVersion ở shell-counts.ts). `everyMs`: thêm một lần tải lại định kỳ dù không đổi */
export function AutoRefresh({ watch, everyMs }: { watch: string; everyMs?: number }) {
  const live = useContext(LiveCtx);
  const router = useRouter();
  const add = live?.watch, isStale = live?.isStale;
  useEffect(() => add?.(watch, () => router.refresh()), [add, watch, router]);
  useEffect(() => {
    if (!everyMs) return;
    const id = setInterval(() => { if (document.visibilityState === "visible" && navigator.onLine && !isStale?.()) router.refresh(); }, everyMs);
    return () => clearInterval(id);
  }, [everyMs, router, isStale]);
  return null;
}
