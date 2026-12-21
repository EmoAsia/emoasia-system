"use client";

import Link from "next/link";
import { createContext, useContext } from "react";
import { Bell } from "lucide-react";
import { cn } from "@/lib/utils";
import { useShell } from "@/components/shell-context";
import { NotificationDrawer } from "@/components/notification-drawer";

/** Số thông báo chưa đọc — đặt ở layout app, chuông ở góc phải header đọc ra */
const UnreadCtx = createContext<number | null>(null);

export function UnreadProvider({ count, children }: { count: number; children: React.ReactNode }) {
  return <UnreadCtx.Provider value={count}>{children}</UnreadCtx.Provider>;
}

export function NotificationBell({ className, inTopBar }: { className?: string; inTopBar?: boolean }) {
  const n = useContext(UnreadCtx);
  const shell = useShell();
  if (n === null) return null;
  // Khung mới: chuông nằm ở thanh ngang trên cùng, không lặp ở đầu trang
  if (shell === "b4" && !inTopBar) return null;
  // Khung mới: chuông mở ngăn bên phải, không chuyển trang
  if (shell === "b4") return <NotificationDrawer count={n} className={className} />;
  return (
    <Link href="/notifications" aria-label={n > 0 ? `Thông báo, ${n} chưa đọc` : "Thông báo"} title="Thông báo"
      className={cn("relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}>
      <Bell className="size-[18px]" />
      {n > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums">{n > 99 ? "99+" : n}</span>}
    </Link>
  );
}
