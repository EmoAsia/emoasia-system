"use client";

import { useCounts } from "@/components/live";
import { NotificationDrawer } from "@/components/notification-drawer";

/** Chuông ở thanh ngang trên cùng: mở ngăn thông báo bên phải, không chuyển trang. Số chưa đọc tự cập nhật (`components/live.tsx`) */
export function NotificationBell({ className }: { className?: string }) {
  const counts = useCounts();
  return counts ? <NotificationDrawer count={counts.unread} className={className} /> : null;
}
