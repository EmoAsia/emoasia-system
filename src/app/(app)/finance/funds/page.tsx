import { FinanceNav } from "../_lib/finance-nav";
import { financePage } from "../_lib/context";
import { CategoryDialog, FundDialog } from "../_lib/finance-client";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { ListBox, Section } from "@/components/lean";
import { PageBody, PageHeader } from "@/components/page-header";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate } from "@/lib/domain/dates";
import { balancesByHolder, fundBalances, isPrepaid } from "@/lib/domain/finance/txn";
import { PL_GROUPS } from "@/lib/domain/finance/types";
import { FIN_ACCOUNT_KIND_LABEL, PL_GROUP_LABEL } from "@/lib/domain/labels";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Quỹ & danh mục · Tài chính" };
export const dynamic = "force-dynamic";

export default async function FundsPage() {
  const { d, tabs } = await financePage("funds");
  const all = fundBalances(d.finAccounts, d.finTxns, d.settings.usdRate);
  const balances = new Map(all.map((b) => [b.account.id, b]));
  const prepaid = all.filter((b) => isPrepaid(b.account)).sort((a, b) => b.balance - a.balance);
  const byHolder = balancesByHolder(all.filter((b) => !isPrepaid(b.account) && (b.account.active || b.balance !== 0)), d.settings.usdRate);
  const used = new Map<string, number>();
  for (const t of d.finTxns) if (t.categoryId && !t.voidedAt) used.set(t.categoryId, (used.get(t.categoryId) ?? 0) + 1);
  return (
    <>
      <PageHeader title="Tài chính" />
      <PageBody>
        <FinanceNav tabs={tabs} active="funds" />
        {byHolder.rows.length > 0 && (
          <Card className="gap-3">
            <CardHeader>
              <CardTitle>Số dư theo người giữ<InfoTip>Cộng số dư các quỹ theo người giữ, loại quỹ và tiền tệ. Tổng quy VND dùng tỷ giá trong Thông số kinh doanh ({money(d.settings.usdRate)}).</InfoTip></CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto px-0">
              <Table className="min-w-[40rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Người giữ</TableHead>
                    {byHolder.columns.map((c) => <TableHead key={`${c.kind}|${c.currency}`} className="text-right">{FIN_ACCOUNT_KIND_LABEL[c.kind]} ({c.currency})</TableHead>)}
                    <TableHead className="pr-6 text-right">Tổng quy VND</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...byHolder.rows, { ...byHolder.total, holder: "__total" }].map((r) => {
                    const isTotal = r.holder === "__total";
                    return (
                      <TableRow key={r.holder ?? "none"} className={cn(isTotal && "border-t-2 font-semibold")}>
                        <TableCell className={cn("pl-6", !isTotal && "font-medium", !r.holder && "text-muted-foreground")}>{isTotal ? "Tổng" : r.holder ?? "Chưa gán người giữ"}</TableCell>
                        {byHolder.columns.map((c) => {
                          const v = r.cells[`${c.kind}|${c.currency}`];
                          return <TableCell key={`${c.kind}|${c.currency}`} className={cn("text-right tabular-nums", v !== undefined && v < 0 && "text-rose-700")}>{v === undefined ? "" : money(v)}</TableCell>;
                        })}
                        <TableCell className={cn("pr-6 text-right font-medium tabular-nums", r.totalVnd < 0 && "text-rose-700")}>{money(r.totalVnd)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Quỹ<InfoTip>Mỗi quỹ một tiền tệ. Số dư = đầu kỳ (ngày bắt đầu) + thu − chi ± chuyển quỹ. Ai có quyền ghi thu chi đều thấy và ghi được mọi quỹ.</InfoTip></CardTitle>
            <CardAction><FundDialog holders={d.settings.fundHolders ?? []} methods={d.settings.paymentMethods} /></CardAction>
          </CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Quỹ</TableHead>
                  <TableHead>Loại</TableHead>
                  <TableHead>Người giữ</TableHead>
                  <TableHead>Phương thức</TableHead>
                  <TableHead className="text-right">Đầu kỳ</TableHead>
                  <TableHead>Ngày bắt đầu</TableHead>
                  <TableHead className="text-right">Số dư</TableHead>
                  <TableHead className="pr-6"><span className="sr-only">Sửa</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.finAccounts.filter((a) => !isPrepaid(a)).map((a) => (
                  <TableRow key={a.id} className={cn(!a.active && "text-muted-foreground")}>
                    <TableCell className="pl-6 font-medium">{a.name}{!a.active && <span className="ml-1 text-xs font-normal">(ngưng)</span>}</TableCell>
                    <TableCell>{FIN_ACCOUNT_KIND_LABEL[a.kind]} · {a.currency}</TableCell>
                    <TableCell>{a.holder}</TableCell>
                    <TableCell className="text-xs">{a.methods?.join(", ")}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(a.openingBalance)}</TableCell>
                    <TableCell>{a.openingDate ? fmtDate(a.openingDate) : <span className="text-amber-700">chưa đặt</span>}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{money(balances.get(a.id)?.balance)}</TableCell>
                    <TableCell className="pr-6 text-right"><FundDialog fund={a} holders={d.settings.fundHolders ?? []} methods={d.settings.paymentMethods} /></TableCell>
                  </TableRow>
                ))}
                {d.finAccounts.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-muted-foreground">Chưa có quỹ</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {prepaid.length > 0 && (
          <Section title="Trả trước NCC" count={`${money(prepaid.reduce((t, b) => t + b.balance, 0))}đ`} info="Tiền đang nằm ở nhà cung cấp (đặt trước, NCC giữ lại sau khi huỷ). Không cộng vào tiền công ty; dùng khi trả đúng NCC đó. Nạp thêm / rút về ở hồ sơ NCC › Công nợ.">
            <ListBox>
              {prepaid.map((b) => (
                <Link key={b.account.id} href={`/suppliers/${b.account.supplierId}?tab=payables`} className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm first:border-t-0 hover:bg-muted/40">
                  <span className="font-medium">{b.account.name}</span><span className="tabular-nums">{money(b.balance)}</span>
                </Link>
              ))}
            </ListBox>
          </Section>
        )}

        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Danh mục thu chi công ty<InfoTip>Dùng cho Chi công ty / Thu khác. Nhóm quyết định dòng trong Báo cáo tháng; “Không tính lãi lỗ” cho trả lương, nộp thuế, vay / góp vốn.</InfoTip></CardTitle>
            <CardAction><CategoryDialog /></CardAction>
          </CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <Table className="min-w-[36rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Danh mục</TableHead>
                  <TableHead>Thu / chi</TableHead>
                  <TableHead>Mã TK</TableHead>
                  <TableHead className="text-right">Giao dịch</TableHead>
                  <TableHead className="pr-6"><span className="sr-only">Sửa</span></TableHead>
                </TableRow>
              </TableHeader>
              {PL_GROUPS.map((g) => {
                const cs = d.finCategories.filter((c) => c.plGroup === g);
                if (!cs.length) return null;
                return (
                  <TableBody key={g}>
                    <TableRow className="bg-muted/40 hover:bg-muted/40"><TableCell colSpan={5} className="pl-6 text-xs font-medium text-muted-foreground">{PL_GROUP_LABEL[g]}</TableCell></TableRow>
                    {cs.map((c) => (
                      <TableRow key={c.id} className={cn(!c.active && "text-muted-foreground")}>
                        <TableCell className="pl-6">{c.name}{!c.active && <span className="ml-1 text-xs">(ngưng)</span>}</TableCell>
                        <TableCell>{c.direction === "OUT" ? "Chi" : "Thu"}</TableCell>
                        <TableCell className="font-mono text-xs">{c.ledgerCode}</TableCell>
                        <TableCell className="text-right tabular-nums">{used.get(c.id) ?? 0}</TableCell>
                        <TableCell className="pr-6 text-right"><CategoryDialog cat={c} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                );
              })}
            </Table>
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
