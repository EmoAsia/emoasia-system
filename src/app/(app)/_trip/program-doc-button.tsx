"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { setProgramDoc } from "@/app/actions/bookings";
import { Button } from "@/components/ui/button";

/** Đặt / bỏ link làm file chương trình chính của booking */
export function ProgramDocButton({ bookingId, docId, main }: { bookingId: string; docId: string; main: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 px-2 text-xs"
      disabled={pending}
      onClick={() => start(async () => {
        const r = await setProgramDoc(bookingId, main ? null : docId);
        if (r.error) toast.error(r.error);
        else toast.success(main ? "Đã bỏ chương trình chính" : "Đã đặt làm chương trình chính");
      })}
    >
      {main ? "Bỏ chính" : "Đặt làm chính"}
    </Button>
  );
}
