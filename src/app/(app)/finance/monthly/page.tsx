import Link from "next/link";
import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { InfoTip } from "@/components/info-tip";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { noFund } from "@/lib/data/finance-ledger";
import { computeView } from "@/lib/data/repo";
import { fmtMonth } from "@/lib/domain/dates";
import { inTourReport, monthAdd, monthlyReport, tourProfit, type MonthlyReport } from "@/lib/domain/finance/reports";
import { parseMonth } from "@/lib/domain/period";
import { PL_GROUP_LABEL, TXN_KIND_LABEL } from "@/lib/domain/labels";
import { money, moneyShort } from "@/lib/format";
import { showNum } from "@/lib/num-text";
import { payrollCostByMonth } from "@/lib/hr/repo";
import { canManageFinance } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const metadata = { title: "Báo cáo tháng · Tài chính" };
export const dynamic = "force-dynamic";

const PAYROLL_STATUS: Record<NonNullable<MonthlyReport["payrollStatus"]>, string> = { DRAFT: "bảng lương nháp", FINAL: "đã chốt", PAID: "đã trả", MISSING: "chưa có bảng lương" };

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { user, d, tabs, today } = await financePage("monthly");
  const thisMonth = today.slice(0, 7);
  const month = parseMonth((await searchParams).m, thisMonth);
  const tours = d.bookings.map((b) => ({ b, f: computeView(d, b, today).finance })).filter(({ b, f }) => inTourReport(b, f, today)).map(({ b, f }) => tourProfit(b, f));
  const payroll = new Map((await payrollCostByMonth()).map((p) => [p.month, { status: p.status, gross: p.byDepartment.reduce((t, x) => t + x.gross + x.employerInsurance, 0) }]));
  const report = (m: string) => monthlyReport({ month: m, tours, txns: d.finTxns, categories: d.finCategories, accounts: d.finAccounts, usdRate: d.settings.usdRate, payroll: payroll.get(m) });
  const r = report(month);
  const trend = Array.from({ length: 6 }, (_, i) => report(monthAdd(month, i - 5)));
  // Bảng tiền: chỉ hiện cột có số (công ty không có quỹ USD, không có khoản ngoài quỹ thì bớt cột)
  const hasUsd = d.finAccounts.some((a) => a.currency === "USD"), hasOut = r.flows.some((x) => x.outside > 0);
  const unfunded = d.finTxns.filter((t) => noFund(t) && t.date.startsWith(month)).length;
  const cashRow = (label: React.ReactNode, x: { vnd?: number; usd?: number; outside?: number; total?: number }, opts: { strong?: boolean; sub?: boolean; key?: string } = {}) => (
    <TableRow key={opts.key} className={cn(opts.strong && "font-semibold")}>
      <TableCell className={cn("pl-6", opts.sub && "pl-10 text-muted-foreground")}>{label}</TableCell>
      {([["vnd", true], ["usd", hasUsd], ["outside", hasOut], ["total", hasUsd || hasOut]] as const).filter(([, on]) => on).map(([k]) => (
        <TableCell key={k} className={cn("text-right tabular-nums last:pr-6", opts.sub && "text-muted-foreground", opts.strong && (x[k] ?? 0) < 0 && "text-rose-700")}>{x[k] === undefined || (opts.sub && !x[k]) ? "" : showNum(x[k], k === "usd" ? "USD" : "VND")}</TableCell>
      ))}
    </TableRow>
  );
  const flowRows = (inn: boolean) => r.flows.filter((x) => x.in === inn).map((x) => cashRow(
    x.kind === "TRANSFER" ? flowLabel(x.kind) : <Link href={`/finance/txns?m=${month}&kind=${x.kind}`} className="hover:underline">{flowLabel(x.kind)}</Link>,
    { vnd: x.vnd, usd: x.usd, outside: x.outside, total: x.kind === "TRANSFER" ? undefined : x.total }, { sub: true, key: `${x.kind}-${inn}` }));
  const sumOf = (inn: boolean, k: "outside" | "total") => r.flows.filter((x) => x.in === inn).reduce((t, x) => t + x[k], 0);
  // Dòng Chuyển quỹ ở bảng tiền: đổi VND ↔ USD hoặc nạp / rút tiền trả trước ở NCC
  const flowLabel = (k: keyof typeof TXN_KIND_LABEL) => (k === "TRANSFER" ? "Đổi ngoại tệ, trả trước NCC" : TXN_KIND_LABEL[k]);
  const line = (label: React.ReactNode, v: number, opts: { sign?: "-" | "+"; strong?: boolean; sub?: boolean; key?: string } = {}) => (
    <TableRow key={opts.key} className={cn(opts.strong && "font-semibold")}>
      <TableCell className={cn("pl-6 whitespace-normal", opts.sub && "pl-10 text-muted-foreground")}>{label}</TableCell>
      <TableCell className={cn("pr-6 text-right tabular-nums", opts.strong && v < 0 && "text-rose-700", opts.sub && "text-muted-foreground")}>{opts.sign === "-" && v ? "−" : ""}{money(v)}</TableCell>
    </TableRow>
  );
  return (
    <>
      <PageHeader title="Tài chính" actions={<MonthPicker value={month} current={thisMonth} />} />
      <PageBody>
        <FinanceNav tabs={tabs} active="monthly" />
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
          <StatCard label="Lãi gộp tour" value={moneyShort(r.gross)} hint={`${r.tours} tour kết thúc${r.estimated ? ` · ${r.estimated} tạm tính` : ""}`} tone={r.estimated ? "warn" : undefined} />
          <StatCard label="Chi công ty + lương" value={moneyShort(r.expenseTotal + r.payroll)} hint={<>Lương: {PAYROLL_STATUS[r.payrollStatus ?? "MISSING"]}</>} tone={r.payrollStatus === "MISSING" || r.payrollStatus === "DRAFT" ? "warn" : undefined} />
          <StatCard label="Lãi ròng" value={moneyShort(r.net)} tone={r.net < 0 ? "bad" : "good"} info="Lãi gộp tour − chi công ty − lương (bảng lương) + thu khác ± chênh tỷ giá chưa vào lãi tour. Chưa trừ thuế TNDN." />
          <StatCard label="Tiền cuối tháng" value={moneyShort(r.cashTotal)} hint={hasUsd ? <>{moneyShort(r.cash.closing)} VND + {showNum(r.cashUsd.closing, "USD")} USD</> : <>Đầu tháng {moneyShort(r.cash.opening)}</>} info="Tổng các quỹ, quỹ USD quy theo tỷ giá Thông số; không gồm tiền trả trước ở NCC." />
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
          <Card className="gap-3">
            <CardHeader><CardTitle>Kết quả {fmtMonth(month)}<InfoTip>Tour ghi nhận theo tháng kết thúc; tour chưa chốt là số tạm tính theo phiếu điều tour. Chi công ty theo tháng ghi nhận (để trống thì theo ngày chi); danh mục “Không tính lãi lỗ” (trả lương, thuế, vay) không vào đây.</InfoTip></CardTitle></CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableBody>
                  {line(<Link href={`/finance/tours?m=${month}`} className="hover:underline">Doanh thu tour ({r.tours})</Link>, r.revenue)}
                  {line("Chi phí tour (phiếu điều tour)", r.cost, { sign: "-" })}
                  {line("Lãi gộp", r.gross, { strong: true })}
                  {line("Chi công ty", r.expenseTotal, { sign: "-" })}
                  {r.expenses.map((x) => line(<>{x.name}{x.group && <span className="text-xs"> · {PL_GROUP_LABEL[x.group]}</span>}</>, x.amount, { sub: true, key: `e-${x.name}` }))}
                  {line(<>Lương & BH công ty đóng <span className="text-xs text-muted-foreground">({PAYROLL_STATUS[r.payrollStatus ?? "MISSING"]})</span></>, r.payroll, { sign: "-" })}
                  {line("Thu khác", r.incomeTotal)}
                  {r.income.map((x) => line(x.name, x.amount, { sub: true, key: `i-${x.name}` }))}
                  {Math.abs(r.unbooked) > 0.5 && line(<>Chênh tỷ giá, khoản về sau khi chốt tour<InfoTip>Phần tiền khách chưa nằm trong lãi tour: {d.settings.profitRate === "BOOKING" ? "lãi tour đang tính theo tỷ giá booking nên chênh tỷ giá ghi ở đây" : "khách trả sau khi tour đã Hoàn tất / Quyết toán, hoặc tiền còn phải hoàn khách"}. Quyết toán lại tour thì khoản này vào lãi tour.</InfoTip></>, r.unbooked)}
                  {line("Lãi ròng (trước thuế)", r.net, { strong: true })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="gap-3">
            <CardHeader><CardTitle>Tiền vào / ra trong tháng<InfoTip>Mỗi tiền tệ tự khớp: đầu tháng + thu − chi = cuối tháng. Ngoài quỹ: khoản chưa ghi quỹ, khách trả cho guide, trừ vào tiền trả trước ở NCC. Tổng VND theo tỷ giá lúc ghi, bằng tổng của loại đó ở Sổ thu chi.</InfoTip></CardTitle></CardHeader>
            <CardContent className="overflow-x-auto px-0">
              <Table className={hasUsd || hasOut ? "min-w-[36rem]" : undefined}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6"><span className="sr-only">Khoản</span></TableHead>
                    <TableHead className="text-right last:pr-6">Quỹ VND</TableHead>
                    {hasUsd && <TableHead className="text-right">Quỹ USD</TableHead>}
                    {hasOut && <TableHead className="text-right">Ngoài quỹ</TableHead>}
                    {(hasUsd || hasOut) && <TableHead className="pr-6 text-right">Tổng VND</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cashRow("Đầu tháng", { vnd: r.cash.opening, usd: r.cashUsd.opening }, { strong: true })}
                  {cashRow("Thu", { vnd: r.cash.inflow, usd: r.cashUsd.inflow, outside: sumOf(true, "outside"), total: sumOf(true, "total") })}
                  {flowRows(true)}
                  {cashRow("Chi", { vnd: r.cash.outflow, usd: r.cashUsd.outflow, outside: sumOf(false, "outside"), total: sumOf(false, "total") })}
                  {flowRows(false)}
                  {cashRow("Cuối tháng", { vnd: r.cash.closing, usd: r.cashUsd.closing }, { strong: true })}
                </TableBody>
              </Table>
              {unfunded > 0 && <p className="px-6 pt-3 text-sm text-amber-700">{unfunded} giao dịch chưa ghi quỹ.{canManageFinance(user) && <> <Link href={`/finance/txns?m=${month}&acc=none`} className="font-medium underline">Xem và ghi quỹ</Link></>}</p>}
            </CardContent>
          </Card>
        </div>

        <Card className="gap-3">
          <CardHeader><CardTitle>6 tháng gần nhất</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Tháng</TableHead>
                  <TableHead className="text-right">Tour</TableHead>
                  <TableHead className="text-right">Lãi gộp</TableHead>
                  <TableHead className="text-right">Chi công ty</TableHead>
                  <TableHead className="text-right">Lương</TableHead>
                  <TableHead className="text-right">Thu khác</TableHead>
                  <TableHead className="text-right">Lãi ròng</TableHead>
                  <TableHead className="pr-6 text-right">Tiền cuối tháng</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trend.map((x) => (
                  <TableRow key={x.month} className={cn(x.month === month && "bg-muted/40")}>
                    <TableCell className="pl-6"><Link href={`/finance/monthly?m=${x.month}`} className="hover:underline">{fmtMonth(x.month)}</Link></TableCell>
                    <TableCell className="text-right tabular-nums">{x.tours}{x.estimated ? <span className="text-xs text-amber-700"> ({x.estimated} tạm)</span> : null}</TableCell>
                    <TableCell className="text-right tabular-nums">{moneyShort(x.gross)}</TableCell>
                    <TableCell className="text-right tabular-nums">{moneyShort(x.expenseTotal)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", x.payrollStatus === "MISSING" && "text-amber-700")}>{x.payrollStatus === "MISSING" ? "—" : moneyShort(x.payroll)}</TableCell>
                    <TableCell className="text-right tabular-nums">{moneyShort(x.incomeTotal)}</TableCell>
                    <TableCell className={cn("text-right font-medium tabular-nums", x.net < 0 && "text-rose-700")}>{moneyShort(x.net)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{moneyShort(x.cashTotal)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
