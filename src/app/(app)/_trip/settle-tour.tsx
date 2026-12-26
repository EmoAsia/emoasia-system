"use client";

import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { toast } from "sonner";
import { settleTours, unsettleTour } from "@/app/actions/tour-settle";
import { confirmDialog } from "@/components/confirm-dialog";
import { useRun } from "@/components/use-run";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface SettleSummary {
  id: string;
  no: string;
  revenue: number;
  cost: number;
  profit: number;
  /** Lãi, hoa hồng đang chụp — khác số tính lại thì hiện cả hai */
  wasProfit?: number;
  commission: number;
  wasCommission?: number;
  issues: string[];
  settled: boolean;
}

/** Quyết toán 1 tour: xem số sẽ chốt, đổi gì so với lúc hoàn tất, còn vướng gì (vẫn quyết toán được) */
export function SettleDialog({ s, variant = "outline" }: { s: SettleSummary; variant?: "default" | "outline" }) {
  const [open, setOpen] = useState(false);
  const [pending, run] = useRun();
  const verb = s.settled ? "Quyết toán lại" : "Quyết toán";
  const row = (label: string, value: number, was?: number) => (
    <div className="flex justify-between gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-right font-medium tabular-nums", value < 0 && "text-rose-700")}>{money(value)}{was !== undefined && Math.abs(was - value) > 0.5 && <div className="text-xs font-normal text-amber-700">đang chốt {money(was)}</div>}</dd>
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><BadgeCheck /> {verb}</Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{verb} {s.no}</DialogTitle>
          <DialogDescription>Chốt lãi tour và hoa hồng theo số dưới đây. Đã trả hoa hồng rồi thì phần chênh bù trừ ở kỳ lương sau.</DialogDescription>
        </DialogHeader>
        <dl className="divide-y text-sm">
          {row("Doanh thu", s.revenue)}
          {row("Chi phí", s.cost)}
          {row("Lãi", s.profit, s.wasProfit)}
          {row("Hoa hồng", s.commission, s.wasCommission)}
        </dl>
        {s.issues.length > 0 && (
          <ul className="list-disc space-y-0.5 rounded-md border border-amber-300 bg-amber-50 py-2 pr-3 pl-7 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            {s.issues.map((x) => <li key={x}>{x}</li>)}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Đóng</Button>
          <Button disabled={pending} onClick={() => run(async () => {
            const r = await settleTours([s.id]);
            if (r.error) toast.error(r.error); else { toast.success(`Đã quyết toán ${s.no}`); setOpen(false); }
          })}>{verb}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Quyết toán một lần các tour không còn vướng gì */
export function SettleAllButton({ ids }: { ids: string[] }) {
  const [pending, run] = useRun();
  return (
    <Button size="sm" disabled={pending} onClick={() => confirmDialog(`Quyết toán ${ids.length} tour đã đủ tiền, đủ hoá đơn? Lãi và hoa hồng chốt theo số hiện tại. Tour còn vướng không nằm trong lần này.`, "Quyết toán").then((ok) => {
      if (ok) run(async () => { const r = await settleTours(ids); if (r.error) toast.error(r.error); else toast.success(`Đã quyết toán ${r.count} tour`); });
    })}><BadgeCheck /> Quyết toán {ids.length} tour đủ điều kiện</Button>
  );
}

export function UnsettleButton({ id }: { id: string }) {
  const [pending, run] = useRun();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirmDialog("Bỏ quyết toán tour này? Lãi và hoa hồng giữ số đã chốt tới lần quyết toán sau.", "Bỏ quyết toán").then((ok) => {
      if (ok) run(async () => { const r = await unsettleTour(id); if (r.error) toast.error(r.error); });
    })}>Bỏ quyết toán</Button>
  );
}
