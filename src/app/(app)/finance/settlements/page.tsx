import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { ToneBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { settlementData } from "@/lib/data/finance-view";
import { canSubmitSettlement } from "@/lib/domain/accounting";
import { addDays, diffDays, fmtDate } from "@/lib/domain/dates";
import { money, moneyShort, pct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireFinancePage } from "../guard";
import { BulkApprove } from "./bulk-approve";

export const metadata = { title: "Quyết toán tour" };
export const dynamic = "force-dynamic";

export default async function SettlementsPage() {
  const { d, today, manage } = await requireFinancePage();
  const users = new Map(d.users.map((u) => [u.id, u]));
  const relevant = d.bookings.filter((b) => b.opsStatus !== "NOT_SENT" || b.status === "CANCELLED");
  const rows = relevant.map((b) => ({ b, ...settlementData(d, b, today) }));
  const submitted = rows.filter((r) => r.b.settlementStatus === "SUBMITTED");
  const todo = rows
    .filter((r) => (r.b.settlementStatus ?? "OPEN") === "OPEN" && !r.b.settlementLegacy && (r.b.status === "CANCELLED" || r.b.endDate < today))
    .sort((a, x) => (a.b.endDate < x.b.endDate ? -1 : 1));
  const done = rows
    .filter((r) => r.b.settlementStatus === "APPROVED" && !r.b.settlementLegacy && (r.b.settledAt ?? "") >= addDays(today, -60))
    .sort((a, x) => ((a.b.settledAt ?? "") < (x.b.settledAt ?? "") ? 1 : -1));
  const overdue = todo.filter((r) => diffDays(r.b.endDate, today) > 10);

  return (
    <>
      <PageHeader title="Quyết toán tour" crumbs={[{ href: "/finance", label: "Tài chính" }]} />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Chờ duyệt" value={submitted.length} tone={submitted.length ? "warn" : "good"} hint={moneyShort(submitted.reduce((t, r) => t + r.f.profit, 0)) + " lãi"} />
          <StatCard label="Cần lập quyết toán" value={todo.length} info="Tour đã kết thúc / booking huỷ" />
          <StatCard label="Quá 10 ngày chưa lập" value={overdue.length} tone={overdue.length ? "bad" : "good"} />
        </div>

        <Card>
          <CardHeader><CardTitle>Chờ kế toán duyệt<InfoTip>Kiểm tra số liệu trên từng phiếu trước khi duyệt; chọn nhiều để duyệt nhanh</InfoTip></CardTitle></CardHeader>
          <CardContent className="px-0">
            <BulkApprove
              canApprove={manage}
              rows={submitted.map((r) => ({
                id: r.b.id, code: r.b.code, customer: r.b.customerName, endDate: r.b.endDate,
                by: users.get(r.b.settlementSubmittedById ?? "")?.name ?? "", revenue: r.f.revenue, cost: r.f.cost, profit: r.f.profit,
                budgetProfit: r.f.budget?.profit, warnings: r.checks.filter((c) => !c.ok).map((c) => c.label),
              }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Cần lập quyết toán<InfoTip>Điều hành nhập chi phí thực tế, sổ guide rồi gửi duyệt</InfoTip></CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Booking</TableHead><TableHead>Kết thúc</TableHead><TableHead>Điều hành</TableHead><TableHead>Còn thiếu</TableHead><TableHead className="pr-6 text-right">Lãi tạm tính</TableHead></TableRow></TableHeader>
              <TableBody>
                {todo.length === 0 && <TableRow><TableCell colSpan={5} className="pl-6 text-muted-foreground">Không có</TableCell></TableRow>}
                {todo.map((r) => {
                  const n = diffDays(r.b.endDate, today);
                  const missing = r.checks.filter((c) => !c.ok && c.blocking);
                  return (
                    <TableRow key={r.b.id}>
                      <TableCell className="pl-6"><Link href={`/bookings/${r.b.id}/settlement`} className="font-mono text-xs hover:underline">{r.b.code}</Link><div className="text-xs text-muted-foreground">{r.b.customerName}{r.b.status === "CANCELLED" && " · huỷ"}</div></TableCell>
                      <TableCell className={cn(n > 10 && "text-rose-600")}>{fmtDate(r.b.endDate)} <span className="text-xs text-muted-foreground">({n} ngày)</span></TableCell>
                      <TableCell>{users.get(r.b.opsOwnerId ?? "")?.name ?? "—"}</TableCell>
                      <TableCell className="text-xs">{canSubmitSettlement(r.checks) ? <ToneBadge t="green">Đủ điều kiện gửi</ToneBadge> : missing.map((c) => c.label).join(" · ")}</TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{money(r.f.profit)} <span className="text-xs text-muted-foreground">{pct(r.f.marginPct)}</span></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Đã duyệt 60 ngày qua</CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-6">Booking</TableHead><TableHead>Duyệt</TableHead><TableHead className="text-right">Doanh thu</TableHead><TableHead className="text-right">Chi phí</TableHead><TableHead className="text-right">Lãi</TableHead><TableHead className="pr-6 text-right">So dự toán</TableHead></TableRow></TableHeader>
              <TableBody>
                {done.length === 0 && <TableRow><TableCell colSpan={6} className="pl-6 text-muted-foreground">Chưa có</TableCell></TableRow>}
                {done.map((r) => {
                  const s = r.b.settlementSnapshot;
                  const diff = s && s.budgetProfit !== undefined ? s.profit - s.budgetProfit : undefined;
                  return (
                    <TableRow key={r.b.id}>
                      <TableCell className="pl-6"><Link href={`/bookings/${r.b.id}/settlement`} className="font-mono text-xs hover:underline">{r.b.code}</Link><div className="text-xs text-muted-foreground">{r.b.customerName}</div></TableCell>
                      <TableCell>{fmtDate(r.b.settledAt?.slice(0, 10))} · {users.get(r.b.settledById ?? "")?.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s?.revenue)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s?.cost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s?.profit)}</TableCell>
                      <TableCell className={cn("pr-6 text-right tabular-nums", diff !== undefined && diff < 0 && "text-rose-600", diff !== undefined && diff > 0 && "text-emerald-600")}>{diff === undefined ? "—" : `${diff > 0 ? "+" : ""}${money(diff)}`}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
