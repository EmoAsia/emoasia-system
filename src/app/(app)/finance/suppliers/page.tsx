import { MonthPicker } from "@/components/month-picker";
import { InfoTip } from "@/components/info-tip";
import { PageBody, PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supplierReconciliation } from "@/lib/domain/accounting";
import { fmtMonth } from "@/lib/domain/dates";
import { money, moneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ExportCsvButton } from "../../reports/commission/export-button";
import { requireFinancePage } from "../guard";

export const metadata = { title: "Công nợ nhà cung cấp" };
export const dynamic = "force-dynamic";

export default async function SupplierReconPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { d, today } = await requireFinancePage();
  const { m } = await searchParams;
  const month = m && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7);
  const bk = new Map(d.bookings.map((b) => [b.id, b]));
  const services = d.services
    .filter((s) => bk.get(s.bookingId)?.opsStatus !== "NOT_SENT")
    .map((s) => ({ ...s, bookingEndDate: bk.get(s.bookingId)?.endDate ?? s.date ?? today }));
  const rows = supplierReconciliation(month, services, d.supplierPayments);
  const t = (k: "incurred" | "paidInPeriod" | "balance") => rows.reduce((x, r) => x + r[k], 0);
  const missing = rows.reduce((x, r) => x + r.missingInvoices, 0);
  const csv: (string | number)[][] = [
    ["Nhà cung cấp", "Số dịch vụ trong kỳ", "Phát sinh trong kỳ", "Đã trả trong kỳ", "Luỹ kế chi phí", "Luỹ kế đã trả", "Còn nợ cuối kỳ", "DV có VAT", "Thiếu hoá đơn"],
    ...rows.map((r) => [r.name, r.services, r.incurred, r.paidInPeriod, r.totalCost, r.totalPaid, r.balance, r.vatServices, r.missingInvoices]),
  ];
  return (
    <>
      <PageHeader
        title="Công nợ nhà cung cấp"
        crumbs={[{ href: "/finance", label: "Tài chính" }]}
        actions={<><MonthPicker value={month} current={today.slice(0, 7)} /><ExportCsvButton rows={csv} filename={`cong-no-ncc-${month}.csv`} /></>}
      />
      <PageBody>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={`Phát sinh ${fmtMonth(month)}`} value={moneyShort(t("incurred"))} info="Theo ngày dịch vụ (không có ngày → ngày kết thúc tour)" />
          <StatCard label="Đã trả trong kỳ" value={moneyShort(t("paidInPeriod"))} />
          <StatCard label="Còn nợ cuối kỳ" value={moneyShort(t("balance"))} tone={t("balance") > 0 ? "warn" : "good"} hint={`${rows.filter((r) => r.balance >= 1).length} nhà cung cấp`} />
          <StatCard label="Thiếu hoá đơn VAT" value={missing} tone={missing ? "warn" : "good"} info="Dịch vụ có VAT trong kỳ chưa nhận HĐ" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Đối chiếu theo nhà cung cấp<InfoTip>Gộp biến thể tên (bỏ dấu / hoa thường). Xuất Excel để gửi NCC xác nhận công nợ.</InfoTip></CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Nhà cung cấp</TableHead><TableHead className="text-right">DV</TableHead><TableHead className="text-right">Phát sinh kỳ</TableHead><TableHead className="text-right">Đã trả kỳ</TableHead>
                  <TableHead className="text-right">Luỹ kế chi phí</TableHead><TableHead className="text-right">Luỹ kế đã trả</TableHead><TableHead className="text-right">Còn nợ</TableHead><TableHead className="pr-6 text-right">Thiếu HĐ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={8} className="pl-6 text-muted-foreground">Không có phát sinh / công nợ</TableCell></TableRow>}
                {rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="pl-6 font-medium">{r.name}</TableCell>
                    <TableCell className="text-right">{r.services || ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.incurred)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.paidInPeriod)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{money(r.totalCost)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{money(r.totalPaid)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums font-medium", r.balance >= 1 && "text-amber-700", r.balance <= -1 && "text-rose-600")}>{money(r.balance)}</TableCell>
                    <TableCell className={cn("pr-6 text-right", r.missingInvoices > 0 && "text-amber-700")}>{r.missingInvoices || ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="pl-6" colSpan={2}>Tổng</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("incurred"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(t("paidInPeriod"))}</TableCell>
                  <TableCell colSpan={2} />
                  <TableCell className="text-right tabular-nums">{money(t("balance"))}</TableCell>
                  <TableCell className="pr-6 text-right">{missing || ""}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
