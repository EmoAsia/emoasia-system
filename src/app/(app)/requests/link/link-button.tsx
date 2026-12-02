"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { linkRequestBooking } from "@/app/actions/requests";
import { Button } from "@/components/ui/button";

export function LinkButton({ requestId, bookingId, label }: { requestId: string; bookingId: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        confirm(`Nối ${label}? Request sẽ chuyển sang Đã chốt.`) &&
        start(async () => {
          const r = await linkRequestBooking(requestId, bookingId);
          if (r.error) return void toast.error(r.error);
          toast.success("Đã nối");
          router.refresh();
        })
      }
    >
      <Link2 /> Nối
    </Button>
  );
}
