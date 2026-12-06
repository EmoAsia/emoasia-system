import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CostComparison } from "@/lib/domain/quote-ops";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

/** So vốn trong báo giá đã chốt với chi phí thực trong Phiếu điều tour */
export function CostComparisonCard({ c, revision, quoteId, compact, className }: { c: CostComparison; revision: number; quoteId: string; compact?: boolean; className?: string }) {
  const changed = c.rows.filter((r) => Math.abs(r.actual - r.quoted) >= 1);
  const tone = c.diff > 0.5 ? "text-rose-600" : c.diff < -0.5 ? "text-emerald-600" : "text-muted-foreground";
  const sign = (n: number) => (n > 0 ? "+" : "");
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader>
        <CardTitle>So với báo giá RV{revision}<InfoTip>Vốn dự kiến lúc báo giá ↔ chi phí thực đã nhập (không tính dịch vụ huỷ)</InfoTip></CardTitle>
        <CardAction><Link href={`/quotes/${quoteId}`} className="text-sm text-muted-foreground hover:underline print:hidden">Mở báo giá</Link></CardAction>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-muted/50 p-3"><div className="text-xs text-muted-foreground">Vốn báo giá</div><div className="font-medium tabular-nums">{money(c.quoted)}</div></div>
          <div className="rounded-lg bg-muted/50 p-3"><div className="text-xs text-muted-foreground">Chi phí thực</div><div className="font-medium tabular-nums">{money(c.actual)}</div></div>
          <div className="rounded-lg bg-muted/50 p-3">
            <div className="text-xs text-muted-foreground">Chênh lệch</div>
            <div className={cn("font-medium tabular-nums", tone)}>{sign(c.diff)}{money(c.diff)}{c.diffPct !== null && <span className="text-xs"> ({sign(c.diffPct)}{c.diffPct.toFixed(1)}%)</span>}</div>
          </div>
        </div>
        {!compact && (changed.length > 0 || c.extra.length > 0) && (
          <table className="w-full">
            <thead className="text-xs text-muted-foreground"><tr><th className="text-left font-normal">Dịch vụ</th><th className="text-right font-normal">Báo giá</th><th className="text-right font-normal">Thực tế</th><th className="text-right font-normal">Chênh</th></tr></thead>
            <tbody className="tabular-nums">
              {changed.map((r) => (
                <tr key={r.lineId} className="border-t">
                  <td className="py-1">{r.name}{r.actual === 0 && <span className="ml-1 text-xs text-muted-foreground">(chưa có / đã huỷ)</span>}</td>
                  <td className="text-right">{money(r.quoted)}</td>
                  <td className="text-right">{money(r.actual)}</td>
                  <td className={cn("text-right", r.actual > r.quoted ? "text-rose-600" : "text-emerald-600")}>{sign(r.actual - r.quoted)}{money(r.actual - r.quoted)}</td>
                </tr>
              ))}
              {c.extra.map((x) => (
                <tr key={x.id} className="border-t">
                  <td className="py-1">{x.description} <span className="text-xs text-muted-foreground">(ngoài báo giá)</span></td>
                  <td className="text-right">—</td>
                  <td className="text-right">{money(x.actual)}</td>
                  <td className="text-right text-rose-600">+{money(x.actual)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!compact && changed.length === 0 && c.extra.length === 0 && <p className="text-muted-foreground">Chi phí thực đang khớp báo giá.</p>}
      </CardContent>
    </Card>
  );
}
