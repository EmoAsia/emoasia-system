import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoTip } from "@/components/info-tip";
import { MonthPicker } from "@/components/month-picker";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { settlementData } from "@/lib/data/finance-view";
import { monthlyReport } from "@/lib/domain/accounting";
import { fmtDate, fmtMonth } from "@/lib/domain/dates";
import { CIT_RATE, entryAllocations, monthRange, profitAndLoss, type Pnl, type PnlLine } from "@/lib/domain/pnl";
import { money, moneyShort, pct } from "@/lib/format";
import { payrollCostByMonth } from "@/lib/hr/repo";
import { cn } from "@/lib/utils";
import { ExportCsvButton } from "../../reports/commission/export-button";
import { monthParam, requireFinancePage } from "../guard";

export const metadata = { title: "Kết quả kinh doanh" };
export const dynamic = "force-dynamic";

type Row = { key: string; label: string; m: number; y: number; level: 0 | 1 | 2; sign?: "+" | "−"; tone?: boolean };

/** Gộp dòng chi tiết của tháng và luỹ kế (khoá theo key) */
function detail(a: PnlLine[], b: PnlLine[]): Row[] {
  const keys = new Map<string, string>();
  for (const l of [...b, ...a]) keys.set(l.key, l.label);
  return [...keys].map(([key, label]) => ({ key, label, m: a.find((x) => x.key === key)?.amount ?? 0, y: b.find((x) => x.key === key)?.amount ?? 0, level: 2 }));
}

function rows(m: Pnl, y: Pnl): Row[] {
  const sum = (xs: PnlLine[]) => xs.reduce((t, x) => t + x.amount, 0);
  return [
    { key: "rev", label: "Doanh thu tour", m: m.revenue, y: y.revenue, level: 1 },
    { key: "cogs", label: "Giá vốn tour", m: m.cost, y: y.cost, level: 1, sign: "−" },
    { key: "fees", label: "Phí thu tiền (cổng, POS, Wise…)", m: m.fees, y: y.fees, level: 1, sign: "−" },
    { key: "gross", label: "Lãi gộp", m: m.grossProfit, y: y.grossProfit, level: 0, tone: true },
    { key: "selling", label: "Chi phí bán hàng", m: m.sellingTotal, y: y.sellingTotal, level: 1, sign: "−" },
    ...detail(m.selling, y.selling),
    { key: "admin", label: "Chi phí quản lý doanh nghiệp", m: m.adminTotal, y: y.adminTotal, level: 1, sign: "−" },
    ...detail(m.admin, y.admin),
    { key: "op", label: "Lợi nhuận thuần từ kinh doanh", m: m.operatingProfit, y: y.operatingProfit, level: 0, tone: true },
    { key: "fin-in", label: "Doanh thu tài chính", m: sum(m.financeIncome), y: sum(y.financeIncome), level: 1, sign: "+" },
    ...detail(m.financeIncome, y.financeIncome),
    { key: "fin-out", label: "Chi phí tài chính", m: sum(m.financeExpense), y: sum(y.financeExpense), level: 1, sign: "−" },
    ...detail(m.financeExpense, y.financeExpense),
    { key: "oth-in", label: "Thu nhập khác", m: sum(m.otherIncome), y: sum(y.otherIncome), level: 1, sign: "+" },
    ...detail(m.otherIncome, y.otherIncome),
    { key: "oth-out", label: "Chi phí khác", m: sum(m.otherExpense), y: sum(y.otherExpense), level: 1, sign: "−" },
    ...detail(m.otherExpense, y.otherExpense),
    { key: "pbt", label: "Lợi nhuận trước thuế", m: m.profitBeforeTax, y: y.profitBeforeTax, level: 0, tone: true },
    { key: "cit", label: `Thuế TNDN ước tính (${CIT_RATE * 100}%)`, m: m.citEstimate, y: y.citEstimate, level: 1, sign: "−" },
    { key: "pat", label: "Lợi nhuận sau thuế (ước tính)", m: m.profitAfterTax, y: y.profitAfterTax, level: 0, tone: true },
  ];
}

