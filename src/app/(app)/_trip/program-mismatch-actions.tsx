"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { fitQuoteToBooking } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";

export function FitQuoteButton({ bookingId, quoteId }: { bookingId: string; quoteId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button size="sm" className="h-8" disabled={pending} onClick={() => start(async () => { const r = await fitQuoteToBooking(bookingId, quoteId); if (r?.error) toast.error(r.error); })}>
      {pending ? "Đang tạo…" : "Tạo RV theo booking"}
    </Button>
  );
}
