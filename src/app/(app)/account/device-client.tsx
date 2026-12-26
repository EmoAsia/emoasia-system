"use client";

import { toast } from "sonner";
import { signOutDevice } from "@/app/actions/session";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";

/** `id` trống = mọi thiết bị trừ thiết bị đang dùng */
export function SignOutDeviceButton({ id, label }: { id?: string; label: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => {
      const r = await signOutDevice(id);
      if (r.error) toast.error(r.error);
      else toast.success("Đã đăng xuất");
    })}>
      {label}
    </Button>
  );
}
