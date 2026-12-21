"use client";

import { createContext, useContext } from "react";
import { NotificationDrawer } from "@/components/notification-drawer";

/** Số thông báo chưa đọc — đặt ở layout app, chuông ở thanh ngang trên cùng đọc ra */
const UnreadCtx = createContext<number | null>(null);

export function UnreadProvider({ count, children }: { count: number; children: React.ReactNode }) {
  return <UnreadCtx.Provider value={count}>{children}</UnreadCtx.Provider>;
}

/** Chuông ở thanh ngang trên cùng: mở ngăn thông báo bên phải, không chuyển trang */
export function NotificationBell({ className }: { className?: string }) {
  const n = useContext(UnreadCtx);
  if (n === null) return null;
  return <NotificationDrawer count={n} className={className} />;
}
