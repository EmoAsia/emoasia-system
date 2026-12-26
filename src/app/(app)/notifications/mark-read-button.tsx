"use client";

import { CheckCheck } from "lucide-react";
import { markAllNotificationsRead } from "@/app/actions/notifications";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";

export function MarkAllReadButton() {
  const [pending, start] = useRun();
  return (
    <Button variant="ghost" size="sm" disabled={pending} onClick={() => start(() => markAllNotificationsRead())}>
      <CheckCheck /> Đã đọc hết
    </Button>
  );
}
