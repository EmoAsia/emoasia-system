"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import { approveSettlements } from "@/app/actions/finance";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/domain/dates";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ApproveRow {
  id: string;
  code: string;
  customer: string;
  endDate: string;
  by: string;
  revenue: number;
  cost: number;
  profit: number;
  budgetProfit?: number;
  warnings: string[];
}

export function BulkApprove({ rows, canApprove }: { rows: ApproveRow[]; canApprove: boolean }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  if (rows.length === 0) return <p className="px-6 text-sm text-muted-foreground">Không có phiếu chờ duyệt.</p>;
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              {canApprove && <th className="w-8 px-4"><input type="checkbox" aria-label="Chọn tất cả" checked={sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>}
              <th className={cn("py-1 text-left font-normal", !canApprove && "pl-6")}>Booking</th><th className="px-2 text-left font-normal">Kết thúc</th><th className="px-2 text-left font-normal">Người gửi</th>
              <th className="px-2 text-right font-normal">Doanh thu</th><th className="px-2 text-right font-normal">Chi phí</th><th className="px-2 text-right font-normal">Lãi</th><th className="pr-6 text-right font-normal">So dự toán</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const diff = r.budgetProfit === undefined ? undefined : r.profit - r.budgetProfit;
              return (
                <tr key={r.id} className="border-b last:border-0">
                  {canApprove && <td className="px-4"><input type="checkbox" aria-label={`Chọn ${r.code}`} checked={sel.has(r.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /></td>}
                  <td className={cn("py-1.5", !canApprove && "pl-6")}>
                    <Link href={`/bookings/${r.id}/settlement`} className="font-mono text-xs hover:underline">{r.code}</Link> <span className="text-xs text-muted-foreground">{r.customer}</span>
                    {r.warnings.length > 0 && <div className="text-xs text-amber-700">⚠ {r.warnings.join(" · ")}</div>}
                  </td>
                  <td className="px-2 whitespace-nowrap">{fmtDate(r.endDate)}</td>
                  <td className="px-2">{r.by}</td>
                  <td className="px-2 text-right tabular-nums">{money(r.revenue)}</td>
                  <td className="px-2 text-right tabular-nums">{money(r.cost)}</td>
                  <td className="px-2 text-right tabular-nums font-medium">{money(r.profit)}</td>
                  <td className={cn("pr-6 text-right tabular-nums", diff !== undefined && diff < 0 && "text-rose-600")}>{diff === undefined ? "—" : `${diff > 0 ? "+" : ""}${money(diff)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canApprove && (
        <div className="px-6">
          <Button
            size="sm"
            disabled={pending || sel.size === 0}
            onClick={() =>
              confirm(`Duyệt & khoá ${sel.size} quyết toán?`) &&
              start(async () => {
                const r = await approveSettlements([...sel]);
                if (r.ok) toast.success(`Đã duyệt ${r.ok} quyết toán`);
                for (const e of r.errors) toast.error(e);
                setSel(new Set());
              })
            }
          >
            <CheckCircle2 /> Duyệt {sel.size || ""} đã chọn
          </Button>
        </div>
      )}
    </div>
  );
}
