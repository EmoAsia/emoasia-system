"use client";

import { confirmDialog } from "@/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { linkRequestBooking } from "@/app/actions/requests";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";

export function LinkButton({ requestId, bookingId, label }: { requestId: string; bookingId: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useRun();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        confirmDialog(`Nối ${label}? Request sẽ chuyển sang Đã chốt.`, "Nối booking").then((ok) => { if (ok) start(async () => {
          const r = await linkRequestBooking(requestId, bookingId);
          if (r.error) return void toast.error(r.error);
          toast.success("Đã nối");
          router.refresh();
        }); })
      }
    >
      <Link2 /> Nối
    </Button>
  );
}
