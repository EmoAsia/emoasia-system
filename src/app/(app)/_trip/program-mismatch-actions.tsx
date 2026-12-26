"use client";

import { toast } from "sonner";
import { createQuote } from "@/app/actions/quotes";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";

/** RV mới chép bản chính, tính lại theo ngày + số khách của booking (createQuote tự làm khi chuyến đã đổi) */
export function FitQuoteButton({ bookingId, quoteId }: { bookingId: string; quoteId: string }) {
  const [pending, start] = useRun();
  return (
    <Button size="sm" className="h-8" disabled={pending} onClick={() => start(async () => { const r = await createQuote({ bookingId }, quoteId); if (r?.error) toast.error(r.error); })}>
      {pending ? "Đang tạo…" : "Tạo RV theo booking"}
    </Button>
  );
}
