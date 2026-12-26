"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/use-run";
import { resolvePriceDrift } from "@/app/actions/quotes";

export function PriceDriftActions({ bookingId }: { bookingId: string }) {
  const [pending, start] = useRun();
  const router = useRouter();
  const run = (price: boolean) => start(async () => {
    const r = await resolvePriceDrift(bookingId, price);
    if (r.error) toast.error(r.error);
    else { toast.success(price ? "Đã cập nhật giá bán theo RV chính" : "Đã giữ giá bán"); if (r.notice) toast.warning(r.notice); router.refresh(); }
  });
  return (
    <span className="flex shrink-0 gap-2">
      <Button size="sm" className="h-8" disabled={pending} onClick={() => run(true)}>Cập nhật</Button>
      <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => run(false)}>Giữ</Button>
    </span>
  );
}