export default async function PnlPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { d, today, manage } = await requireFinancePage();
  // Có số lương tổng theo bộ phận → chỉ Kế toán / Quản lý / Quản trị
  if (!manage) notFound();
  const month = monthParam((await searchParams).m, today);
  const ytdMonths = monthRange(`${month.slice(0, 4)}-01`, month);

  const items = d.bookings.map((b) => ({ booking: b, figures: settlementData(d, b, today).f }));
  const tours = ytdMonths.map((mm) => {
    const r = monthlyReport(mm, items);
    return { month: mm, revenue: r.revenue, cost: r.cost, fees: r.fees, count: r.rows.length, unsettled: r.rows.length - r.settledCount };
  });
  const payroll = await payrollCostByMonth();
  const base = { tours, entries: d.finEntries, categories: d.finCategories, payroll };
  const m = profitAndLoss({ ...base, months: [month] });
  const y = profitAndLoss({ ...base, months: ytdMonths });
  const table = rows(m, y).filter((r) => r.level < 2 || r.m || r.y);

  const cats = new Map(d.finCategories.map((c) => [c.id, c]));
  const accounts = new Map(d.finAccounts.map((a) => [a.id, a.name]));
  const entries = d.finEntries
    .filter((e) => e.kind === "OTHER_IN" || e.kind === "OTHER_OUT" || e.kind === "BANK_FEE")
    .map((e) => ({ e, part: entryAllocations(e).find((a) => a.month === month), n: entryAllocations(e).length }))
    .filter((x) => x.part)
    .sort((a, x) => (a.e.date < x.e.date ? -1 : 1));

  const csv: (string | number)[][] = [
    ["Chỉ tiêu", fmtMonth(month), `Luỹ kế ${month.slice(0, 4)}`],
    ...table.map((r) => [`${r.level === 2 ? "    " : ""}${r.sign ? `(${r.sign}) ` : ""}${r.label}`, r.m, r.y]),
  ];
  const warnPayroll = [
    m.payrollMissing.length > 0 && `${fmtMonth(month)} chưa có bảng lương`,
    m.payrollDraft.length > 0 && `${fmtMonth(month)} bảng lương còn nháp`,
    y.payrollMissing.length - m.payrollMissing.length > 0 && `luỹ kế năm thiếu ${y.payrollMissing.length - m.payrollMissing.length} tháng (${y.payrollMissing.filter((x) => x !== month).map((x) => x.slice(5)).join(", ")})`,
    y.payrollDraft.length - m.payrollDraft.length > 0 && `${y.payrollDraft.length - m.payrollDraft.length} tháng trước còn nháp`,
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        title="Kết quả kinh doanh"
        crumbs={[{ href: "/finance", label: "Tài chính" }]}
        info="Lãi gộp tour (ghi nhận theo ngày kết thúc tour) trừ chi phí công ty. Chi phí ghi nhận theo tháng hạch toán (dồn tích) — khoản trả trước được phân bổ. Lương lấy từ bảng lương của tháng (gồm thưởng, hoa hồng); tháng chưa có bảng lương dùng lương ghi tay ở Sổ quỹ. Khoản chi trả lương trong sổ quỹ không tính lại."
        actions={<><MonthPicker value={month} current={today.slice(0, 7)} /><ExportCsvButton rows={csv} filename={`ket-qua-kinh-doanh-${month}.csv`} /></>}
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={`Lãi gộp tour · ${fmtMonth(month)}`} value={moneyShort(m.grossProfit)} hint={`${m.tourCount} tour · biên ${pct(m.revenue ? (m.grossProfit / m.revenue) * 100 : null)}`} tone={m.grossProfit < 0 ? "bad" : undefined} />
          <StatCard label="Chi phí công ty" value={moneyShort(m.sellingTotal + m.adminTotal)} hint={`Bán hàng ${moneyShort(m.sellingTotal)} · quản lý ${moneyShort(m.adminTotal)}`} />
          <StatCard label="Lợi nhuận trước thuế" value={moneyShort(m.profitBeforeTax)} tone={m.profitBeforeTax < 0 ? "bad" : "good"} hint={`Luỹ kế năm ${moneyShort(y.profitBeforeTax)}`} />
          <StatCard label="Lợi nhuận sau thuế (ước tính)" value={moneyShort(y.profitAfterTax)} hint={`Luỹ kế năm · biên ròng ${pct(y.revenue ? (y.profitAfterTax / y.revenue) * 100 : null)}`} tone={y.profitAfterTax < 0 ? "bad" : "good"} />
        </div>

        {(y.unsettled > 0 || warnPayroll.length > 0 || y.uncategorized > 0 || y.payrollIgnored.length > 0) && (
          <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {m.unsettled > 0 && <p>⚠ {m.unsettled}/{m.tourCount} tour trong tháng chưa quyết toán — số tạm tính (<Link href={`/finance/report?m=${month}`} className="underline">xem</Link>)</p>}
            {warnPayroll.length > 0 && <p>⚠ Chi phí lương chưa đủ: {warnPayroll.join(" · ")} (<Link href="/hr/payroll" className="underline">bảng lương</Link>)</p>}
            {y.payrollIgnored.length > 0 && <p>⚠ Lương ghi tay bị bỏ qua vì đã có bảng lương: {y.payrollIgnored.map((x) => fmtMonth(x)).join(", ")} — xoá bút toán ghi tay hoặc bảng lương để tránh nhầm</p>}
            {y.uncategorized > 0 && <p>⚠ {y.uncategorized} bút toán thu / chi chưa phân loại — đang tính vào thu nhập / chi phí khác (<Link href="/finance/cashbook" className="underline">phân loại ở Sổ quỹ</Link>)</p>}
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>Báo cáo kết quả kinh doanh<InfoTip>Thuế TNDN chỉ ước tính trên lợi nhuận dương của kỳ; số chính thức do kế toán quyết toán năm (chuyển lỗ, chi phí không được trừ…).</InfoTip></CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-4 sm:pl-6">Chỉ tiêu</TableHead><TableHead className="text-right">{fmtMonth(month)}</TableHead><TableHead className="pr-4 text-right sm:pr-6">Luỹ kế {month.slice(0, 4)}</TableHead></TableRow></TableHeader>
              <TableBody>
                {table.map((r) => (
                  <TableRow key={r.key} className={cn(r.level === 0 && "bg-muted/40 font-semibold hover:bg-muted/40")}>
                    <TableCell className={cn("min-w-40 whitespace-normal pl-4 sm:pl-6", r.level === 2 && "pl-8 text-muted-foreground sm:pl-12")}>{r.sign && <span className="mr-1 inline-block w-3 text-muted-foreground">{r.sign}</span>}{r.label}</TableCell>
                    {[r.m, r.y].map((v, i) => (
                      <TableCell key={i} className={cn("text-right text-xs tabular-nums sm:text-sm", i === 1 && "pr-4 sm:pr-6", r.level === 2 && "text-muted-foreground", r.tone && v < 0 && "text-rose-600")}>{v || r.level < 2 ? money(v) : "—"}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Thu / chi ngoài tour hạch toán trong tháng</CardTitle></CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Ngày chi</TableHead><TableHead className="hidden sm:table-cell">Danh mục</TableHead><TableHead>Nội dung</TableHead><TableHead className="pr-6 text-right">Vào tháng này</TableHead></TableRow></TableHeader>
                <TableBody>
                  {entries.length === 0 && <TableRow><TableCell colSpan={4} className="pl-6 text-muted-foreground">Chưa có bút toán</TableCell></TableRow>}
                  {entries.map(({ e, part, n }) => {
                    const c = e.categoryId ? cats.get(e.categoryId) : undefined;
                    return (
                      <TableRow key={e.id}>
                        <TableCell className="pl-6 whitespace-nowrap">{fmtDate(e.date)}</TableCell>
                        <TableCell className="hidden text-xs sm:table-cell">{c?.name ?? (e.kind === "BANK_FEE" ? "Phí ngân hàng" : <span className="text-amber-700">Chưa phân loại</span>)}</TableCell>
                        <TableCell className="min-w-40 whitespace-normal">
                          <div className="text-xs text-muted-foreground sm:hidden">{c?.name ?? (e.kind === "BANK_FEE" ? "Phí ngân hàng" : "Chưa phân loại")}</div>
                          {e.note}
                          <div className="text-xs text-muted-foreground">{[accounts.get(e.accountId), e.counterparty, e.docNo && `CT ${e.docNo}`, n > 1 && `phân bổ ${n} tháng · tổng ${money(Math.abs(e.amount))}`].filter(Boolean).join(" · ")}</div>
                        </TableCell>
                        <TableCell className={cn("pr-6 text-right tabular-nums", part!.amount < 0 ? "text-rose-700" : "text-emerald-700")}>{money(part!.amount)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Không vào lãi lỗ<InfoTip>Trả lương (chi phí đã tính từ bảng lương), nộp thuế, góp vốn, vay / trả gốc vay — chỉ ảnh hưởng dòng tiền. Số dương = tiền vào.</InfoTip></CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {m.nonPl.length === 0 && y.nonPl.length === 0 && <p className="text-muted-foreground">Không có</p>}
              {detail(m.nonPl, y.nonPl).map((r) => (
                <div key={r.key} className="flex justify-between gap-3">
                  <span>{r.label}</span>
                  <span className="text-right tabular-nums">{money(r.m)}<span className="block text-xs text-muted-foreground">năm {money(r.y)}</span></span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </PageBody>
    </>
  );
}
